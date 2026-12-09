"use client";

import { useEffect, useState } from "react";

export type ChatDeliveryResult = "sent" | "copied" | "failed";

interface BridgeState {
  canSendDirect: boolean;
  canUpdateContext: boolean;
}

interface PendingSend {
  resolve: (ok: boolean) => void;
  timer: ReturnType<typeof setTimeout>;
}

const SEND_TIMEOUT_MS = 3500;
const PING_RETRY_MS = 400;

const bridgeState: BridgeState = {
  canSendDirect: false,
  canUpdateContext: false,
};

const listeners = new Set<(state: BridgeState) => void>();
const pendingSends = new Map<string, PendingSend>();

let listenerAttached = false;
let requestCounter = 0;

function isEmbeddedFrame(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(window.parent && window.parent !== window);
  } catch {
    // Cross-origin frame access can throw on property inspection in rare sandboxes;
    // window.parent !== window itself is allowed by spec, but guard defensively.
    return true;
  }
}

function notifyListeners(): void {
  const snapshot: BridgeState = { ...bridgeState };
  for (const listener of listeners) {
    listener(snapshot);
  }
}

function handleWindowMessage(event: MessageEvent): void {
  const data = event.data;
  if (!data || typeof data !== "object") return;

  const msg = data as Record<string, unknown>;
  if (msg.type === "home:bridge_ready" || msg.type === "socratic:bridge_ready") {
    const nextCanSend = Boolean(msg.canSendMessage);
    const nextCanUpdate = Boolean(msg.canUpdateContext);
    if (
      bridgeState.canSendDirect !== nextCanSend ||
      bridgeState.canUpdateContext !== nextCanUpdate
    ) {
      bridgeState.canSendDirect = nextCanSend;
      bridgeState.canUpdateContext = nextCanUpdate;
      notifyListeners();
    }
    return;
  }

  if (
    (msg.type === "home:send_result" || msg.type === "socratic:send_result") &&
    typeof msg.id === "string"
  ) {
    const entry = pendingSends.get(msg.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingSends.delete(msg.id);
    entry.resolve(Boolean(msg.ok));
  }
}

function ensureBridgeListener(): void {
  if (listenerAttached || typeof window === "undefined") return;
  listenerAttached = true;
  window.addEventListener("message", handleWindowMessage);
}

// Attach eagerly on client module evaluation so an early parent bridge_ready is never missed.
if (typeof window !== "undefined") {
  ensureBridgeListener();
}

function postBridgePing(): void {
  if (!isEmbeddedFrame()) return;
  try {
    window.parent.postMessage({ type: "home:bridge_ping" }, "*");
  } catch {
    // Ignore postMessage failures when detached
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy execCommand copy
  }

  if (typeof document === "undefined") return false;
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    el.style.pointerEvents = "none";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export async function sendToAntigravityChat(
  text: string,
  opts?: { context?: string },
): Promise<ChatDeliveryResult> {
  ensureBridgeListener();

  if (bridgeState.canSendDirect && isEmbeddedFrame()) {
    const id = `home-${Date.now()}-${++requestCounter}`;
    const delivered = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        if (pendingSends.delete(id)) {
          resolve(false);
        }
      }, SEND_TIMEOUT_MS);

      pendingSends.set(id, { resolve, timer });

      try {
        const payload: {
          type: "home:send_message";
          id: string;
          text: string;
          context?: string;
        } = {
          type: "home:send_message",
          id,
          text,
        };
        if (opts?.context) {
          payload.context = opts.context;
        }
        window.parent.postMessage(payload, "*");
      } catch {
        clearTimeout(timer);
        pendingSends.delete(id);
        resolve(false);
      }
    });

    if (delivered) {
      return "sent";
    }
  }

  const copied = await copyTextToClipboard(text);
  return copied ? "copied" : "failed";
}

export function useAntigravityBridge(): {
  canSendDirect: boolean;
  canUpdateContext: boolean;
  sendToChat: (text: string, opts?: { context?: string }) => Promise<ChatDeliveryResult>;
} {
  // Start false for clean SSR hydration; sync immediately on mount.
  const [state, setState] = useState<BridgeState>({
    canSendDirect: false,
    canUpdateContext: false,
  });

  useEffect(() => {
    ensureBridgeListener();

    const sync = (next: BridgeState) => {
      setState((prev) =>
        prev.canSendDirect === next.canSendDirect &&
        prev.canUpdateContext === next.canUpdateContext
          ? prev
          : next,
      );
    };

    listeners.add(sync);
    sync({ ...bridgeState });

    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    if (isEmbeddedFrame() && !bridgeState.canSendDirect) {
      postBridgePing();
      retryTimer = setTimeout(() => {
        if (!bridgeState.canSendDirect) {
          postBridgePing();
        }
      }, PING_RETRY_MS);
    }

    return () => {
      listeners.delete(sync);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  return {
    canSendDirect: state.canSendDirect,
    canUpdateContext: state.canUpdateContext,
    sendToChat: sendToAntigravityChat,
  };
}
