<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Crop, FlaskConical, Loader2, Quote, Sparkles, ZoomIn, ZoomOut } from "lucide-vue-next";
import * as pdfjsLib from "pdfjs-dist";
import { cropPdfRegion } from "@/lib/studioApi";
import CropSketchModal from "./CropSketchModal.vue";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

const props = defineProps<{ slug: string; pdfUrl: string }>();
const emit = defineEmits<{
  (e: "quote-to-note", payload: { page: number; text: string; comment: string }): void;
  (e: "ask-selection", payload: { page: number; text: string; question: string }): void;
  (e: "explain-selection", payload: { page: number; text: string }): void;
  (e: "save-figure-note", payload: { page: number; jpegBase64: string; note: string }): void;
  (e: "send-figure-chat", payload: { page: number; jpegBase64: string; note: string }): void;
  (e: "explain-figure", payload: { page: number; jpegBase64: string; note: string }): void;
}>();

const containerRef = ref<HTMLDivElement | null>(null);
const pageRefs = new Map<number, HTMLElement>();
const numPages = ref(0);
const loading = ref(true);
const loadErr = ref<string | null>(null);
const scale = ref(1.25);
const cropMode = ref(false);
const pendingCrop = ref<{ page: number; jpegBase64: string } | null>(null);
const dragBox = ref<{ page: number; x0: number; y0: number; x1: number; y1: number } | null>(null);

// Text selection composer
const selection = ref<{ page: number; endPage?: number; text: string; x: number; y: number } | null>(null);
const mode = ref<"menu" | "quote" | "ask">("menu");
const comment = ref("");
const quoteKind = ref<"note" | "insight" | "question" | "critique" | "project">("note");

let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
let renderGen = 0;
let suppressScaleWatch = false;
let pageObserver: IntersectionObserver | null = null;
const renderedPages = new Set<number>();
const renderingPages = new Set<number>();
const defaultPageSize = ref<{ w: number; h: number }>({ w: 612, h: 792 });

async function renderPage(p: number, gen: number) {
  if (!pdfDoc || gen !== renderGen) return;
  if (renderedPages.has(p) || renderingPages.has(p)) return;
  const holder = pageRefs.get(p);
  if (!holder) return;
  const canvas = holder.querySelector("canvas") as HTMLCanvasElement | null;
  const textDiv = holder.querySelector(".socratic-pdf-text-layer") as HTMLDivElement | null;
  if (!canvas || !textDiv) return;

  renderingPages.add(p);
  try {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const page = await pdfDoc.getPage(p);
    if (gen !== renderGen) return;
    const viewport = page.getViewport({ scale: scale.value });
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    holder.style.width = `${viewport.width}px`;
    holder.style.height = `${viewport.height}px`;

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, viewport.width, viewport.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
    }
    if (gen !== renderGen) return;

    textDiv.innerHTML = "";
    textDiv.style.setProperty("--scale-factor", String(viewport.scale));
    const textContent = await page.getTextContent();
    if (gen !== renderGen) return;
    const layer = new pdfjsLib.TextLayer({
      textContentSource: textContent,
      container: textDiv,
      viewport,
    });
    await layer.render();
    renderedPages.add(p);
  } finally {
    renderingPages.delete(p);
  }
}

async function setupLazyRender() {
  if (!pdfDoc) return;
  const gen = ++renderGen;
  renderedPages.clear();
  renderingPages.clear();
  pageObserver?.disconnect();
  await nextTick();

  const w = Math.round(defaultPageSize.value.w * scale.value);
  const h = Math.round(defaultPageSize.value.h * scale.value);
  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const holder = pageRefs.get(p);
    if (holder) {
      holder.style.width = `${w}px`;
      holder.style.height = `${h}px`;
    }
  }

  if (typeof IntersectionObserver !== "undefined" && containerRef.value) {
    pageObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const p = Number((entry.target as HTMLElement).dataset.page || 0);
          if (p > 0) void renderPage(p, gen);
        }
      },
      { root: containerRef.value, rootMargin: "700px 0px" },
    );
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const holder = pageRefs.get(p);
      if (holder) pageObserver.observe(holder);
    }
  }

  // Always render first 2 pages immediately so view is instant
  for (let p = 1; p <= Math.min(2, pdfDoc.numPages); p++) {
    void renderPage(p, gen);
  }
}

async function loadPdf() {
  loading.value = true;
  loadErr.value = null;
  numPages.value = 0;
  pageObserver?.disconnect();
  renderedPages.clear();
  renderingPages.clear();
  try {
    const res = await fetch(props.pdfUrl, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`Failed to fetch PDF (${res.status})`);
    }
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length < 5 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46) {
      throw new Error("Linked file is not a valid PDF.");
    }
    pdfDoc = await pdfjsLib.getDocument({ data: bytes }).promise;
    // Auto-fit PDF width to container so it fills the left pane cleanly
    try {
      const firstPage = await pdfDoc.getPage(1);
      const baseVp = firstPage.getViewport({ scale: 1 });
      defaultPageSize.value = { w: baseVp.width, h: baseVp.height };
      const availW = (containerRef.value?.clientWidth || 620) - 36;
      if (availW > 200 && baseVp.width > 0) {
        suppressScaleWatch = true;
        scale.value = Math.max(0.75, Math.min(1.6, +(availW / baseVp.width).toFixed(2)));
        await nextTick();
        suppressScaleWatch = false;
      }
    } catch {
      suppressScaleWatch = false;
    }
    numPages.value = pdfDoc.numPages;
    loading.value = false;
    await setupLazyRender();
  } catch (e) {
    suppressScaleWatch = false;
    loadErr.value = e instanceof Error ? e.message : "Failed to load PDF";
    loading.value = false;
  }
}

onMounted(() => void loadPdf());
onUnmounted(() => pageObserver?.disconnect());
watch(() => props.pdfUrl, () => void loadPdf());
watch(scale, () => {
  if (!suppressScaleWatch) void setupLazyRender();
});

function setPageRef(p: number, el: unknown) {
  if (el instanceof HTMLElement) pageRefs.set(p, el);
  else pageRefs.delete(p);
}

function jumpToPage(p: number) {
  const el = pageRefs.get(p);
  if (el) {
    void renderPage(p, renderGen);
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}
defineExpose({ jumpToPage });

function pageFromNode(node: Node | null): number | null {
  const el = node instanceof HTMLElement ? node : node?.parentElement;
  const pageHost = el?.closest("[data-page]") as HTMLElement | null;
  if (!pageHost) return null;
  const p = Number(pageHost.dataset.page || 0);
  return p > 0 ? p : null;
}

function handleContainerMouseUp(e: MouseEvent) {
  if (cropMode.value) return;
  const targetEl = e.target as HTMLElement | null;
  if (targetEl?.closest(".socratic-selection-popover")) return;

  const sel = window.getSelection();
  const rawTxt = sel?.toString() || "";
  const txt = rawTxt.replace(/\s*\n+\s*/g, " ").replace(/[ \t]{2,}/g, " ").trim();
  if (!txt || txt.length < 3 || !sel?.rangeCount) {
    selection.value = null;
    return;
  }

  const range = sel.getRangeAt(0);
  const cEl = containerRef.value;
  if (!cEl || !cEl.contains(range.commonAncestorContainer)) {
    return;
  }

  const startP = pageFromNode(range.startContainer);
  const endP = pageFromNode(range.endContainer);
  const page = startP ?? endP ?? 1;
  const endPage = endP && endP > page ? endP : undefined;

  const rects = range.getClientRects();
  const anchorRect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect();
  const cRect = cEl.getBoundingClientRect();

  selection.value = {
    page,
    endPage,
    text: txt,
    x: Math.max(16, Math.min(cRect.width - 280, anchorRect.left - cRect.left + cEl.scrollLeft)),
    y: anchorRect.bottom - cRect.top + cEl.scrollTop + 8,
  };
  mode.value = "menu";
  comment.value = "";
  quoteKind.value = "note";
}

function submitQuote() {
  if (!selection.value || !comment.value.trim()) return;
  let formatted = comment.value.trim();
  if (quoteKind.value === "insight") formatted = `**Insight:** ${formatted}`;
  else if (quoteKind.value === "question") formatted = `**Question:** ${formatted}`;
  else if (quoteKind.value === "critique") formatted = `**Critique:** ${formatted}`;
  else if (quoteKind.value === "project") formatted = `**Project Idea:** ${formatted}`;
  emit("quote-to-note", { page: selection.value.page, text: selection.value.text, comment: formatted });
  selection.value = null;
  window.getSelection()?.removeAllRanges();
}

function submitAsk() {
  if (!selection.value) return;
  emit("ask-selection", { page: selection.value.page, text: selection.value.text, question: comment.value.trim() });
  selection.value = null;
  window.getSelection()?.removeAllRanges();
}

function onCropDown(p: number, e: PointerEvent) {
  if (!cropMode.value) return;
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  const y = (e.clientY - rect.top) / rect.height;
  dragBox.value = { page: p, x0: x, y0: y, x1: x, y1: y };
}

function onCropMove(p: number, e: PointerEvent) {
  if (!cropMode.value || !dragBox.value || dragBox.value.page !== p) return;
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  dragBox.value.x1 = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  dragBox.value.y1 = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
}

async function onCropUp(p: number) {
  if (!cropMode.value || !dragBox.value || dragBox.value.page !== p) return;
  const b = dragBox.value;
  dragBox.value = null;
  cropMode.value = false;
  const x = Math.min(b.x0, b.x1);
  const y = Math.min(b.y0, b.y1);
  const width = Math.abs(b.x1 - b.x0);
  const height = Math.abs(b.y1 - b.y0);
  if (width < 0.03 || height < 0.03) return;
  const b64 = await cropPdfRegion(props.slug, p, { x, y, width, height });
  pendingCrop.value = { page: p, jpegBase64: b64 };
}
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#F1F5F9]">
    <!-- PDF Toolbar -->
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-[#E2E8F0] bg-white px-3 py-2 text-xs">
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          @click="cropMode = !cropMode"
          :class="[
            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
            cropMode
              ? 'border-[#0D9488] bg-[#0D9488] text-white'
              : 'border-[#E2E8F0] bg-[#FAFAF8] text-[#334155] hover:border-[#0D9488]',
          ]"
        >
          <Crop class="h-3 w-3" />
          <span>{{ cropMode ? "Drag figure…" : "Crop figure" }}</span>
        </button>
        <span v-if="numPages > 0" class="text-[11px] text-[#64748B]">{{ numPages }} pages</span>
      </div>

      <div class="flex items-center gap-1">
        <button type="button" @click="scale = Math.max(0.75, +(scale - 0.15).toFixed(2))" class="rounded-lg p-1 text-[#475569] hover:bg-slate-100">
          <ZoomOut class="h-3.5 w-3.5" />
        </button>
        <span class="w-10 text-center font-mono-code text-[11px] text-[#475569]">{{ Math.round(scale * 100) }}%</span>
        <button type="button" @click="scale = Math.min(2.2, +(scale + 0.15).toFixed(2))" class="rounded-lg p-1 text-[#475569] hover:bg-slate-100">
          <ZoomIn class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Scrollable PDF Canvas Stack -->
    <div ref="containerRef" @mouseup="handleContainerMouseUp" class="relative flex-1 overflow-auto p-4">
      <div v-if="loading" class="flex items-center justify-center gap-2 py-12 text-xs text-[#64748B]">
        <Loader2 class="h-4 w-4 animate-spin text-[#0D9488]" />
        Rendering PDF…
      </div>
      <div v-else-if="loadErr" class="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
        {{ loadErr }}
      </div>

      <div v-else class="flex min-w-full w-max flex-col items-center gap-4">
        <div
          v-for="p in numPages"
          :key="p"
          :data-page="p"
          :ref="(el) => setPageRef(p, el)"
          @pointerdown="onCropDown(p, $event)"
          @pointermove="onCropMove(p, $event)"
          @pointerup="onCropUp(p)"
          :class="['relative overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-[#E2E8F0]', cropMode ? 'cursor-crosshair select-none' : '']"
        >
          <canvas class="block" />
          <div :class="['socratic-pdf-text-layer', cropMode ? 'pointer-events-none select-none' : '']" />
          <div
            v-if="dragBox && dragBox.page === p"
            class="pointer-events-none absolute z-20 border-2 border-[#0D9488] bg-[#0D9488]/15"
            :style="{
              left: `${Math.min(dragBox.x0, dragBox.x1) * 100}%`,
              top: `${Math.min(dragBox.y0, dragBox.y1) * 100}%`,
              width: `${Math.abs(dragBox.x1 - dragBox.x0) * 100}%`,
              height: `${Math.abs(dragBox.y1 - dragBox.y0) * 100}%`,
            }"
          />
        </div>
      </div>

      <!-- Selection Popover -->
      <div
        v-if="selection"
        class="socratic-selection-popover absolute z-30 rounded-xl border border-[#1E293B] bg-[#0F172A] p-2 text-xs text-white shadow-xl"
        :style="{ left: `${selection.x}px`, top: `${selection.y}px`, minWidth: mode === 'menu' ? '230px' : '300px' }"
      >
        <div v-if="selection.endPage" class="mb-1 flex items-center justify-between text-[10px] text-[#94A3B8]">
          <span>Multi-page selection · p. {{ selection.page }}–{{ selection.endPage }}</span>
        </div>
        <div v-if="mode === 'menu'" class="flex items-center gap-1">
          <button type="button" @click="mode = 'ask'" class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 hover:bg-white/15">
            <Sparkles class="h-3 w-3 text-[#2DD4BF]" />
            Ask
          </button>
          <span class="h-3.5 w-px bg-white/20" />
          <button
            type="button"
            @click="if (selection) { emit('explain-selection', { page: selection.page, text: selection.text }); selection = null; }"
            class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 hover:bg-white/15"
            title="Build an interactive Lab widget for this passage or equation"
          >
            <FlaskConical class="h-3 w-3 text-[#C4B5FD]" />
            Explain Visually
          </button>
          <span class="h-3.5 w-px bg-white/20" />
          <button type="button" @click="mode = 'quote'" class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 hover:bg-white/15">
            <Quote class="h-3 w-3 text-[#FB923C]" />
            Quote
          </button>
        </div>

        <div v-else class="space-y-2">
          <div v-if="mode === 'quote'" class="flex flex-wrap gap-1">
            <button
              v-for="k in (['note', 'insight', 'question', 'critique', 'project'] as const)"
              :key="k"
              type="button"
              @click="quoteKind = k"
              :class="['rounded-full px-2 py-0.5 text-[10px] capitalize', quoteKind === k ? 'bg-[#0D9488] text-white' : 'bg-white/10 text-white/75']"
            >
              {{ k }}
            </button>
          </div>
          <input
            v-model="comment"
            type="text"
            :placeholder="mode === 'quote' ? 'Your note (required)…' : 'Question (optional, Enter to send)…'"
            @keydown.enter.prevent="mode === 'quote' ? submitQuote() : submitAsk()"
            @keydown.esc="selection = null"
            class="w-full rounded-lg bg-white/10 px-2.5 py-1.5 text-xs text-white placeholder:text-white/50 focus:outline-none focus:ring-1 focus:ring-[#2DD4BF]"
          />
          <div class="flex justify-end gap-1.5">
            <button type="button" @click="selection = null" class="rounded-full px-2 py-0.5 text-[11px] text-white/70 hover:text-white">
              Cancel
            </button>
            <button
              type="button"
              @click="mode === 'quote' ? submitQuote() : submitAsk()"
              class="rounded-full bg-[#0D9488] px-3 py-0.5 text-[11px] font-semibold text-white hover:bg-[#0F766E]"
            >
              {{ mode === "quote" ? "Save" : "Send" }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <CropSketchModal
      v-if="pendingCrop"
      :page="pendingCrop.page"
      :initial-jpeg-base64="pendingCrop.jpegBase64"
      @cancel="pendingCrop = null"
      @save-note="(res) => { emit('save-figure-note', res); pendingCrop = null; }"
      @send-chat="(res) => { emit('send-figure-chat', res); pendingCrop = null; }"
      @explain-visual="(res) => { emit('explain-figure', res); pendingCrop = null; }"
    />
  </div>
</template>
