<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { ArrowLeft, Check, Code2, Loader2, Network } from "lucide-vue-next";
import {
  appendPaperFigureQuote,
  appendPaperQuote,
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

const props = defineProps<{ slug: string }>();

const STAGES: Array<{ id: PaperStage; label: string }> = [
  { id: "blank", label: "To-Read" },
  { id: "reading", label: "Reading" },
  { id: "socratic", label: "Socratic" },
  { id: "done", label: "Done" },
];

const paper = ref<PaperSummary | null>(null);
const stage = ref<PaperStage>("reading");
const noteText = ref("");
const noteDraft = ref("");
const saving = ref(false);
const savedFlash = ref(false);
const rawMode = ref(false);
const showGraph = ref(localStorage.getItem("socratic:show-local-graph") !== "0");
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

function toggleGraph() {
  showGraph.value = !showGraph.value;
  localStorage.setItem("socratic:show-local-graph", showGraph.value ? "1" : "0");
}

async function changeStage(next: PaperStage) {
  stage.value = next;
  await updatePaperStage(props.slug, next);
  showToast(`Stage → ${next}`);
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

      <div class="flex items-center gap-2">
        <span v-if="toast" class="rounded-full bg-[#F0FDFA] px-2.5 py-0.5 text-[11px] font-medium text-[#0F766E] ring-1 ring-[#99F6E4]">
          {{ toast }}
        </span>
        <div class="flex items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5">
          <button
            v-for="s in STAGES"
            :key="s.id"
            type="button"
            @click="changeStage(s.id)"
            :class="[
              'rounded-full px-2.5 py-0.5 text-[11px] font-medium transition',
              stage === s.id ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B] hover:text-[#0F172A]',
            ]"
          >
            {{ s.label }}
          </button>
        </div>
      </div>
    </div>

    <!-- Split Workspace: PDF (left) + Local Graph & Notes (right) -->
    <div class="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-2">
      <div class="min-h-0">
        <PdfViewer
          v-if="paper?.has_pdf"
          ref="pdfRef"
          :slug="slug"
          :pdf-url="`/api/studio/papers/${encodeURIComponent(slug)}/pdf`"
          @quote-to-note="onQuoteToNote"
          @ask-selection="onAskSelection"
          @save-figure-note="onSaveFigureNote"
          @send-figure-chat="onSendFigureChat"
        />
        <div v-else class="flex h-full items-center justify-center rounded-2xl border border-[#E2E8F0] bg-white text-xs text-[#64748B]">
          No local PDF linked for this paper yet.
        </div>
      </div>

      <div class="flex min-h-0 flex-col gap-2.5">
        <LocalPaperGraph
          v-if="showGraph"
          :slug="slug"
          :paper-title="paper?.title || slug"
          :nodes="graphNodes"
          :edges="graphEdges"
        />

        <div class="flex min-h-0 flex-1 flex-col rounded-2xl border border-[#E2E8F0] bg-white p-3.5">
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
                @click="toggleGraph"
                :class="[
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                  showGraph
                    ? 'border-[#99F6E4] bg-[#F0FDFA] text-[#0D9488]'
                    : 'border-[#E2E8F0] bg-[#FAFAF8] text-[#475569]',
                ]"
              >
                <Network class="h-3 w-3" />
                <span>{{ showGraph ? "Hide Graph" : "Graph" }}</span>
              </button>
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
      </div>
    </div>
  </div>
</template>
