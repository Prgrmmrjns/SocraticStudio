<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { BookmarkPlus, FlaskConical, Loader2, Pen, Send, Trash2, Undo2, X } from "lucide-vue-next";

type FigureKind = "note" | "insight" | "question" | "critique" | "project";

const KINDS: Array<{ id: FigureKind; label: string; active: string }> = [
  { id: "note", label: "Note", active: "bg-[#E0F2FE] text-[#0369A1] ring-1 ring-[#7DD3FC]" },
  { id: "insight", label: "Key Insight", active: "bg-[#FEF3C7] text-[#B45309] ring-1 ring-[#FCD34D]" },
  { id: "question", label: "Question", active: "bg-[#EDE9FE] text-[#6D28D9] ring-1 ring-[#C4B5FD]" },
  { id: "critique", label: "Critique", active: "bg-[#FFE4E6] text-[#BE123C] ring-1 ring-[#FDA4AF]" },
  { id: "project", label: "Project Idea", active: "bg-[#D1FAE5] text-[#047857] ring-1 ring-[#6EE7B7]" },
];

const props = defineProps<{ page: number; initialJpegBase64: string }>();
const emit = defineEmits<{
  (e: "cancel"): void;
  (e: "save-note", payload: { page: number; jpegBase64: string; note: string }): void;
  (e: "send-chat", payload: { page: number; jpegBase64: string; note: string }): void;
  (e: "explain-visual", payload: { page: number; jpegBase64: string; note: string }): void;
}>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const note = ref("");
const kind = ref<FigureKind>("note");
const busy = ref(false);
const strokes = ref<Array<Array<{ x: number; y: number }>>>([]);
let drawing = false;
let currentStroke: Array<{ x: number; y: number }> = [];
let baseImg: HTMLImageElement | null = null;

function redraw() {
  const canvas = canvasRef.value;
  if (!canvas || !baseImg) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#D95F38";
  ctx.lineWidth = Math.max(2.5, canvas.width * 0.005);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const pts of [...strokes.value, currentStroke]) {
    if (pts.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(pts[0].x * canvas.width, pts[0].y * canvas.height);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x * canvas.width, pts[i].y * canvas.height);
    }
    ctx.stroke();
  }
}

onMounted(() => {
  const img = new Image();
  img.onload = () => {
    baseImg = img;
    if (canvasRef.value) {
      canvasRef.value.width = img.naturalWidth;
      canvasRef.value.height = img.naturalHeight;
      redraw();
    }
  };
  img.src = `data:image/jpeg;base64,${props.initialJpegBase64}`;
});

watch(strokes, redraw, { deep: true });

function getPoint(e: PointerEvent) {
  const rect = canvasRef.value!.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
  };
}

function onDown(e: PointerEvent) {
  drawing = true;
  currentStroke = [getPoint(e)];
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}

function onMove(e: PointerEvent) {
  if (!drawing) return;
  currentStroke.push(getPoint(e));
  redraw();
}

function onUp() {
  if (!drawing) return;
  drawing = false;
  if (currentStroke.length > 1) {
    strokes.value = [...strokes.value, currentStroke];
  }
  currentStroke = [];
  redraw();
}

function exportJpeg(): string {
  const canvas = canvasRef.value;
  if (!canvas) return props.initialJpegBase64;
  return canvas.toDataURL("image/jpeg", 0.9).replace(/^data:image\/jpeg;base64,/, "");
}

function handleSaveNote() {
  busy.value = true;
  const trimmed = note.value.trim();
  let formatted = trimmed;
  if (trimmed) {
    if (kind.value === "insight") formatted = `**Insight:** ${trimmed}`;
    else if (kind.value === "question") formatted = `**Question:** ${trimmed}`;
    else if (kind.value === "critique") formatted = `**Critique:** ${trimmed}`;
    else if (kind.value === "project") formatted = `**Project Idea:** ${trimmed}`;
  }
  emit("save-note", { page: props.page, jpegBase64: exportJpeg(), note: formatted });
}

function handleSendChat() {
  busy.value = true;
  emit("send-chat", { page: props.page, jpegBase64: exportJpeg(), note: note.value.trim() });
}

function handleExplainVisual() {
  busy.value = true;
  emit("explain-visual", { page: props.page, jpegBase64: exportJpeg(), note: note.value.trim() });
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-sm" @click.self="emit('cancel')">
    <div class="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl">
      <div class="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-2.5">
        <div class="flex items-center gap-2 text-xs font-semibold text-[#0F172A]">
          <span class="rounded-full bg-[#F1F5F9] px-2 py-0.5 font-mono-code text-[11px]">p. {{ page }}</span>
          <Pen class="h-3.5 w-3.5 text-[#D95F38]" />
          <span>Figure capture</span>
        </div>
        <div class="flex items-center gap-1.5">
          <button type="button" :disabled="strokes.length === 0" @click="strokes = strokes.slice(0, -1)" class="rounded-lg p-1.5 text-[#475569] hover:bg-slate-100 disabled:opacity-35" title="Undo">
            <Undo2 class="h-3.5 w-3.5" />
          </button>
          <button type="button" :disabled="strokes.length === 0" @click="strokes = []" class="rounded-lg p-1.5 text-[#475569] hover:bg-slate-100 disabled:opacity-35" title="Clear">
            <Trash2 class="h-3.5 w-3.5" />
          </button>
          <button type="button" @click="emit('cancel')" class="rounded-full p-1 text-[#64748B] hover:bg-slate-100">
            <X class="h-4 w-4" />
          </button>
        </div>
      </div>

      <div class="flex flex-1 items-center justify-center overflow-auto bg-[#FAFAF8] p-3">
        <canvas
          ref="canvasRef"
          @pointerdown="onDown"
          @pointermove="onMove"
          @pointerup="onUp"
          class="max-h-[46vh] max-w-full cursor-crosshair rounded-xl bg-white shadow-sm ring-1 ring-[#E2E8F0]"
          style="touch-action: none"
        />
      </div>

      <div class="space-y-2.5 border-t border-[#E2E8F0] bg-white px-4 py-3">
        <div class="flex flex-wrap items-center gap-1">
          <button
            v-for="k in KINDS"
            :key="k.id"
            type="button"
            @click="kind = k.id"
            :class="['rounded-full px-2.5 py-0.5 text-[10.5px] font-medium transition', kind === k.id ? k.active : 'bg-[#F1F5F9] text-[#64748B]']"
          >
            {{ k.label }}
          </button>
        </div>

        <input
          v-model="note"
          type="text"
          placeholder="Add a comment for Notes or ask a question in Chat (optional)…"
          @keydown.meta.enter.prevent="handleSaveNote"
          @keydown.enter.exact.prevent="handleSendChat"
          class="w-full rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-2 text-xs text-[#0F172A] focus:border-[#0D9488] focus:bg-white focus:outline-none"
        />

        <div class="flex flex-wrap items-center justify-end gap-2">
          <button type="button" @click="emit('cancel')" class="rounded-full border border-[#E2E8F0] px-3 py-1.5 text-xs font-medium text-[#475569] hover:bg-slate-50">
            Cancel
          </button>
          <button
            type="button"
            :disabled="busy"
            @click="handleSaveNote"
            class="inline-flex items-center gap-1.5 rounded-full border border-[#F59E0B]/40 bg-[#FFFBEB] px-3.5 py-1.5 text-xs font-semibold text-[#B45309] hover:bg-[#FEF3C7]"
          >
            <Loader2 v-if="busy" class="h-3.5 w-3.5 animate-spin" />
            <BookmarkPlus v-else class="h-3.5 w-3.5" />
            Add to Notes
          </button>
          <button
            type="button"
            :disabled="busy"
            @click="handleExplainVisual"
            class="inline-flex items-center gap-1.5 rounded-full border border-[#DDD6FE] bg-[#F5F3FF] px-3.5 py-1.5 text-xs font-semibold text-[#6D28D9] hover:bg-[#EDE9FE]"
          >
            <FlaskConical class="h-3.5 w-3.5" />
            Explain Visually
          </button>
          <button
            type="button"
            :disabled="busy"
            @click="handleSendChat"
            class="inline-flex items-center gap-1.5 rounded-full bg-[#0D9488] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0F766E]"
          >
            <Send class="h-3.5 w-3.5" />
            Send to Chat
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
