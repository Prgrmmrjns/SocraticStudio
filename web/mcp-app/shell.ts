import { App } from "@modelcontextprotocol/ext-apps";

const DEFAULT_HOME_ORIGIN = "http://127.0.0.1:3000";
const DEFAULT_HOME_URL = `${DEFAULT_HOME_ORIGIN}/`;
const HEALTH_URL = "http://127.0.0.1:8768/api/health";
const ALLOWED_ORIGINS = new Set<string>([
  "http://127.0.0.1:3000",
  "http://localhost:3000",
]);

interface BridgeMessage {
  type?: unknown;
  id?: unknown;
  text?: unknown;
  context?: unknown;
}

const frame = document.getElementById("studio-frame") as HTMLIFrameElement | null;
const overlay = document.getElementById("offline-overlay") as HTMLElement | null;
const retryBtn = document.getElementById("retry-btn") as HTMLButtonElement | null;
const copyBtn = document.getElementById("copy-cmd-btn") as HTMLButtonElement | null;
const statusEl = document.getElementById("offline-status") as HTMLElement | null;

let canSendMessage = false;
let canUpdateContext = false;
let currentUrl = DEFAULT_HOME_URL;

function applyWarmBackground(): void {
  document.documentElement.style.background = "#FAFAF8";
  if (document.body) {
    document.body.style.background = "#FAFAF8";
  }
}

function validateHomeUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("http://127.0.0.1:3000") &&
    !trimmed.startsWith("http://localhost:3000")
  ) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" || !ALLOWED_ORIGINS.has(parsed.origin)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildUrlFromToolArgs(args: Record<string, unknown> | undefined): string | null {
  if (!args) return null;
  const rawSlug = args.slug;
  if (typeof rawSlug === "string" && rawSlug.trim()) {
    return validateHomeUrl(
      `${DEFAULT_HOME_ORIGIN}/paper/${encodeURIComponent(rawSlug.trim())}`,
    );
  }
  const rawPath = args.path;
  if (typeof rawPath === "string") {
    const candidate = rawPath.trim();
    if (candidate.startsWith("/") && !candidate.startsWith("//")) {
      return validateHomeUrl(`${DEFAULT_HOME_ORIGIN}${candidate}`);
    }
  }
  return null;
}

function getFrameOrigin(): string {
  try {
    return new URL(currentUrl).origin;
  } catch {
    return DEFAULT_HOME_ORIGIN;
  }
}

function navigateFrame(nextUrl: string | null): void {
  if (!frame || !nextUrl) return;
  if (nextUrl === currentUrl) return;
  currentUrl = nextUrl;
  frame.src = nextUrl;
}

function postToFrame(payload: Record<string, unknown>, targetOrigin?: string): void {
  if (!frame?.contentWindow) return;
  const origin =
    targetOrigin && ALLOWED_ORIGINS.has(targetOrigin)
      ? targetOrigin
      : getFrameOrigin();
  try {
    frame.contentWindow.postMessage(payload, origin);
  } catch {
    // Frame may still be navigating or cross-origin error page.
  }
}

function postBridgeReady(targetOrigin?: string): void {
  postToFrame(
    {
      type: "home:bridge_ready",
      canSendMessage,
      canUpdateContext,
    },
    targetOrigin,
  );
  postToFrame(
    {
      type: "socratic:bridge_ready",
      canSendMessage,
      canUpdateContext,
    },
    targetOrigin,
  );
}

function setOfflineVisible(visible: boolean, statusText?: string): void {
  if (overlay) {
    overlay.hidden = !visible;
  }
  if (statusEl && statusText !== undefined) {
    statusEl.textContent = statusText;
  }
}

async function checkHealth(reloadOnHealthy = false): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2500);
  try {
    // Use no-cors so an isolated/opaque sandbox origin does not fail on missing CORS headers
    // while still rejecting on ECONNREFUSED / network unreachable / timeout.
    await fetch(HEALTH_URL, {
      method: "GET",
      mode: "no-cors",
      cache: "no-store",
      signal: controller.signal,
    });
    setOfflineVisible(false, "");
    if (reloadOnHealthy && frame) {
      frame.src = currentUrl;
    }
    return true;
  } catch {
    setOfflineVisible(
      true,
      reloadOnHealthy
        ? "Still unable to reach http://127.0.0.1:8768/api/health. Start Home and try again."
        : "",
    );
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

const app = new App({ name: "Home", version: "0.4.0" }, {});

// Register MCP App handlers BEFORE app.connect() so no early notifications are missed.
app.ontoolinput = (params) => {
  const withStructured = params as {
    arguments?: Record<string, unknown>;
    structuredContent?: { url?: unknown };
  };
  const fromStructured = validateHomeUrl(withStructured?.structuredContent?.url);
  if (fromStructured) {
    navigateFrame(fromStructured);
    return;
  }
  const fromArgs = buildUrlFromToolArgs(withStructured?.arguments);
  if (fromArgs) {
    navigateFrame(fromArgs);
  }
};

app.ontoolresult = (result) => {
  const structured = result?.structuredContent as { url?: unknown } | undefined;
  const targetUrl = validateHomeUrl(structured?.url);
  if (targetUrl) {
    navigateFrame(targetUrl);
  }
};

app.onhostcontextchanged = () => {
  applyWarmBackground();
};

if (frame) {
  frame.addEventListener("load", () => {
    postBridgeReady();
  });
}

window.addEventListener("message", (event: MessageEvent) => {
  if (!ALLOWED_ORIGINS.has(event.origin)) return;
  if (frame?.contentWindow && event.source !== frame.contentWindow) return;

  const data = event.data as BridgeMessage | null;
  if (!data || typeof data !== "object" || typeof data.type !== "string") return;

  if (data.type === "home:bridge_ping" || data.type === "socratic:bridge_ping") {
    setOfflineVisible(false);
    postBridgeReady(event.origin);
    return;
  }

  if (data.type === "home:send_message" || data.type === "socratic:send_message") {
    const replyType = data.type.startsWith("home:")
      ? "home:send_result"
      : "socratic:send_result";
    const id = data.id;
    const text = typeof data.text === "string" ? data.text : String(data.text ?? "");
    const context =
      typeof data.context === "string" && data.context.trim().length > 0
        ? data.context
        : undefined;

    if (!canSendMessage) {
      postToFrame(
        {
          type: replyType,
          id,
          ok: false,
          reason: "unsupported",
        },
        event.origin,
      );
      return;
    }

    void (async () => {
      if (context && canUpdateContext) {
        try {
          await app.updateModelContext({
            content: [{ type: "text", text: context }],
          });
        } catch {
          // Non-fatal: proceed to send the user message even if context update fails.
        }
      }

      try {
        const res = await app.sendMessage({
          role: "user",
          content: [{ type: "text", text }],
        });
        postToFrame(
          {
            type: replyType,
            id,
            ok: !res?.isError,
            ...(res?.isError ? { reason: "rejected" } : {}),
          },
          event.origin,
        );
      } catch {
        postToFrame(
          {
            type: replyType,
            id,
            ok: false,
            reason: "send_failed",
          },
          event.origin,
        );
      }
    })();
    return;
  }

  if (data.type === "home:update_context" || data.type === "socratic:update_context") {
    if (!canUpdateContext) return;
    const text = typeof data.text === "string" ? data.text : "";
    void app
      .updateModelContext({
        content: text ? [{ type: "text", text }] : [],
      })
      .catch(() => {
        // Ignore non-fatal context update failure.
      });
  }
});

if (retryBtn) {
  retryBtn.addEventListener("click", () => {
    void (async () => {
      retryBtn.disabled = true;
      const originalLabel = retryBtn.textContent || "Retry";
      retryBtn.textContent = "Checking…";
      try {
        await checkHealth(true);
      } finally {
        retryBtn.disabled = false;
        retryBtn.textContent = originalLabel;
      }
    })();
  });
}

if (copyBtn) {
  copyBtn.addEventListener("click", () => {
    void (async () => {
      try {
        await navigator.clipboard?.writeText("home");
        const prev = copyBtn.textContent || "Copy";
        copyBtn.textContent = "Copied";
        window.setTimeout(() => {
          copyBtn.textContent = prev;
        }, 1600);
      } catch {
        // Clipboard may be unavailable in restricted sandboxes.
      }
    })();
  });
}

applyWarmBackground();
void checkHealth(false);

void (async () => {
  try {
    await app.connect();
    const caps = app.getHostCapabilities() || {};
    canSendMessage = Boolean(caps.message);
    canUpdateContext = Boolean(caps.updateModelContext);
    postBridgeReady();
  } catch {
    // Allow graceful fallback if opened outside an MCP Apps host.
  }
})();
