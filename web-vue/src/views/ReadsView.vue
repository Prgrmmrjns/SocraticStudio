<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { ArrowRight, FileText, FlaskConical, Loader2, Search, Sparkles, Trash2 } from "lucide-vue-next";
import {
  deletePaper,
  fetchPapers,
  fetchSynapticPulse,
  type PaperSummary,
  type SynapticPulseResponse,
} from "@/lib/studioApi";
import { useAntigravityBridge } from "@/lib/antigravityBridge";

const TABS = [
  { id: "reading", label: "Reading" },
  { id: "to-read", label: "To-Read" },
  { id: "done", label: "Done" },
  { id: "all", label: "All" },
] as const;

type ReadsTab = (typeof TABS)[number]["id"];
type SortMode = "default" | "year-desc" | "year-asc" | "title-asc" | "title-desc";

const papers = ref<PaperSummary[]>([]);
const pulse = ref<SynapticPulseResponse | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);
const tab = ref<ReadsTab>("to-read");
const search = ref("");
const selectedProject = ref("All");
const sortBy = ref<SortMode>(
  (localStorage.getItem("socratic:reads-sort") as SortMode) || "default",
);

watch(sortBy, (val) => {
  localStorage.setItem("socratic:reads-sort", val);
});

const { sendToChat } = useAntigravityBridge();
const suggesting = ref(false);
const suggestFeedback = ref<string | null>(null);
const confirmDeleteSlug = ref<string | null>(null);
const deletingSlug = ref<string | null>(null);
let confirmDeleteTimer: ReturnType<typeof setTimeout> | null = null;

async function handleDeletePaper(e: Event, slug: string) {
  e.preventDefault();
  e.stopPropagation();
  if (deletingSlug.value) return;
  if (confirmDeleteSlug.value !== slug) {
    confirmDeleteSlug.value = slug;
    if (confirmDeleteTimer) clearTimeout(confirmDeleteTimer);
    confirmDeleteTimer = setTimeout(() => {
      if (confirmDeleteSlug.value === slug) confirmDeleteSlug.value = null;
    }, 3500);
    return;
  }
  confirmDeleteSlug.value = null;
  deletingSlug.value = slug;
  try {
    const res = await deletePaper(slug);
    papers.value = papers.value.filter((p) => p.slug !== slug);
    suggestFeedback.value = `Deleted (${res.deleted_files.length} files)`;
    setTimeout(() => (suggestFeedback.value = null), 2600);
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to delete paper";
  } finally {
    deletingSlug.value = null;
  }
}

async function loadData() {
  loading.value = true;
  error.value = null;
  try {
    const [pList, pPulse] = await Promise.all([
      fetchPapers(),
      fetchSynapticPulse().catch(() => null),
    ]);
    papers.value = pList;
    pulse.value = pPulse;
  } catch (e) {
    error.value = e instanceof Error ? e.message : "Failed to load papers";
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void loadData();
});

const readingCount = computed(
  () => papers.value.filter((p) => p.status === "reading" || p.status === "socratic").length,
);
const toReadCount = computed(() => papers.value.filter((p) => p.status === "to-read").length);
const doneCount = computed(() => papers.value.filter((p) => p.status === "done").length);

const projectOptions = computed(() => {
  const set = new Set<string>();
  for (const p of papers.value) {
    for (const pr of p.projects || []) set.add(pr);
  }
  return ["All", ...Array.from(set).sort()];
});

const filteredPapers = computed(() => {
  const q = search.value.trim().toLowerCase();
  const list = papers.value.filter((p) => {
    if (tab.value === "reading" && p.status !== "reading" && p.status !== "socratic") return false;
    if (tab.value === "to-read" && p.status !== "to-read") return false;
    if (tab.value === "done" && p.status !== "done") return false;
    if (selectedProject.value !== "All" && !(p.projects || []).includes(selectedProject.value)) {
      return false;
    }
    if (!q) return true;
    return (
      p.title.toLowerCase().includes(q) ||
      p.slug.toLowerCase().includes(q) ||
      (p.firstAuthor || "").toLowerCase().includes(q) ||
      (p.concepts || []).some((c) => c.toLowerCase().includes(q)) ||
      (p.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const yearNum = (p: PaperSummary) => {
    const n = Number(p.year);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  if (sortBy.value === "title-asc") {
    return [...list].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  }
  if (sortBy.value === "title-desc") {
    return [...list].sort((a, b) => b.title.localeCompare(a.title, undefined, { sensitivity: "base" }));
  }
  if (sortBy.value === "year-desc") {
    return [...list].sort((a, b) => yearNum(b) - yearNum(a) || a.title.localeCompare(b.title));
  }
  if (sortBy.value === "year-asc") {
    return [...list].sort((a, b) => (yearNum(a) || 9999) - (yearNum(b) || 9999) || a.title.localeCompare(b.title));
  }

  if (tab.value === "done") {
    return [...list].sort((a, b) => (b.readDate || "").localeCompare(a.readDate || ""));
  }
  if (tab.value === "all") {
    const rank = (s: string) => (s === "socratic" ? 0 : s === "reading" ? 1 : s === "to-read" ? 2 : 3);
    return [...list].sort((a, b) => rank(a.status) - rank(b.status));
  }
  return list;
});

async function handleSuggestPaper() {
  if (suggesting.value) return;
  suggesting.value = true;
  suggestFeedback.value = null;
  try {
    const sample = papers.value
      .filter((p) => p.status === "to-read")
      .slice(0, 12)
      .map((p) => `- ${p.title} (${p.slug})`)
      .join("\n");
    const msg =
      "Suggest my next paper to read from Socratic Studio (or ask me what topic/goal I want to focus on right now).";
    const ctx = [
      `Socratic Studio Reads: ${readingCount.value} reading, ${toReadCount.value} to-read, ${doneCount.value} done.`,
      selectedProject.value !== "All" ? `Active project filter: ${selectedProject.value}` : "",
      sample ? `Sample To-Read papers:\n${sample}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const delivery = await sendToChat(msg, { context: ctx });
    suggestFeedback.value = delivery === "sent" ? "Sent to chat" : "Copied — paste in chat";
    setTimeout(() => {
      suggestFeedback.value = null;
    }, 2600);
  } finally {
    suggesting.value = false;
  }
}

function statusPill(status: string) {
  if (status === "socratic") return { label: "Socratic", cls: "bg-[#EDE9FE] text-[#6D28D9]" };
  if (status === "reading") return { label: "Reading", cls: "bg-[#DBEAFE] text-[#1D4ED8]" };
  if (status === "done") return { label: "Done", cls: "bg-[#D1FAE5] text-[#047857]" };
  return { label: "To-Read", cls: "bg-[#F1F5F9] text-[#475569]" };
}
</script>

<template>
  <div class="mx-auto max-w-[1400px] space-y-5 px-4 py-5 sm:px-6">
    <!-- Header + Suggest Paper -->
    <div class="flex flex-col gap-3 border-b border-[#E2E8F0]/80 pb-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 class="font-serif-editorial text-2xl font-semibold tracking-tight text-[#0F172A] sm:text-[28px]">
          Reads
        </h1>
        <p class="mt-0.5 text-xs tabular-nums text-[#64748B]">
          <template v-if="loading">Loading reading library…</template>
          <template v-else>
            <span class="font-medium text-[#1D4ED8]">{{ readingCount }} reading</span>
            · {{ toReadCount }} to-read · {{ doneCount }} done
          </template>
        </p>
      </div>

      <div class="flex items-center gap-2">
        <span v-if="suggestFeedback" class="text-xs font-medium text-[#0D9488]">
          {{ suggestFeedback }}
        </span>
        <button
          type="button"
          :disabled="suggesting"
          @click="handleSuggestPaper"
          class="inline-flex items-center gap-1.5 rounded-full bg-[#0D9488] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0F766E] disabled:opacity-60"
        >
          <Loader2 v-if="suggesting" class="h-3.5 w-3.5 animate-spin" />
          <Sparkles v-else class="h-3.5 w-3.5" />
          <span>Suggest paper</span>
        </button>
      </div>
    </div>

    <!-- Compact Synaptic Pulse Strip -->
    <section
      v-if="pulse"
      :class="[
        'flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-2.5 text-xs',
        pulse.tone === 'teal'
          ? 'border-[#99F6E4] bg-[#F0FDFA]/70'
          : pulse.tone === 'amber'
            ? 'border-[#FDE68A] bg-[#FFFBEB]/80'
            : 'border-[#E2E8F0] bg-white',
      ]"
    >
      <div class="flex items-center gap-2 min-w-0">
        <span
          :class="[
            'h-2 w-2 shrink-0 rounded-full',
            pulse.tone === 'teal' ? 'bg-[#0D9488]' : pulse.tone === 'amber' ? 'bg-[#D97706]' : 'bg-[#64748B]',
          ]"
        />
        <span class="font-semibold text-[#0F172A]">{{ pulse.headline }}</span>
      </div>
      <div class="flex items-center gap-2 text-[11px] text-[#475569]">
        <span>{{ pulse.reads_this_week }} reads · 7d</span>
        <span v-if="pulse.strong_synapses_count > 0">· {{ pulse.strong_synapses_count }} strong</span>
        <span v-if="pulse.due_cards > 0" class="rounded-full bg-[#FEF3C7] px-2 py-0.5 font-semibold text-[#B45309]">
          {{ pulse.due_cards }} due
        </span>
      </div>
    </section>

    <!-- Tabs + Search + Project Filter -->
    <div class="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
      <div class="flex w-fit items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          @click="tab = t.id"
          :class="[
            'rounded-full px-3.5 py-1 text-xs font-medium transition',
            tab === t.id ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B] hover:text-[#0F172A]',
          ]"
        >
          {{ t.label }}
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <div class="relative flex-1 sm:w-64 sm:flex-none">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
          <input
            v-model="search"
            type="text"
            placeholder="Filter title, author, concept…"
            class="w-full rounded-full border border-[#E2E8F0] bg-white py-1.5 pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0D9488] focus:outline-none"
          />
        </div>
        <select
          v-if="projectOptions.length > 1"
          v-model="selectedProject"
          class="rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs text-[#334155] focus:border-[#0D9488] focus:outline-none"
        >
          <option v-for="pr in projectOptions" :key="pr" :value="pr">
            {{ pr === "All" ? "All projects" : pr }}
          </option>
        </select>
        <select
          v-model="sortBy"
          aria-label="Sort papers"
          class="rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs text-[#334155] focus:border-[#0D9488] focus:outline-none"
        >
          <option value="default">Sort: Default</option>
          <option value="year-desc">Year: Newest first</option>
          <option value="year-asc">Year: Oldest first</option>
          <option value="title-asc">Title: A → Z</option>
          <option value="title-desc">Title: Z → A</option>
        </select>
      </div>
    </div>

    <div v-if="error" class="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
      {{ error }}
    </div>

    <!-- Paper Grid -->
    <div v-else-if="!loading" class="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      <RouterLink
        v-for="p in filteredPapers"
        :key="p.slug"
        :to="`/paper/${encodeURIComponent(p.slug)}`"
        class="group flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-4 transition hover:border-[#0D9488]/60 hover:shadow-sm"
      >
        <div>
          <div class="mb-2 flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <span :class="['rounded-full px-2 py-0.5 text-[10px] font-semibold', statusPill(p.status).cls]">
                {{ statusPill(p.status).label }}
              </span>
              <RouterLink
                v-if="(p.lab_count || 0) > 0"
                :to="`/paper/${encodeURIComponent(p.slug)}?open=lab`"
                @click.stop
                class="inline-flex items-center gap-1 rounded-full bg-[#F5F3FF] px-2 py-0.5 text-[10px] font-semibold text-[#6D28D9] ring-1 ring-[#DDD6FE] transition hover:bg-[#EDE9FE]"
                title="Open Interactive Lab widgets for this paper"
              >
                <FlaskConical class="h-2.5 w-2.5" />
                Lab · {{ p.lab_count }}
              </RouterLink>
            </div>
            <div class="flex items-center gap-1.5">
              <span class="text-[11px] text-[#64748B]">
                {{ [p.venue, p.year].filter(Boolean).join(" · ") }}
              </span>
              <button
                type="button"
                @click="handleDeletePaper($event, p.slug)"
                :disabled="deletingSlug === p.slug"
                :title="confirmDeleteSlug === p.slug ? 'Click again to permanently delete note + PDF from disk' : 'Delete paper & notes from laptop'"
                :class="[
                  'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold transition',
                  confirmDeleteSlug === p.slug
                    ? 'bg-red-600 text-white opacity-100'
                    : 'text-[#94A3B8] opacity-0 hover:bg-red-50 hover:text-red-600 group-hover:opacity-100',
                ]"
              >
                <Loader2 v-if="deletingSlug === p.slug" class="h-3 w-3 animate-spin" />
                <Trash2 v-else class="h-3 w-3" />
                <span v-if="confirmDeleteSlug === p.slug">Delete?</span>
              </button>
            </div>
          </div>
          <h2 class="font-serif-editorial text-[15px] font-semibold leading-snug text-[#0F172A] group-hover:text-[#0F766E]">
            {{ p.title }}
          </h2>
          <p v-if="p.firstAuthor" class="mt-1 text-xs text-[#64748B]">
            {{ p.firstAuthor }}
          </p>
          <p v-if="p.description" class="mt-2 line-clamp-2 text-xs leading-relaxed text-[#475569]">
            {{ p.description }}
          </p>
        </div>

        <div class="mt-3 flex items-center justify-between gap-2 border-t border-[#F1F5F9] pt-2.5">
          <div class="flex flex-wrap items-center gap-1 min-w-0">
            <span
              v-for="c in (p.concepts || []).slice(0, 3)"
              :key="c"
              class="truncate max-w-[120px] rounded-full bg-[#F8FAFC] px-2 py-0.5 text-[10px] text-[#475569] ring-1 ring-[#E2E8F0]"
            >
              {{ c }}
            </span>
          </div>
          <span class="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#0D9488]">
            <FileText v-if="p.has_pdf" class="h-3 w-3" />
            <ArrowRight class="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </span>
        </div>
      </RouterLink>
    </div>

    <div
      v-if="!loading && filteredPapers.length === 0"
      class="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center text-xs text-[#64748B]"
    >
      No papers match this filter yet.
    </div>
  </div>
</template>
