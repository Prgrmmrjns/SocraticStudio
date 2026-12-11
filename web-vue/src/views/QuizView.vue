<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { Check, GraduationCap, Loader2, Plus, Sparkles, Trash2 } from "lucide-vue-next";
import {
  acceptFlashcard,
  createFlashcard,
  deleteFlashcard,
  fetchFlashcards,
  fetchQuizHistory,
  reviewFlashcard,
  type FlashcardsResponse,
  type QuizHistoryResponse,
} from "@/lib/studioApi";
import { useAntigravityBridge } from "@/lib/antigravityBridge";
import MarkdownRender from "@/components/MarkdownRender.vue";

const activeTab = ref<"fsrs" | "chat">("fsrs");
const cardsData = ref<FlashcardsResponse | null>(null);
const quizHistory = ref<QuizHistoryResponse | null>(null);
const loading = ref(true);
const flipped = ref(false);
const reviewing = ref(false);
const toast = ref<string | null>(null);

// Quick new card form
const showAddCard = ref(false);
const newFront = ref("");
const newBack = ref("");
const newSlug = ref("");

const { sendToChat } = useAntigravityBridge();

function showToast(msg: string) {
  toast.value = msg;
  setTimeout(() => {
    if (toast.value === msg) toast.value = null;
  }, 2600);
}

async function loadAll() {
  loading.value = true;
  try {
    const [cRes, qRes] = await Promise.all([
      fetchFlashcards(),
      fetchQuizHistory(),
    ]);
    cardsData.value = cRes;
    quizHistory.value = qRes;
  } finally {
    loading.value = false;
  }
}

const currentCard = computed(() => cardsData.value?.due_cards[0] ?? null);

async function rateCard(rating: 1 | 2 | 3 | 4) {
  if (!currentCard.value || reviewing.value) return;
  reviewing.value = true;
  try {
    const res = await reviewFlashcard(currentCard.value.id, rating);
    flipped.value = false;
    showToast(`Next review: ${res.interval_label}${res.edges_updated ? ` · +${res.edges_updated} synapses` : ""}`);
    await loadAll();
  } finally {
    reviewing.value = false;
  }
}

async function handleAcceptDraft(id: string) {
  await acceptFlashcard(id);
  showToast("Card added to active FSRS deck");
  await loadAll();
}

async function handleDeleteCard(id: string) {
  await deleteFlashcard(id);
  showToast("Card deleted");
  await loadAll();
}

async function handleCreateCard() {
  if (!newFront.value.trim() || !newBack.value.trim()) return;
  await createFlashcard({
    front: newFront.value.trim(),
    back: newBack.value.trim(),
    source_slug: newSlug.value.trim() || undefined,
    status: "active",
  });
  newFront.value = "";
  newBack.value = "";
  newSlug.value = "";
  showAddCard.value = false;
  showToast("Created FSRS flashcard");
  await loadAll();
}

async function startChatQuiz() {
  const msg = "Quiz me on my recently read papers in Socratic Studio (1 sharp question at a time, then record my grade with studio_record_quiz_result when done).";
  const res = await sendToChat(msg);
  showToast(res === "sent" ? "Quiz started in chat" : "Copied — paste in chat");
}

function onKeyDown(e: KeyboardEvent) {
  if (activeTab.value !== "fsrs" || !currentCard.value) return;
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  if (e.code === "Space") {
    e.preventDefault();
    flipped.value = !flipped.value;
  } else if (flipped.value && ["1", "2", "3", "4"].includes(e.key)) {
    e.preventDefault();
    void rateCard(Number(e.key) as 1 | 2 | 3 | 4);
  }
}

onMounted(() => {
  void loadAll();
  window.addEventListener("keydown", onKeyDown);
});
onUnmounted(() => {
  window.removeEventListener("keydown", onKeyDown);
});
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-5 px-4 py-6">
    <!-- Header -->
    <div class="flex flex-wrap items-end justify-between gap-3 border-b border-[#E2E8F0] pb-4">
      <div>
        <h1 class="font-serif-editorial text-2xl font-semibold text-[#0F172A]">Quiz &amp; FSRS Deck</h1>
        <p class="mt-0.5 text-xs text-[#64748B]">
          {{ cardsData?.stats.due_count ?? 0 }} due · {{ cardsData?.stats.proposed_count ?? 0 }} drafts ·
          {{ cardsData?.stats.total_active ?? 0 }} active cards
        </p>
      </div>

      <div class="flex items-center gap-2">
        <span v-if="toast" class="rounded-full bg-[#F0FDFA] px-2.5 py-0.5 text-xs font-medium text-[#0F766E] ring-1 ring-[#99F6E4]">
          {{ toast }}
        </span>
        <button
          type="button"
          @click="showAddCard = !showAddCard"
          class="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-slate-50"
        >
          <Plus class="h-3.5 w-3.5 text-[#0D9488]" />
          New card
        </button>
        <button
          type="button"
          @click="startChatQuiz"
          class="inline-flex items-center gap-1.5 rounded-full bg-[#0D9488] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0F766E]"
        >
          <Sparkles class="h-3.5 w-3.5" />
          Start Chat Quiz
        </button>
      </div>
    </div>

    <!-- Tabs -->
    <div class="flex w-fit items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5">
      <button
        type="button"
        @click="activeTab = 'fsrs'"
        :class="['rounded-full px-3.5 py-1 text-xs font-medium transition', activeTab === 'fsrs' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B]']"
      >
        FSRS Review Deck
      </button>
      <button
        type="button"
        @click="activeTab = 'chat'"
        :class="['rounded-full px-3.5 py-1 text-xs font-medium transition', activeTab === 'chat' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B]']"
      >
        Chat Quiz &amp; Grades
      </button>
    </div>

    <!-- Quick Create Card -->
    <div v-if="showAddCard" class="space-y-2.5 rounded-2xl border border-[#E2E8F0] bg-white p-4">
      <input
        v-model="newFront"
        type="text"
        placeholder="Front (question, supports $LaTeX$)…"
        class="w-full rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-2 text-xs focus:border-[#0D9488] focus:bg-white focus:outline-none"
      />
      <textarea
        v-model="newBack"
        rows="2"
        placeholder="Back (concise answer)…"
        class="w-full rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-2 text-xs focus:border-[#0D9488] focus:bg-white focus:outline-none"
      />
      <div class="flex items-center justify-between gap-2">
        <input
          v-model="newSlug"
          type="text"
          placeholder="Paper slug (optional, e.g. robertson-2025-do-pfn)"
          class="w-72 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1.5 text-xs focus:border-[#0D9488] focus:bg-white focus:outline-none"
        />
        <button
          type="button"
          @click="handleCreateCard"
          class="rounded-full bg-[#0D9488] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0F766E]"
        >
          Save Card
        </button>
      </div>
    </div>

    <div v-if="loading" class="flex items-center gap-2 py-8 text-xs text-[#64748B]">
      <Loader2 class="h-4 w-4 animate-spin text-[#0D9488]" /> Loading deck…
    </div>

    <!-- FSRS Tab -->
    <template v-else-if="activeTab === 'fsrs'">
      <!-- Active Due Card -->
      <div v-if="currentCard" class="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm">
        <div class="mb-3 flex items-center justify-between text-[11px] text-[#64748B]">
          <span class="rounded-full bg-[#FEF3C7] px-2.5 py-0.5 font-semibold text-[#B45309]">
            Due now · {{ currentCard.source_slug || "General" }}
          </span>
          <span>Space to flip · 1–4 to rate</span>
        </div>

        <div class="min-h-[84px] py-2 text-base">
          <MarkdownRender :content="currentCard.front" />
        </div>

        <div v-if="flipped" class="mt-4 border-t border-[#F1F5F9] pt-4">
          <MarkdownRender :content="currentCard.back" />
          <div class="mt-5 grid grid-cols-4 gap-2">
            <button
              v-for="opt in ([
                { r: 1 as const, label: 'Again', cls: 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100' },
                { r: 2 as const, label: 'Hard', cls: 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100' },
                { r: 3 as const, label: 'Good', cls: 'border-teal-200 bg-teal-50 text-teal-700 hover:bg-teal-100' },
                { r: 4 as const, label: 'Easy', cls: 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100' },
              ])"
              :key="opt.r"
              type="button"
              :disabled="reviewing"
              @click="rateCard(opt.r)"
              :class="['flex flex-col items-center rounded-xl border py-2 text-xs font-semibold transition', opt.cls]"
            >
              <span>{{ opt.r }}. {{ opt.label }}</span>
              <span class="mt-0.5 text-[10px] font-normal opacity-80">
                {{ currentCard.interval_previews[String(opt.r)] || "" }}
              </span>
            </button>
          </div>
        </div>

        <div v-else class="mt-4 flex justify-center">
          <button
            type="button"
            @click="flipped = true"
            class="rounded-full bg-[#0F172A] px-6 py-2 text-xs font-semibold text-white hover:bg-[#1E293B]"
          >
            Show Answer (Space)
          </button>
        </div>
      </div>

      <div v-else class="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center">
        <GraduationCap class="mx-auto h-7 w-7 text-[#0D9488]" />
        <p class="mt-2 text-sm font-semibold text-[#0F172A]">All caught up!</p>
        <p class="mt-1 text-xs text-[#64748B]">
          No FSRS cards are due right now. Quote a <b>Question</b> from any PDF or add a card above to grow your deck.
        </p>
      </div>

      <!-- Draft Proposals -->
      <section v-if="cardsData && cardsData.proposed_cards.length > 0" class="space-y-2.5">
        <h2 class="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
          Draft Cards Awaiting Approval ({{ cardsData.proposed_cards.length }})
        </h2>
        <div
          v-for="c in cardsData.proposed_cards"
          :key="c.id"
          class="flex items-start justify-between gap-3 rounded-xl border border-[#DDD6FE] bg-[#F5F3FF]/60 p-3.5"
        >
          <div class="min-w-0 flex-1 space-y-1">
            <MarkdownRender :content="c.front" />
            <div class="text-xs text-[#64748B]">
              <MarkdownRender :content="c.back" />
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-1">
            <button
              type="button"
              @click="handleAcceptDraft(c.id)"
              class="inline-flex items-center gap-1 rounded-full bg-[#0D9488] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#0F766E]"
            >
              <Check class="h-3 w-3" /> Accept
            </button>
            <button
              type="button"
              @click="handleDeleteCard(c.id)"
              class="rounded-full p-1.5 text-[#94A3B8] hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>
    </template>

    <!-- Chat Quiz History Tab -->
    <template v-else>
      <div v-if="quizHistory && quizHistory.quizzes.length > 0" class="space-y-2.5">
        <div
          v-for="q in quizHistory.quizzes"
          :key="q.id"
          class="rounded-2xl border border-[#E2E8F0] bg-white p-4"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="font-serif-editorial text-sm font-semibold text-[#0F172A]">{{ q.topic }}</h3>
            <span class="rounded-full bg-[#F0FDFA] px-2.5 py-0.5 text-xs font-bold text-[#0F766E] ring-1 ring-[#99F6E4]">
              {{ q.grade }}
            </span>
          </div>
          <p v-if="q.summary" class="mt-1.5 text-xs leading-relaxed text-[#475569]">{{ q.summary }}</p>
        </div>
      </div>
      <div v-else class="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center text-xs text-[#64748B]">
        No recorded chat quizzes yet — click <b>Start Chat Quiz</b> above to test yourself!
      </div>
    </template>
  </div>
</template>
