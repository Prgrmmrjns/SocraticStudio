<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  Code2,
  FileText,
  FlaskConical,
  Loader2,
  MessageSquare,
  Network,
  Sparkles,
  StickyNote,
  Terminal,
  Trash2,
  Video,
} from "lucide-vue-next";
import {
  appendPaperFigureQuote,
  appendPaperQuote,
  deletePaper,
  fetchGraph,
  fetchMarkdownNote,
  fetchPaper,
  saveMarkdownNote,
  updatePaperStage,
  type GraphEdge,
  type GraphNode,
  type PaperStage,
  type PaperSummary,
} from "@/lib/studioApi";
import { useAntigravityBridge } from "@/lib/antigravityBridge";
import PdfViewer from "@/components/PdfViewer.vue";
import LiveMarkdownEditor from "@/components/LiveMarkdownEditor.vue";
import LocalPaperGraph from "@/components/LocalPaperGraph.vue";
import LabPane from "@/components/LabPane.vue";

const props = defineProps<{ slug: string }>();
const route = useRoute();
const router = useRouter();
const confirmDelete = ref(false);
const deletingPaper = ref(false);

async function handleDeleteCurrentPaper() {
  if (deletingPaper.value) return;
  if (!confirmDelete.value) {
    confirmDelete.value = true;
    setTimeout(() => (confirmDelete.value = false), 3500);
    return;
  }
  deletingPaper.value = true;
  try {
    await deletePaper(props.slug);
    await router.push("/");
  } catch (e) {
    showToast(e instanceof Error ? e.message : "Delete failed");
    deletingPaper.value = false;
    confirmDelete.value = false;
  }
}

const STAGES: Array<{ id: PaperStage; step: number; label: string }> = [
  { id: "blank", step: 1, label: "To-Read" },
  { id: "reading", step: 2, label: "Read" },
  { id: "socratic", step: 3, label: "Socratic" },
  { id: "done", step: 4, label: "Done" },
];

type SocraticStep = "lab" | "notes" | "debrief";
const socraticStep = ref<SocraticStep>(route.query.open === "lab" ? "lab" : "lab");
const isUnifiedSocratic = computed(() => stage.value === "socratic");

const paper = ref<PaperSummary | null>(null);
const stage = ref<PaperStage>("reading");
const noteText = ref("");
const noteDraft = ref("");
const saving = ref(false);
const savedFlash = ref(false);
const rawMode = ref(false);
const showPdf = ref(localStorage.getItem("socratic:show-pdf") !== "0");
const showLab = ref(route.query.open === "lab" || localStorage.getItem("socratic:show-lab") === "1");
const showNotes = ref(localStorage.getItem("socratic:show-notes") !== "0");
const showGraph = ref(localStorage.getItem("socratic:show-local-graph") !== "0");
const labCount = ref(0);
const hasRightPane = computed(() => isUnifiedSocratic.value || showLab.value || showGraph.value || showNotes.value);
const showApplyBar = computed(() => stage.value === "done");
const pdfWidthPct = ref(Number(localStorage.getItem("socratic:pdf-width-pct") || "50") || 50);
const graphHeightPct = ref(Number(localStorage.getItem("socratic:local-graph-pct") || "32") || 32);
const splitRootRef = ref<HTMLDivElement | null>(null);
const rightPaneRef = ref<HTMLDivElement | null>(null);
const draggingH = ref(false);
const draggingV = ref(false);
const graphNodes = ref<GraphNode[]>([]);
const graphEdges = ref<GraphEdge[]>([]);
const pdfRef = ref<InstanceType<typeof PdfViewer> | null>(null);
const toast = ref<string | null>(null);

const { sendToChat } = useAntigravityBridge();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let syncTimer: ReturnType<typeof setInterval> | null = null;

function showToast(msg: string) {
  toast.value = msg;
  setTimeout(() => {
    if (toast.value === msg) toast.value = null;
  }, 2400);
}

async function loadPaper() {
  const [pRes, gRes] = await Promise.all([
    fetchPaper(props.slug),
    fetchGraph().catch(() => null),
  ]);
  paper.value = pRes;
  labCount.value = pRes.lab_count ?? 0;
  if (route.query.open === "lab") {
    showLab.value = true;
    localStorage.setItem("socratic:show-lab", "1");
  }
  const rawStatus = pRes.status || "reading";
  stage.value =
    rawStatus === "to-read" || rawStatus === "blank"
      ? "blank"
      : rawStatus === "socratic" || rawStatus === "done"
        ? rawStatus
        : "reading";
  if (gRes) {
    graphNodes.value = gRes.nodes;
    graphEdges.value = gRes.edges;
  }
  if (pRes.rel_path) {
    const nRes = await fetchMarkdownNote(pRes.rel_path);
    noteText.value = nRes.content ?? "";
    noteDraft.value = noteText.value;
  }
}

async function saveNow() {
  const rel = paper.value?.rel_path;
  if (!rel || noteDraft.value === noteText.value || saving.value) return;
  saving.value = true;
  try {
    await saveMarkdownNote(rel, noteDraft.value);
    noteText.value = noteDraft.value;
    savedFlash.value = true;
    setTimeout(() => (savedFlash.value = false), 1500);
  } finally {
    saving.value = false;
  }
}

watch(noteDraft, (val) => {
  if (val === noteText.value) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveNow(), 500);
});

async function syncExternal() {
  const rel = paper.value?.rel_path;
  if (!rel || saving.value || noteDraft.value !== noteText.value) return;
  if (document.visibilityState !== "visible") return;
  try {
    const nRes = await fetchMarkdownNote(rel);
    const fresh = nRes.content ?? "";
    if (!saving.value && noteDraft.value === noteText.value && fresh !== noteText.value) {
      noteText.value = fresh;
      noteDraft.value = fresh;
    }
  } catch {
    // Ignore transient sync error
  }
}

onMounted(() => {
  void loadPaper();
  syncTimer = setInterval(() => void syncExternal(), 2000);
  window.addEventListener("focus", syncExternal);
});

onUnmounted(() => {
  if (saveTimer) clearTimeout(saveTimer);
  if (syncTimer) clearInterval(syncTimer);
  window.removeEventListener("focus", syncExternal);
});

watch(() => props.slug, () => void loadPaper());

function togglePdf() {
  if (showPdf.value && !showLab.value && !showNotes.value && !showGraph.value) return;
  showPdf.value = !showPdf.value;
  localStorage.setItem("socratic:show-pdf", showPdf.value ? "1" : "0");
}

function toggleLab() {
  if (isUnifiedSocratic.value) {
    socraticStep.value = "lab";
    return;
  }
  if (showLab.value && !showPdf.value && !showNotes.value && !showGraph.value) return;
  showLab.value = !showLab.value;
  localStorage.setItem("socratic:show-lab", showLab.value ? "1" : "0");
}

function toggleNotes() {
  if (isUnifiedSocratic.value) {
    socraticStep.value = "notes";
    return;
  }
  if (showNotes.value && !showPdf.value && !showLab.value && !showGraph.value) return;
  showNotes.value = !showNotes.value;
  localStorage.setItem("socratic:show-notes", showNotes.value ? "1" : "0");
}

function toggleGraph() {
  if (showGraph.value && !showPdf.value && !showLab.value && !showNotes.value) return;
  showGraph.value = !showGraph.value;
  localStorage.setItem("socratic:show-local-graph", showGraph.value ? "1" : "0");
}

function resetPdfSplit() {
  pdfWidthPct.value = 50;
  localStorage.setItem("socratic:pdf-width-pct", "50");
}

function resetGraphSplit() {
  graphHeightPct.value = 32;
  localStorage.setItem("socratic:local-graph-pct", "32");
}

function startHorizontalDrag(e: PointerEvent) {
  e.preventDefault();
  draggingH.value = true;
  const onMove = (ev: PointerEvent) => {
    const rect = splitRootRef.value?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = Math.max(24, Math.min(76, ((ev.clientX - rect.left) / rect.width) * 100));
    pdfWidthPct.value = Math.round(pct * 10) / 10;
  };
  const onUp = () => {
    draggingH.value = false;
    localStorage.setItem("socratic:pdf-width-pct", String(pdfWidthPct.value));
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

function startVerticalDrag(e: PointerEvent) {
  e.preventDefault();
  draggingV.value = true;
  const onMove = (ev: PointerEvent) => {
    const rect = rightPaneRef.value?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const pct = Math.max(16, Math.min(68, ((ev.clientY - rect.top) / rect.height) * 100));
    graphHeightPct.value = Math.round(pct * 10) / 10;
  };
  const onUp = () => {
    draggingV.value = false;
    localStorage.setItem("socratic:local-graph-pct", String(graphHeightPct.value));
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

async function changeStage(next: PaperStage) {
  stage.value = next;
  if (next === "socratic") {
    socraticStep.value = "lab";
  }
  await updatePaperStage(props.slug, next);
  showToast(`Stage → ${next}`);
}

async function handleStartDebriefInChat() {
  const title = paper.value?.title || props.slug;
  const msg = `/paper-debrief on "${title}" (${props.slug}) — let's go step by step.`;
  const res = await sendToChat(msg);
  showToast(res === "sent" ? "Started Socratic debrief in chat" : "Copied debrief prompt — paste in chat");
}

async function handleWrapUpPaper() {
  const title = paper.value?.title || props.slug;
  await changeStage("done");
  const msg = `Let's wrap up "${title}" (${props.slug}): write the # Socratic Dialogue Summary and log it.`;
  const res = await sendToChat(msg);
  showToast(res === "sent" ? "Marked Done & requested wrap-up summary" : "Marked Done — paste wrap-up in chat");
}

async function handleQuizThisPaper() {
  const title = paper.value?.title || props.slug;
  const msg = `Quiz me on "${title}" (${props.slug}) — 1 sharp question at a time, then record my grade with studio_record_quiz_result.`;
  const res = await sendToChat(msg);
  showToast(res === "sent" ? "Started paper quiz in chat" : "Copied quiz prompt — paste in chat");
}

async function handlePrimaryNextStep() {
  if (stage.value === "blank") {
    await changeStage("reading");
  } else if (stage.value === "reading") {
    await changeStage("socratic");
  } else if (stage.value === "socratic") {
    await handleWrapUpPaper();
  } else {
    await handleQuizThisPaper();
  }
}

async function onQuoteToNote(payload: { page: number; text: string; comment: string }) {
  await saveNow();
  const res = await appendPaperQuote(props.slug, {
    quote: payload.text,
    page: payload.page,
    note: payload.comment,
  });
  noteText.value = res.content;
  noteDraft.value = res.content;
  showToast(`Saved quote (p. ${payload.page})`);
}

async function onSaveFigureNote(payload: { page: number; jpegBase64: string; note: string }) {
  await saveNow();
  const res = await appendPaperFigureQuote(props.slug, {
    imageJpeg: payload.jpegBase64,
    page: payload.page,
    note: payload.note,
  });
  noteText.value = res.content;
  noteDraft.value = res.content;
  showToast(`Saved figure (p. ${payload.page})`);
}

async function onAskSelection(payload: { page: number; text: string; question: string }) {
  const title = paper.value?.title || props.slug;
  const msg = `In "${title}" (${props.slug}, p. ${payload.page}) — "${payload.text.slice(0, 220)}"\n\n${payload.question || "Please explain this passage."}`;
  const res = await sendToChat(msg);
  showToast(res === "sent" ? "Sent to chat" : "Copied — paste in chat");
}

async function onSendFigureChat(payload: { page: number; jpegBase64: string; note: string }) {
  const title = paper.value?.title || props.slug;
  const msg = `In "${title}" (${props.slug}, p. ${payload.page}) — ${payload.note || "Please explain this cropped figure."}`;
  const res = await sendToChat(msg);
  showToast(res === "sent" ? "Sent figure prompt to chat" : "Copied — paste in chat");
}

async function onExplainSelection(payload: { page: number; text: string }) {
  if (isUnifiedSocratic.value) {
    socraticStep.value = "lab";
  } else {
    showLab.value = true;
    localStorage.setItem("socratic:show-lab", "1");
  }
  const title = paper.value?.title || props.slug;
  const msg = [
    `Explain Visually — build an interactive Socratic Lab HTML widget for "${title}" (${props.slug}, p. ${payload.page}):`,
    `Passage/Equation: "${payload.text.slice(0, 380)}"`,
    `Save it to Wiki/Papers/assets/${props.slug}_<topic>.html and embed a collapsible #interactive card in # Notes.`,
    `Include: (1) live sliders + concrete 3-number toy example, (2) a "Try to Break It" hands-on challenge with <meta name="socratic-challenge"> and <meta name="socratic-answer">, and (3) a clickable symbol/equation glossary with plain-English pronunciation.`,
  ].join("\n");
  const res = await sendToChat(msg);
  showToast(res === "sent" ? "Opened Lab & requested visual explainer" : "Copied visual prompt — paste in chat");
}

async function onExplainFigure(payload: { page: number; jpegBase64: string; note: string }) {
  if (isUnifiedSocratic.value) {
    socraticStep.value = "lab";
  } else {
    showLab.value = true;
    localStorage.setItem("socratic:show-lab", "1");
  }
  const title = paper.value?.title || props.slug;
  const msg = [
    `Explain Visually — build an interactive Socratic Lab HTML widget for the figure on p. ${payload.page} of "${title}" (${props.slug}).`,
    payload.note ? `Focus: ${payload.note}` : "",
    `Save it to Wiki/Papers/assets/${props.slug}_p${payload.page}_figure.html and embed a collapsible #interactive card in # Notes.`,
    `Include: (1) live sliders + concrete 3-number toy example, (2) a "Try to Break It" hands-on challenge with <meta name="socratic-challenge"> and <meta name="socratic-answer">, and (3) a clickable symbol/equation glossary with plain-English pronunciation.`,
  ]
    .filter(Boolean)
    .join("\n");
  const res = await sendToChat(msg);
  showToast(res === "sent" ? "Opened Lab & requested figure explainer" : "Copied figure prompt — paste in chat");
}

async function handleApplyBridge(kind: "thesis" | "experiment" | "paper_club") {
  const title = paper.value?.title || props.slug;
  let msg = "";
  if (kind === "thesis") {
    msg = `Apply "${title}" (${props.slug}) to my PhD Dissertation: identify the exact chapter/section in Projects/Dissertation/, draft a crisp Related Work / positioning paragraph in LaTeX (highlighting how it contrasts with my Hybrid Modeling thesis), and suggest where to link it.`;
  } else if (kind === "experiment") {
    msg = `Apply "${title}" (${props.slug}) by designing a minimal 20–40 line Python/NumPy toy experiment (using synthetic data) that reproduces its core mechanism or failure mode so I can test and tinker with it directly.`;
  } else {
    msg = `Pitch "${title}" (${props.slug}) for The Biomedical AI Paper Club (~/Documents/paper_club): give me a sharp hook, 3 visual demo beats (reusing any Socratic Lab widgets we built), and why biomedical AI practitioners should care.`;
  }
  const res = await sendToChat(msg);
  showToast(res === "sent" ? "Sent Apply prompt to chat" : "Copied Apply prompt — paste in chat");
}
</script>

<template>
  <div class="flex h-[calc(100vh-3rem)] flex-col overflow-hidden px-3 py-2.5 sm:px-4">
    <!-- Compact Paper Header -->
    <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
      <div class="flex min-w-0 items-center gap-2">
        <RouterLink to="/" class="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A]">
          <ArrowLeft class="h-3.5 w-3.5" />
          Reads
        </RouterLink>
        <h1 class="truncate font-serif-editorial text-sm font-semibold text-[#0F172A] sm:text-base">
          {{ paper?.title || slug }}
        </h1>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <span v-if="toast" class="rounded-full bg-[#F0FDFA] px-2.5 py-0.5 text-[11px] font-medium text-[#0F766E] ring-1 ring-[#99F6E4]">
          {{ toast }}
        </span>

        <!-- Panel visibility toggles: PDF · Lab · Graph · Notes -->
        <div class="flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5">
          <button
            type="button"
            @click="togglePdf"
            :class="['inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition', showPdf ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B] hover:text-[#0F172A]']"
            title="Show/Hide PDF"
          >
            <FileText class="h-3 w-3" />
            PDF
          </button>
          <button
            type="button"
            @click="toggleLab"
            :class="['inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition', showLab ? 'bg-white text-[#6D28D9] shadow-sm' : 'text-[#64748B] hover:text-[#0F172A]']"
            title="Show/Hide Interactive Lab"
          >
            <FlaskConical class="h-3 w-3" />
            Lab
            <span
              v-if="labCount > 0"
              class="rounded-full bg-[#EDE9FE] px-1 text-[9.5px] font-semibold text-[#6D28D9]"
            >
              {{ labCount }}
            </span>
          </button>
          <button
            type="button"
            @click="toggleGraph"
            :class="['inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition', showGraph ? 'bg-white text-[#0D9488] shadow-sm' : 'text-[#64748B] hover:text-[#0F172A]']"
            title="Show/Hide Local Graph"
          >
            <Network class="h-3 w-3" />
            Graph
          </button>
          <button
            type="button"
            @click="toggleNotes"
            :class="['inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition', showNotes ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B] hover:text-[#0F172A]']"
            title="Show/Hide Notes"
          >
            <StickyNote class="h-3 w-3" />
            Notes
          </button>
        </div>

        <!-- Step-by-step Workflow Stepper -->
        <div class="flex items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5">
          <button
            v-for="s in STAGES"
            :key="s.id"
            type="button"
            @click="changeStage(s.id)"
            :class="[
              'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition',
              stage === s.id ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B] hover:text-[#0F172A]',
            ]"
          >
            <span
              :class="[
                'flex h-3.5 w-3.5 items-center justify-center rounded-full text-[9px] font-bold',
                stage === s.id ? 'bg-[#0D9488] text-white' : 'bg-[#E2E8F0] text-[#64748B]',
              ]"
            >
              {{ s.step }}
            </span>
            {{ s.label }}
          </button>
        </div>

        <button
          type="button"
          @click="handlePrimaryNextStep"
          class="inline-flex items-center gap-1 rounded-full bg-[#0D9488] px-3 py-1 text-[11px] font-semibold text-white shadow-sm transition hover:bg-[#0F766E]"
        >
          <Brain v-if="stage === 'done'" class="h-3 w-3" />
          <span>
            {{
              stage === "blank"
                ? "Start Reading"
                : stage === "reading"
                  ? "Start Socratic"
                  : stage === "socratic"
                    ? "Wrap Up → Done"
                    : "Quiz Me"
            }}
          </span>
          <ArrowRight v-if="stage !== 'done'" class="h-3 w-3" />
        </button>

        <button
          type="button"
          :disabled="deletingPaper"
          @click="handleDeleteCurrentPaper"
          :title="confirmDelete ? 'Click again to permanently delete note + PDF from laptop' : 'Delete paper & notes from laptop'"
          :class="[
            'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition',
            confirmDelete
              ? 'border-red-600 bg-red-600 text-white'
              : 'border-[#E2E8F0] bg-white text-[#64748B] hover:border-red-200 hover:bg-red-50 hover:text-red-600',
          ]"
        >
          <Loader2 v-if="deletingPaper" class="h-3 w-3 animate-spin" />
          <Trash2 v-else class="h-3 w-3" />
          <span v-if="confirmDelete">Delete?</span>
        </button>
      </div>
    </div>

    <!-- Apply Action Bar (active in Socratic / Done) -->
    <div
      v-if="showApplyBar"
      class="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CCFBF1] bg-[#F0FDFA]/80 px-3 py-1.5 text-xs"
    >
      <span class="font-semibold text-[#0F766E]">Apply this paper:</span>
      <div class="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          @click="handleApplyBridge('thesis')"
          class="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#0F766E] transition hover:bg-[#CCFBF1]/50"
        >
          <BookOpen class="h-3 w-3" />
          Draft Thesis Link / LaTeX
        </button>
        <button
          type="button"
          @click="handleApplyBridge('experiment')"
          class="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#0F766E] transition hover:bg-[#CCFBF1]/50"
        >
          <Terminal class="h-3 w-3" />
          Design a Toy Experiment
        </button>
        <button
          type="button"
          @click="handleApplyBridge('paper_club')"
          class="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#0F766E] transition hover:bg-[#CCFBF1]/50"
        >
          <Video class="h-3 w-3" />
          Pitch to Paper Club
        </button>
      </div>
    </div>

    <!-- Draggable Split Workspace: PDF (left) + Lab, Local Graph & Notes (right) -->
    <div
      ref="splitRootRef"
      :class="['flex min-h-0 flex-1 flex-col lg:flex-row', draggingH ? 'select-none cursor-col-resize' : '']"
    >
      <div
        v-if="showPdf"
        :style="hasRightPane ? { flexBasis: `${pdfWidthPct}%` } : undefined"
        :class="['min-h-0 min-w-0', hasRightPane ? 'shrink-0' : 'flex-1', draggingH ? 'pointer-events-none' : '']"
      >
        <PdfViewer
          v-if="paper?.has_pdf"
          ref="pdfRef"
          :slug="slug"
          :pdf-url="`/api/studio/papers/${encodeURIComponent(slug)}/pdf`"
          @quote-to-note="onQuoteToNote"
          @ask-selection="onAskSelection"
          @explain-selection="onExplainSelection"
          @save-figure-note="onSaveFigureNote"
          @send-figure-chat="onSendFigureChat"
          @explain-figure="onExplainFigure"
        />
        <div v-else class="flex h-full items-center justify-center rounded-2xl border border-[#E2E8F0] bg-white text-xs text-[#64748B]">
          No local PDF linked for this paper yet.
        </div>
      </div>

      <!-- Draggable Vertical Splitter (PDF <-> Right Pane) -->
      <div
        v-if="showPdf && hasRightPane"
        role="separator"
        aria-orientation="vertical"
        title="Drag to resize · Double-click to reset"
        @pointerdown="startHorizontalDrag"
        @dblclick="resetPdfSplit"
        class="group hidden w-2.5 shrink-0 cursor-col-resize items-center justify-center lg:flex"
      >
        <div :class="['h-12 w-1 rounded-full transition-colors', draggingH ? 'bg-[#0D9488]' : 'bg-[#CBD5E1]/80 group-hover:bg-[#0D9488]']" />
      </div>

      <div
        v-if="hasRightPane"
        ref="rightPaneRef"
        :class="['flex min-h-0 min-w-0 flex-1 flex-col gap-2', draggingV ? 'select-none cursor-row-resize' : '', draggingH ? 'pointer-events-none' : '']"
      >
        <!-- UNIFIED SOCRATIC WORKSPACE (Lab + Notes + Debrief step-by-step) -->
        <template v-if="isUnifiedSocratic">
          <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[#DDD6FE] bg-white shadow-sm">
            <!-- Step-by-step Socratic Bar -->
            <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#EDE9FE] bg-[#F5F3FF]/70 px-3 py-2 text-xs">
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  @click="socraticStep = 'lab'"
                  :class="[
                    'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition',
                    socraticStep === 'lab'
                      ? 'bg-[#6D28D9] text-white shadow-sm'
                      : 'bg-white text-[#5B21B6] ring-1 ring-[#DDD6FE] hover:bg-[#EDE9FE]',
                  ]"
                >
                  <FlaskConical class="h-3 w-3" />
                  1. Play &amp; Break
                  <span v-if="labCount > 0" class="rounded-full bg-white/20 px-1 text-[9.5px]">{{ labCount }}</span>
                </button>
                <ArrowRight class="h-3 w-3 text-[#A78BFA]" />
                <button
                  type="button"
                  @click="socraticStep = 'notes'"
                  :class="[
                    'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition',
                    socraticStep === 'notes'
                      ? 'bg-[#0F172A] text-white shadow-sm'
                      : 'bg-white text-[#334155] ring-1 ring-[#E2E8F0] hover:bg-slate-50',
                  ]"
                >
                  <StickyNote class="h-3 w-3" />
                  2. Notes
                </button>
                <ArrowRight class="h-3 w-3 text-[#A78BFA]" />
                <button
                  type="button"
                  @click="socraticStep = 'debrief'"
                  :class="[
                    'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition',
                    socraticStep === 'debrief'
                      ? 'bg-[#0D9488] text-white shadow-sm'
                      : 'bg-white text-[#0F766E] ring-1 ring-[#99F6E4] hover:bg-[#F0FDFA]',
                  ]"
                >
                  <MessageSquare class="h-3 w-3" />
                  3. Debrief &amp; Apply
                </button>
              </div>

              <button
                type="button"
                @click="handleStartDebriefInChat"
                class="inline-flex items-center gap-1 rounded-full bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[#1E293B]"
              >
                <Sparkles class="h-3 w-3 text-[#2DD4BF]" />
                Debrief in Chat
              </button>
            </div>

            <!-- Step 1: Interactive Lab -->
            <div v-if="socraticStep === 'lab'" class="flex min-h-0 flex-1 flex-col">
              <LabPane
                :slug="slug"
                :paper-title="paper?.title || slug"
                class="min-h-0 flex-1"
                @toast="showToast"
                @count-change="(c) => (labCount = c)"
              />
              <div class="flex shrink-0 items-center justify-between border-t border-[#E2E8F0] bg-[#FAFAF8] px-3 py-2 text-xs">
                <span class="text-[11px] text-[#64748B]">Step 1 of 3 · Tinker with sliders &amp; break the assumptions</span>
                <button
                  type="button"
                  @click="socraticStep = 'notes'"
                  class="inline-flex items-center gap-1 rounded-full bg-[#0F172A] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#1E293B]"
                >
                  Next: Review Notes
                  <ArrowRight class="h-3 w-3" />
                </button>
              </div>
            </div>

            <!-- Step 2: Unified Notes -->
            <div v-else-if="socraticStep === 'notes'" class="flex min-h-0 flex-1 flex-col">
              <div class="flex shrink-0 items-center justify-between border-b border-[#F1F5F9] px-3.5 py-2">
                <div class="flex items-center gap-2">
                  <span class="font-serif-editorial text-sm font-semibold text-[#0F172A]">Notes &amp; Highlights</span>
                  <span v-if="saving || noteDraft !== noteText" class="inline-flex items-center gap-1 text-[10px] text-[#64748B]">
                    <Loader2 class="h-3 w-3 animate-spin text-[#0D9488]" /> Saving…
                  </span>
                  <span v-else-if="savedFlash" class="inline-flex items-center gap-1 text-[10px] text-[#0D9488]">
                    <Check class="h-3 w-3" /> Saved
                  </span>
                </div>
                <button
                  type="button"
                  @click="rawMode = !rawMode"
                  :class="[
                    'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition',
                    rawMode ? 'border-[#0D9488] bg-[#0D9488] text-white' : 'border-[#E2E8F0] bg-[#FAFAF8] text-[#475569]',
                  ]"
                >
                  <Code2 class="h-3 w-3" /> Raw
                </button>
              </div>
              <div class="min-h-0 flex-1 overflow-y-auto p-3.5">
                <textarea
                  v-if="rawMode"
                  v-model="noteDraft"
                  class="h-full min-h-[260px] w-full resize-none rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-3 font-mono-code text-xs leading-relaxed text-[#0F172A] focus:border-[#0D9488] focus:bg-white focus:outline-none"
                />
                <LiveMarkdownEditor
                  v-else
                  v-model="noteDraft"
                  @jump-to-page="(p) => pdfRef?.jumpToPage(p)"
                />
              </div>
              <div class="flex shrink-0 items-center justify-between border-t border-[#E2E8F0] bg-[#FAFAF8] px-3 py-2 text-xs">
                <button
                  type="button"
                  @click="socraticStep = 'lab'"
                  class="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-3 py-1 text-[11px] font-medium text-[#475569] hover:bg-slate-50"
                >
                  <ArrowLeft class="h-3 w-3" /> Back to Labs
                </button>
                <button
                  type="button"
                  @click="socraticStep = 'debrief'"
                  class="inline-flex items-center gap-1 rounded-full bg-[#0D9488] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#0F766E]"
                >
                  Next: Debrief &amp; Apply
                  <ArrowRight class="h-3 w-3" />
                </button>
              </div>
            </div>

            <!-- Step 3: Socratic Debrief & Apply -->
            <div v-else class="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto p-5">
              <div class="space-y-4">
                <div class="rounded-2xl border border-[#CCFBF1] bg-[#F0FDFA]/70 p-4">
                  <h3 class="font-serif-editorial text-sm font-semibold text-[#0F172A]">
                    Step 3 · Stress-Test &amp; Synthesize
                  </h3>
                  <p class="mt-1 text-xs leading-relaxed text-[#475569]">
                    Run a live Socratic sparring dialogue in Antigravity chat (or voice) grounded in your highlights and Lab playgrounds, then bridge this paper into your work.
                  </p>
                  <div class="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      @click="handleStartDebriefInChat"
                      class="inline-flex items-center gap-1.5 rounded-full bg-[#0D9488] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0F766E]"
                    >
                      <MessageSquare class="h-3.5 w-3.5" />
                      Start Socratic Debrief
                    </button>
                    <button
                      type="button"
                      @click="handleQuizThisPaper"
                      class="inline-flex items-center gap-1.5 rounded-full border border-[#DDD6FE] bg-[#F5F3FF] px-3.5 py-1.5 text-xs font-semibold text-[#6D28D9] hover:bg-[#EDE9FE]"
                    >
                      <Brain class="h-3.5 w-3.5" />
                      Quick 1-Question Quiz
                    </button>
                  </div>
                </div>

                <div class="rounded-2xl border border-[#E2E8F0] bg-[#FAFAF8] p-4">
                  <div class="text-xs font-semibold text-[#0F172A]">Apply This Paper</div>
                  <div class="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      @click="handleApplyBridge('thesis')"
                      class="inline-flex items-center gap-1.5 rounded-full border border-[#99F6E4] bg-white px-3 py-1.5 text-xs font-medium text-[#0F766E] hover:bg-[#F0FDFA]"
                    >
                      <BookOpen class="h-3.5 w-3.5" />
                      Draft Thesis Link / LaTeX
                    </button>
                    <button
                      type="button"
                      @click="handleApplyBridge('experiment')"
                      class="inline-flex items-center gap-1.5 rounded-full border border-[#99F6E4] bg-white px-3 py-1.5 text-xs font-medium text-[#0F766E] hover:bg-[#F0FDFA]"
                    >
                      <Terminal class="h-3.5 w-3.5" />
                      Design a Toy Experiment
                    </button>
                    <button
                      type="button"
                      @click="handleApplyBridge('paper_club')"
                      class="inline-flex items-center gap-1.5 rounded-full border border-[#99F6E4] bg-white px-3 py-1.5 text-xs font-medium text-[#0F766E] hover:bg-[#F0FDFA]"
                    >
                      <Video class="h-3.5 w-3.5" />
                      Pitch to Paper Club
                    </button>
                  </div>
                </div>
              </div>

              <div class="mt-4 flex items-center justify-between border-t border-[#E2E8F0] pt-3">
                <button
                  type="button"
                  @click="socraticStep = 'notes'"
                  class="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-3 py-1 text-[11px] font-medium text-[#475569] hover:bg-slate-50"
                >
                  <ArrowLeft class="h-3 w-3" /> Back to Notes
                </button>
                <button
                  type="button"
                  @click="handleWrapUpPaper"
                  class="inline-flex items-center gap-1.5 rounded-full bg-[#0F172A] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                >
                  <Check class="h-3.5 w-3.5 text-[#2DD4BF]" />
                  Wrap Up &amp; Mark Done
                </button>
              </div>
            </div>
          </div>
        </template>

        <!-- CLASSIC FLEXIBLE SPLIT WORKSPACE (To-Read / Read / Done) -->
        <template v-else>
        <div
          v-if="showLab"
          :class="['min-h-[260px] min-w-0 overflow-hidden rounded-2xl border border-[#DDD6FE] bg-white shadow-sm', (showGraph || showNotes) ? 'flex-1' : 'h-full flex-1', draggingH || draggingV ? 'pointer-events-none' : '']"
        >
          <LabPane
            :slug="slug"
            :paper-title="paper?.title || slug"
            @toast="showToast"
            @count-change="(c) => (labCount = c)"
          />
        </div>
        <div
          v-if="showGraph"
          :style="showNotes ? { flexBasis: `${graphHeightPct}%` } : undefined"
          :class="['min-h-[120px] min-w-0', showNotes ? 'shrink-0' : 'flex-1', draggingV ? 'pointer-events-none' : '']"
        >
          <LocalPaperGraph
            :slug="slug"
            :paper-title="paper?.title || slug"
            :nodes="graphNodes"
            :edges="graphEdges"
            class="h-full"
          />
        </div>

        <!-- Draggable Horizontal Splitter (Graph <-> Notes) -->
        <div
          v-if="showGraph && showNotes"
          role="separator"
          aria-orientation="horizontal"
          title="Drag to resize · Double-click to reset"
          @pointerdown="startVerticalDrag"
          @dblclick="resetGraphSplit"
          class="group flex h-2.5 shrink-0 cursor-row-resize items-center justify-center"
        >
          <div :class="['h-1 w-12 rounded-full transition-colors', draggingV ? 'bg-[#0D9488]' : 'bg-[#CBD5E1]/80 group-hover:bg-[#0D9488]']" />
        </div>

        <div
          v-if="showNotes"
          :class="['flex min-h-0 flex-1 flex-col rounded-2xl border border-[#E2E8F0] bg-white p-3.5', draggingV ? 'pointer-events-none' : '']"
        >
          <div class="mb-2.5 flex shrink-0 items-center justify-between border-b border-[#F1F5F9] pb-2">
            <div class="flex items-center gap-2">
              <span class="font-serif-editorial text-sm font-semibold text-[#0F172A]">Notes</span>
              <span v-if="saving || noteDraft !== noteText" class="inline-flex items-center gap-1 text-[10px] text-[#64748B]">
                <Loader2 class="h-3 w-3 animate-spin text-[#0D9488]" />
                Saving…
              </span>
              <span v-else-if="savedFlash" class="inline-flex items-center gap-1 text-[10px] text-[#0D9488]">
                <Check class="h-3 w-3" />
                Saved
              </span>
            </div>

            <div class="flex items-center gap-1.5">
              <button
                type="button"
                @click="rawMode = !rawMode"
                :class="[
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                  rawMode
                    ? 'border-[#0D9488] bg-[#0D9488] text-white'
                    : 'border-[#E2E8F0] bg-[#FAFAF8] text-[#475569]',
                ]"
              >
                <Code2 class="h-3 w-3" />
                <span>Raw</span>
              </button>
            </div>
          </div>

          <div class="min-h-0 flex-1 overflow-y-auto pr-1">
            <textarea
              v-if="rawMode"
              v-model="noteDraft"
              class="h-full min-h-[260px] w-full resize-none rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-3 font-mono-code text-xs leading-relaxed text-[#0F172A] focus:border-[#0D9488] focus:bg-white focus:outline-none"
            />
            <LiveMarkdownEditor
              v-else
              v-model="noteDraft"
              @jump-to-page="(p) => pdfRef?.jumpToPage(p)"
            />
          </div>
        </div>
        </template>
      </div>
    </div>
  </div>
</template>
