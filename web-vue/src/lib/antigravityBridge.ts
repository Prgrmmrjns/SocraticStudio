import { onMounted, onUnmounted, ref } from "vue";

export type ChatDeliveryResult = "sent" | "copied" | "failed";

interface BridgeState {
  canSendDirect: boolean;
  canUpdateContext: boolean;
}

const SEND_TIMEOUT_MS = 3500;
const bridgeState: BridgeState = { canSendDirect: false, canUpdateContext: false };
const listeners = new Set<(state: BridgeState) => void>();
const pendingSends = new Map<string, { resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }>();
let listenerAttached = false;
let reqCounter = 0;

function isEmbeddedFrame(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(window.parent && window.parent !== window);
  } catch {
    return true;
  }
}

function handleMessage(event: MessageEvent): void {
  const data = event.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object") return;
  if (data.type === "home:bridge_ready" || data.type === "socratic:bridge_ready") {
    bridgeState.canSendDirect = Boolean(data.canSendMessage);
    bridgeState.canUpdateContext = Boolean(data.canUpdateContext);
    for (const fn of listeners) fn({ ...bridgeState });
    return;
  }
  if ((data.type === "home:send_result" || data.type === "socratic:send_result") && typeof data.id === "string") {
    const entry = pendingSends.get(data.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingSends.delete(data.id);
    entry.resolve(Boolean(data.ok));
  }
}

if (typeof window !== "undefined" && !listenerAttached) {
  listenerAttached = true;
  window.addEventListener("message", handleMessage);
}

function postPing(): void {
  if (!isEmbeddedFrame()) return;
  try {
    window.parent.postMessage({ type: "home:bridge_ping" }, "*");
  } catch {
    // Ignore
  }
}

async function copyFallback(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function sendToAntigravityChat(
  text: string,
  opts?: { context?: string },
): Promise<ChatDeliveryResult> {
  const cleanText = text.trim();
  if (!cleanText) return "failed";

  if (isEmbeddedFrame()) {
    postPing();
    const id = `vue-${Date.now()}-${++reqCounter}`;
    const ok = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        pendingSends.delete(id);
        resolve(false);
      }, SEND_TIMEOUT_MS);
      pendingSends.set(id, { resolve, timer });
      try {
        window.parent.postMessage(
          { type: "home:send_message", id, text: cleanText, context: opts?.context },
          "*",
        );
      } catch {
        clearTimeout(timer);
        pendingSends.delete(id);
        resolve(false);
      }
    });
    if (ok) return "sent";
  }

  const copied = await copyFallback(cleanText);
  return copied ? "copied" : "failed";
}

export function useAntigravityBridge() {
  const canSendDirect = ref(bridgeState.canSendDirect);

  const onUpdate = (next: BridgeState) => {
    canSendDirect.value = next.canSendDirect;
  };

  onMounted(() => {
    listeners.add(onUpdate);
    postPing();
  });

  onUnmounted(() => {
    listeners.delete(onUpdate);
  });

  return {
    canSendDirect,
    sendToChat: sendToAntigravityChat,
  };
}
