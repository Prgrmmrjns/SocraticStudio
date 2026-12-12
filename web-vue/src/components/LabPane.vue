<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import {
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FlaskConical,
  Maximize2,
  Minimize2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-vue-next";
import { createFlashcard, fetchPaperLabs, type LabWidget } from "@/lib/studioApi";
import { useAntigravityBridge } from "@/lib/antigravityBridge";

const props = defineProps<{
  slug: string;
  paperTitle: string;
}>();

const emit = defineEmits<{
  (e: "toast", msg: string): void;
  (e: "count-change", count: number): void;
}>();

const { sendToChat } = useAntigravityBridge();

const labs = ref<LabWidget[]>([]);
const loading = ref(true);
const activeId = ref<string | null>(null);
const fullscreen = ref(false);
const cacheBust = ref(Date.now());

// Quick "Save Challenge -> Quiz Card" drawer
const quizDrawerOpen = ref(false);
const quizFront = ref("");
const quizBack = ref("");
const quizSaving = ref(false);
const quizSaved = ref(false);

let pollTimer: ReturnType<typeof setInterval> | null = null;

const activeIndex = computed(() => {
  if (!labs.value.length) return -1;
  const idx = labs.value.findIndex((l) => l.id === activeId.value);
  return idx >= 0 ? idx : 0;
});

const activeLab = computed<LabWidget | null>(() => {
  if (activeIndex.value < 0) return null;
  return labs.value[activeIndex.value] ?? null;
});

function stepLab(delta: number) {
  if (labs.value.length <= 1) return;
  const next = (activeIndex.value + delta + labs.value.length) % labs.value.length;
  activeId.value = labs.value[next].id;
  quizDrawerOpen.value = false;
}

async function loadLabs(silent = false) {
  if (!silent) loading.value = true;
  try {
    const res = await fetchPaperLabs(props.slug);
    const prevKey = labs.value.map((l) => `${l.id}:${l.updated_at}`).join("|");
    const nextKey = res.labs.map((l) => `${l.id}:${l.updated_at}`).join("|");
    if (prevKey !== nextKey || !silent) {
      labs.value = res.labs;
      emit("count-change", res.labs.length);
      if (prevKey !== nextKey) {
        cacheBust.value = Date.now();
      }
      if (!activeId.value || !res.labs.some((l) => l.id === activeId.value)) {
        activeId.value = res.labs[0]?.id ?? null;
      }
    }
  } catch {
    if (!silent) labs.value = [];
  } finally {
    if (!silent) loading.value = false;
  }
}

async function handleBuildIntuitionKit() {
  const prompt = [
    `Build an Intuition Kit for "${props.paperTitle}" (${props.slug}):`,
    `Create 2–3 standalone interactive HTML Lab widgets saved to Wiki/Papers/assets/${props.slug}_<topic>.html and embed each as a collapsible #interactive card in the paper's # Notes.`,
    `Each widget MUST include:`,
    `1) Live sliders/toggles with a concrete 3-number toy numerical example`,
    `2) A built-in "Try to Break It" hands-on challenge (plus <meta name="socratic-challenge" content="..."> and <meta name="socratic-answer" content="..."> tags)`,
    `3) A clickable symbol/equation glossary with plain-English pronunciation (no raw Greek mystery).`,
  ].join("\n");
  const status = await sendToChat(prompt);
  emit(
    "toast",
    status === "sent"
      ? "Requested Intuition Kit in chat — widgets will appear here automatically"
      : "Copied Intuition Kit prompt — paste in chat",
  );
}

function openQuizDrawer() {
  const lab = activeLab.value;
  if (!lab) return;
  quizSaved.value = false;
  quizFront.value =
    lab.challenge_prompt ||
    `[${lab.title}] In "${props.paperTitle}", what breaks or flips when you push the key assumption in this Lab?`;
  quizBack.value =
    lab.challenge_answer ||
    `Explain the failure mode and intuition demonstrated in ${lab.title}.`;
  quizDrawerOpen.value = true;
}

async function saveQuizCard() {
  if (!quizFront.value.trim() || !quizBack.value.trim() || quizSaving.value) return;
  quizSaving.value = true;
  try {
    await createFlashcard({
      front: quizFront.value.trim(),
      back: quizBack.value.trim(),
      source_slug: props.slug,
      status: "active",
      origin: "lab",
    });
    quizSaved.value = true;
    emit("toast", "Saved Lab challenge to FSRS Quiz deck");
    setTimeout(() => {
      quizDrawerOpen.value = false;
      quizSaved.value = false;
    }, 900);
  } catch (e) {
    emit("toast", e instanceof Error ? e.message : "Could not save Quiz card");
  } finally {
    quizSaving.value = false;
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape" && fullscreen.value) {
    fullscreen.value = false;
  }
}

onMounted(() => {
  void loadLabs(false);
  pollTimer = setInterval(() => void loadLabs(true), 3000);
  window.addEventListener("keydown", onKeyDown);
});

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer);
  window.removeEventListener("keydown", onKeyDown);
});

watch(
  () => props.slug,
  () => {
    activeId.value = null;
    quizDrawerOpen.value = false;
    void loadLabs(false);
  },
);
</script>

<template>
  <div
    :class="[
      'flex min-h-0 flex-col bg-[#FAFAF8]',
      fullscreen ? 'fixed inset-3 z-50 overflow-hidden rounded-2xl border border-[#CBD5E1] shadow-2xl' : 'h-full',
    ]"
  >
    <!-- Header -->
    <div class="flex shrink-0 items-center justify-between gap-2 border-b border-[#E2E8F0] bg-white px-3 py-1.5 text-xs">
      <div class="flex min-w-0 items-center gap-1.5">
        <FlaskConical class="h-3.5 w-3.5 shrink-0 text-[#0D9488]" />
        <span class="font-semibold text-[#0F172A]">Interactive Lab</span>
        <span
          v-if="labs.length > 0"
          class="rounded-full bg-[#F0FDFA] px-1.5 py-0.5 text-[10px] font-semibold text-[#0F766E] ring-1 ring-[#99F6E4]"
        >
          {{ labs.length }}
        </span>
      </div>

      <div class="flex shrink-0 items-center gap-1">
        <button
          type="button"
          @click="handleBuildIntuitionKit"
          class="inline-flex items-center gap-1 rounded-full bg-[#0D9488] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[#0F766E]"
          title="Generate 2–3 interactive playgrounds for the core equations & concepts in this paper"
        >
          <Sparkles class="h-3 w-3" />
          Build Intuition Kit
        </button>
        <button
          type="button"
          @click="loadLabs(false); cacheBust = Date.now()"
          class="rounded-lg p-1 text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]"
          title="Reload Lab widgets"
        >
          <RefreshCw class="h-3.5 w-3.5" />
        </button>
        <button
          v-if="activeLab"
          type="button"
          @click="fullscreen = !fullscreen"
          class="rounded-lg p-1 text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]"
          :title="fullscreen ? 'Exit fullscreen (Esc)' : 'Expand Lab fullscreen'"
        >
          <Minimize2 v-if="fullscreen" class="h-3.5 w-3.5" />
          <Maximize2 v-else class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Widget Tabs + Actions -->
    <div
      v-if="labs.length > 0"
      class="flex shrink-0 items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5"
    >
      <div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        <button
          v-for="lab in labs"
          :key="lab.id"
          type="button"
          @click="activeId = lab.id; quizDrawerOpen = false"
          :class="[
            'shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition',
            activeLab?.id === lab.id
              ? 'bg-[#0F172A] text-white shadow-sm'
              : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0] hover:bg-slate-100',
          ]"
        >
          {{ lab.title }}
        </button>
      </div>

      <div v-if="activeLab" class="flex shrink-0 items-center gap-1">
        <div
          v-if="labs.length > 1"
          class="mr-1 inline-flex items-center gap-0.5 rounded-full border border-[#E2E8F0] bg-white px-1 py-0.5 text-[10px] font-semibold text-[#475569]"
        >
          <button
            type="button"
            @click="stepLab(-1)"
            class="rounded-full p-0.5 hover:bg-slate-100 hover:text-[#0F172A]"
            title="Previous Lab widget"
          >
            <ChevronLeft class="h-3 w-3" />
          </button>
          <span class="px-1 tabular-nums">{{ activeIndex + 1 }}/{{ labs.length }}</span>
          <button
            type="button"
            @click="stepLab(1)"
            class="rounded-full p-0.5 hover:bg-slate-100 hover:text-[#0F172A]"
            title="Next Lab widget"
          >
            <ChevronRight class="h-3 w-3" />
          </button>
        </div>
        <button
          type="button"
          @click="openQuizDrawer"
          class="inline-flex items-center gap-1 rounded-full border border-[#DDD6FE] bg-[#F5F3FF] px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9] transition hover:bg-[#EDE9FE]"
          title="Save this Lab's Break-It challenge as an FSRS Quiz card"
        >
          <Brain class="h-3 w-3" />
          Save → Quiz
        </button>
        <a
          :href="activeLab.url"
          target="_blank"
          rel="noopener noreferrer"
          class="rounded-md p-1 text-[#64748B] hover:bg-slate-200/70 hover:text-[#0F172A]"
          title="Open widget in new tab"
        >
          <ExternalLink class="h-3 w-3" />
        </a>
      </div>
    </div>

    <!-- Optional Quick Quiz Card Drawer -->
    <div
      v-if="quizDrawerOpen"
      class="shrink-0 space-y-2 border-b border-[#DDD6FE] bg-[#F5F3FF]/80 px-3 py-2.5 text-xs"
    >
      <div class="flex items-center justify-between">
        <span class="font-semibold text-[#5B21B6]">Save Lab Challenge as FSRS Quiz Card</span>
        <button type="button" @click="quizDrawerOpen = false" class="rounded p-0.5 text-[#6D28D9] hover:bg-[#EDE9FE]">
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
      <textarea
        v-model="quizFront"
        rows="2"
        placeholder="Question / Break-It challenge prompt…"
        class="w-full rounded-lg border border-[#DDD6FE] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#7C3AED] focus:outline-none"
      />
      <textarea
        v-model="quizBack"
        rows="2"
        placeholder="Core intuition / answer…"
        class="w-full rounded-lg border border-[#DDD6FE] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#7C3AED] focus:outline-none"
      />
      <div class="flex justify-end gap-1.5">
        <button
          type="button"
          @click="quizDrawerOpen = false"
          class="rounded-full px-2.5 py-1 text-[11px] font-medium text-[#64748B] hover:bg-white"
        >
          Cancel
        </button>
        <button
          type="button"
          :disabled="quizSaving"
          @click="saveQuizCard"
          class="inline-flex items-center gap-1 rounded-full bg-[#7C3AED] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#6D28D9] disabled:opacity-60"
        >
          <Check v-if="quizSaved" class="h-3 w-3" />
          {{ quizSaved ? "Saved!" : quizSaving ? "Saving…" : "Save to Quiz Deck" }}
        </button>
      </div>
    </div>

    <!-- Main Sandbox Frame or Empty State -->
    <div class="relative min-h-0 flex-1 bg-white">
      <iframe
        v-if="activeLab"
        :key="`${activeLab.id}-${cacheBust}`"
        :src="`${activeLab.url}?v=${cacheBust}`"
        :title="activeLab.title"
        sandbox="allow-scripts allow-same-origin"
        class="h-full w-full border-0 bg-white"
      />

      <div
        v-else-if="!loading"
        class="flex h-full flex-col items-center justify-center p-6 text-center"
      >
        <div class="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F0FDFA] text-[#0D9488] ring-1 ring-[#99F6E4]">
          <FlaskConical class="h-5 w-5" />
        </div>
        <h3 class="text-sm font-semibold text-[#0F172A]">No interactive Lab widgets yet</h3>
        <p class="mt-1 max-w-xs text-xs leading-relaxed text-[#64748B]">
          Click <strong class="text-[#0F766E]">Build Intuition Kit</strong> for 2–3 core playgrounds, or highlight any equation or figure in the PDF and click <strong class="text-[#0F766E]">Explain Visually</strong>.
        </p>
        <button
          type="button"
          @click="handleBuildIntuitionKit"
          class="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#0D9488] px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0F766E]"
        >
          <Sparkles class="h-3.5 w-3.5" />
          Build Intuition Kit
        </button>
      </div>
    </div>
  </div>
</template>
