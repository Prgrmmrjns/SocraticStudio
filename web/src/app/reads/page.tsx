"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Loader2,
  Search,
  Send,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import { useAntigravityBridge } from "@/lib/antigravityBridge";
import {
  fetchGraph,
  fetchPapers,
  fetchTransferContext,
  type GraphNode,
  type GraphResponse,
  type PaperSummary,
  type TransferContextResponse,
} from "@/lib/studioApi";

const TABS = [
  { id: "reading", label: "Reading" },
  { id: "queue", label: "Queue" },
  { id: "to-read", label: "To-Read" },
  { id: "done", label: "Done" },
  { id: "all", label: "All" },
] as const;

type ReadsTab = (typeof TABS)[number]["id"];

function isValidTab(value: string | null): value is ReadsTab {
  return (
    value === "reading" ||
    value === "queue" ||
    value === "to-read" ||
    value === "done" ||
    value === "all"
  );
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function normalizeReadDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function formatShortIsoDate(iso: string | null | undefined): string {
  const norm = normalizeReadDate(iso);
  if (!norm) return "";
  const [y, m, d] = norm.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(dt);
}

interface ReadingDaySlot {
  iso: string;
  weekdayLetter: string;
  fullLabel: string;
  isToday: boolean;
  count: number;
  titles: string[];
}

function ReadsContent() {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const projectParam = searchParams.get("project");
  const { canSendDirect, sendToChat } = useAntigravityBridge();

  const [today, setToday] = useState<Date | null>(null);
  const [papers, setPapers] = useState<PaperSummary[]>([]);
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [transferContext, setTransferContext] = useState<TransferContextResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedProject, setSelectedProject] = useState<string>(() =>
    projectParam && projectParam.trim() ? projectParam.trim() : "All",
  );
  const [selectedYear, setSelectedYear] = useState<string>("All");
  const [selectedVenue, setSelectedVenue] = useState<string>("All");
  const [selectedConcepts, setSelectedConcepts] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [tab, setTab] = useState<ReadsTab>(() => {
    if (isValidTab(tabParam)) return tabParam;
    if (projectParam && projectParam.trim()) return "all";
    return "queue";
  });

  const [sparksOpen, setSparksOpen] = useState(true);
  const [sparkIndex, setSparkIndex] = useState(0);
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    key: string;
    mode: "sent" | "copied";
  } | null>(null);

  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReloadRef = useRef(0);

  useEffect(() => {
    setToday(new Date());
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (isValidTab(tabParam)) {
      setTab(tabParam);
    } else if (projectParam && projectParam.trim()) {
      setTab("all");
    } else {
      setTab("queue");
    }
    setSelectedProject(projectParam && projectParam.trim() ? projectParam.trim() : "All");
  }, [tabParam, projectParam]);

  const loadReads = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [papersRes, transferRes, graphRes] = await Promise.allSettled([
      fetchPapers(),
      fetchTransferContext("", 3),
      fetchGraph(),
    ]);

    if (papersRes.status === "fulfilled") {
      setPapers(papersRes.value);
    } else {
      const msg =
        papersRes.reason instanceof Error
          ? papersRes.reason.message
          : "Backend unreachable";
      setError(msg);
    }
    if (transferRes.status === "fulfilled") {
      setTransferContext(transferRes.value);
    }
    if (graphRes.status === "fulfilled") {
      setGraph(graphRes.value);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadReads();
    const onChanged = () => {
      const ts = Date.now();
      if (ts - lastReloadRef.current < 80) return;
      lastReloadRef.current = ts;
      setSparkIndex(0);
      void loadReads();
    };
    window.addEventListener("home:workspace-changed", onChanged);
    window.addEventListener("socratic:workspace-changed", onChanged);
    return () => {
      window.removeEventListener("home:workspace-changed", onChanged);
      window.removeEventListener("socratic:workspace-changed", onChanged);
    };
  }, [loadReads]);

  const triggerPrompt = useCallback(
    async (key: string, text: string) => {
      if (sendingKey) return;
      setSendingKey(key);
      try {
        const mode = await sendToChat(text);
        if (mode === "failed") return;
        setActionFeedback({ key, mode });
        if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
        feedbackTimerRef.current = setTimeout(() => {
          setActionFeedback((prev) => (prev?.key === key ? null : prev));
        }, 2500);
      } finally {
        setSendingKey((prev) => (prev === key ? null : prev));
      }
    },
    [sendToChat, sendingKey],
  );

  // Calm summary counts
  const readingCount = useMemo(
    () => papers.filter((p) => p.status === "reading" || p.status === "socratic").length,
    [papers],
  );
  const queueCount = useMemo(
    () => papers.filter((p) => p.status === "to-read" && p.suggested).length,
    [papers],
  );
  const doneCount = useMemo(
    () => papers.filter((p) => p.status === "done").length,
    [papers],
  );

  // Serene 7-Day Reading Strip (computed from papers' readDate: YYYY-MM-DD)
  const { weekSlots, readThisWeek } = useMemo(() => {
    if (!today) {
      return { weekSlots: [] as ReadingDaySlot[], readThisWeek: 0 };
    }
    const byDate = new Map<string, string[]>();
    for (const p of papers) {
      const iso = normalizeReadDate(p.readDate);
      if (!iso) continue;
      const list = byDate.get(iso);
      if (list) list.push(p.title);
      else byDate.set(iso, [p.title]);
    }

    const weekdayFmt = new Intl.DateTimeFormat("en-US", { weekday: "narrow" });
    const fullFmt = new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    });

    const slots: ReadingDaySlot[] = [];
    let total = 0;
    for (let offset = 6; offset >= 0; offset--) {
      const dt = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
      const iso = toLocalIsoDate(dt);
      const titles = byDate.get(iso) ?? [];
      total += titles.length;
      slots.push({
        iso,
        weekdayLetter: weekdayFmt.format(dt),
        fullLabel: fullFmt.format(dt),
        isToday: offset === 0,
        count: titles.length,
        titles,
      });
    }
    return { weekSlots: slots, readThisWeek: total };
  }, [papers, today]);

  const projectNames = useMemo(() => {
    const names = new Set<string>();
    papers.forEach((p) => p.projects.forEach((pr) => names.add(pr)));
    if (selectedProject !== "All") names.add(selectedProject);
    return ["All", ...Array.from(names).sort()];
  }, [papers, selectedProject]);

  const yearOptions = useMemo(() => {
    const years = new Set<string>();
    papers.forEach((p) => {
      if (p.year !== null && p.year !== undefined && String(p.year).trim()) {
        years.add(String(p.year).trim());
      }
    });
    return ["All", ...Array.from(years).sort((a, b) => b.localeCompare(a))];
  }, [papers]);

  const venueOptions = useMemo(() => {
    const venues = new Set<string>();
    papers.forEach((p) => {
      const v = (p.venue || "").trim();
      if (v) venues.add(v);
    });
    return ["All", ...Array.from(venues).sort((a, b) => a.localeCompare(b))];
  }, [papers]);

  const topConcepts = useMemo(() => {
    const counts = new Map<string, number>();
    papers.forEach((p) => {
      p.concepts.forEach((c) => {
        const clean = c.trim();
        if (clean) counts.set(clean, (counts.get(clean) ?? 0) + 1);
      });
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 24);
  }, [papers]);

  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    papers.forEach((p) => {
      (p.tags ?? []).forEach((t) => {
        const clean = t.trim();
        if (clean && clean.toLowerCase() !== "home") {
          counts.set(clean, (counts.get(clean) ?? 0) + 1);
        }
      });
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 24);
  }, [papers]);

  const toggleConceptFilter = (concept: string) => {
    setSelectedConcepts((prev) =>
      prev.includes(concept) ? prev.filter((c) => c !== concept) : [...prev, concept],
    );
  };

  const toggleTagFilter = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const activeFilterCount =
    (selectedProject !== "All" ? 1 : 0) +
    (selectedYear !== "All" ? 1 : 0) +
    (selectedVenue !== "All" ? 1 : 0) +
    selectedConcepts.length +
    selectedTags.length;

  const clearAllFilters = () => {
    setSelectedProject("All");
    setSelectedYear("All");
    setSelectedVenue("All");
    setSelectedConcepts([]);
    setSelectedTags([]);
    setSearch("");
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = papers.filter((p) => {
      if (selectedProject !== "All" && !p.projects.includes(selectedProject)) return false;
      if (selectedYear !== "All" && String(p.year ?? "").trim() !== selectedYear) return false;
      if (selectedVenue !== "All" && (p.venue || "").trim() !== selectedVenue) return false;
      if (
        selectedConcepts.length > 0 &&
        !selectedConcepts.every((c) => p.concepts.includes(c))
      ) {
        return false;
      }
      if (
        selectedTags.length > 0 &&
        !selectedTags.every((t) => (p.tags ?? []).includes(t))
      ) {
        return false;
      }
      if (tab === "reading" && p.status !== "reading" && p.status !== "socratic") return false;
      if (
        tab === "queue" &&
        !(p.status === "reading" || p.status === "socratic" || (p.status === "to-read" && p.suggested))
      ) {
        return false;
      }
      if (tab === "to-read" && p.status !== "to-read") return false;
      if (tab === "done" && p.status !== "done") return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.firstAuthor.toLowerCase().includes(q) ||
        p.venue.toLowerCase().includes(q) ||
        String(p.year ?? "").includes(q) ||
        p.concepts.some((c) => c.toLowerCase().includes(q)) ||
        (p.tags ?? []).some((t) => t.toLowerCase().includes(q)) ||
        p.why.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
      );
    });

    // Always surface actively 'reading' papers at the top of Queue / All
    if (tab === "queue" || tab === "all") {
      return [...list].sort((a, b) => {
        const rank = (s: string) =>
          s === "socratic" ? 0 : s === "reading" ? 1 : s === "to-read" ? 2 : 3;
        return rank(a.status) - rank(b.status);
      });
    }

    if (tab === "done") {
      return [...list].sort((a, b) => {
        const da = normalizeReadDate(a.readDate) ?? "";
        const db = normalizeReadDate(b.readDate) ?? "";
        return db.localeCompare(da);
      });
    }

    return list;
  }, [
    papers,
    search,
    selectedConcepts,
    selectedProject,
    selectedTags,
    selectedVenue,
    selectedYear,
    tab,
  ]);

  // Cross-Paper Transfer Quiz context
  const transferPapers = useMemo(
    () => (transferContext?.papers ?? []).slice(0, 3),
    [transferContext],
  );
  const transferConcepts = useMemo(() => {
    const shared = transferContext?.shared_concepts ?? [];
    if (shared.length > 0) return shared.slice(0, 4);
    const seen = new Set<string>();
    const derived: string[] = [];
    for (const tp of transferPapers) {
      for (const c of tp.concepts) {
        if (!seen.has(c)) {
          seen.add(c);
          derived.push(c);
        }
        if (derived.length >= 4) return derived;
      }
    }
    return derived;
  }, [transferContext, transferPapers]);

  const transferQuizPrompt = useMemo(() => {
    const titles = transferPapers.length
      ? transferPapers.map((tp) => `"${tp.title}"`).join(", ")
      : "my recent papers";
    const concepts =
      transferConcepts.length > 0
        ? transferConcepts.join(", ")
        : "shared mechanisms and tradeoffs";
    return `Run a 3-minute Cross-Paper Transfer Quiz connecting ${titles} via home_get_transfer_quiz_context. Focus on shared mechanisms (${concepts}), ask one sharp transfer question at a time, and map the contrast in Home.`;
  }, [transferPapers, transferConcepts]);

  // Top 8 Graph Bridge Sparks (concepts & papers interleaved)
  const bridgeSparks = useMemo<GraphNode[]>(() => {
    if (!graph?.nodes.length) return [];
    const candidates = graph.nodes.filter(
      (n) =>
        (n.kind === "concept" || n.kind === "paper") &&
        ((n.degree ?? 0) > 0 || (n.bridge_score ?? 0) > 0),
    );
    const pool =
      candidates.length > 0
        ? candidates
        : graph.nodes.filter((n) => n.kind === "concept" || n.kind === "paper");

    const conceptsByDegree = pool
      .filter((n) => n.kind === "concept")
      .sort(
        (a, b) =>
          (b.degree ?? 0) - (a.degree ?? 0) ||
          (b.bridge_score ?? 0) - (a.bridge_score ?? 0) ||
          a.label.localeCompare(b.label),
      );
    const papersByBridge = pool
      .filter((n) => n.kind === "paper")
      .sort(
        (a, b) =>
          (b.bridge_score ?? 0) - (a.bridge_score ?? 0) ||
          (b.degree ?? 0) - (a.degree ?? 0) ||
          a.label.localeCompare(b.label),
      );

    const picked: GraphNode[] = [];
    const pickedIds = new Set<string>();
    let ci = 0;
    let pi = 0;
    while (picked.length < 8 && (ci < conceptsByDegree.length || pi < papersByBridge.length)) {
      if (ci < conceptsByDegree.length && picked.length < 8) {
        const c = conceptsByDegree[ci++];
        if (!pickedIds.has(c.id)) {
          picked.push(c);
          pickedIds.add(c.id);
        }
      }
      if (pi < papersByBridge.length && picked.length < 8) {
        const p = papersByBridge[pi++];
        if (!pickedIds.has(p.id)) {
          picked.push(p);
          pickedIds.add(p.id);
        }
      }
    }
    return picked;
  }, [graph]);

  const activeSpark =
    bridgeSparks.length > 0 ? bridgeSparks[sparkIndex % bridgeSparks.length] : null;

  const sparkNeighbors = useMemo(() => {
    if (!activeSpark || !graph) return [];
    const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
    const names: string[] = [];
    const seen = new Set<string>();
    for (const edge of graph.edges) {
      let otherId: string | null = null;
      if (edge.source === activeSpark.id) otherId = edge.target;
      else if (edge.target === activeSpark.id) otherId = edge.source;
      if (!otherId || seen.has(otherId)) continue;
      seen.add(otherId);
      const other = nodeById.get(otherId);
      if (other) names.push(other.label);
      if (names.length >= 3) break;
    }
    return names;
  }, [activeSpark, graph]);

  const bridgeProbePrompt = useMemo(() => {
    if (!activeSpark) return "";
    const linkedHint = sparkNeighbors.length
      ? ` (linked with ${sparkNeighbors.slice(0, 3).join(", ")})`
      : "";
    if (activeSpark.kind === "concept") {
      return `Probe my understanding of "${activeSpark.label}" across its connected papers in Home${linkedHint}. Ask one sharp mechanism question at a time to surface hidden assumptions or tensions.`;
    }
    const slugPart = activeSpark.slug ? ` (${activeSpark.slug})` : "";
    return `Probe how "${activeSpark.label}"${slugPart} bridges its connected concepts and research hubs in Home${linkedHint}. Ask one sharp synthesis question at a time.`;
  }, [activeSpark, sparkNeighbors]);

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 overflow-x-hidden px-3.5 py-5 sm:px-6 sm:py-6">
      {/* Header Row with Serene 7-Day Reading Strip */}
      <header className="flex flex-col gap-3 border-b border-[#E2E8F0]/75 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-serif-editorial text-2xl font-semibold tracking-tight text-[#0F172A] sm:text-[28px]">
            Reads
          </h1>
          <p className="mt-0.5 text-xs tabular-nums text-[#64748B] sm:text-[13px]">
            {loading ? (
              "Loading reading library…"
            ) : (
              <>
                <span className="font-medium text-[#1D4ED8]">{readingCount} reading</span>
                {" · "}
                {queueCount} in queue
                {" · "}
                {doneCount} done
              </>
            )}
          </p>
        </div>

        {/* Serene 7-Day Reading Strip — zero streak flames or scores */}
        <div
          className="inline-flex w-fit max-w-full shrink-0 items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-3.5 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
          aria-label="Last 7 days reading activity"
        >
          <div className="flex items-center gap-2">
            {weekSlots.length > 0
              ? weekSlots.map((slot) => {
                  const hasRead = slot.count > 0;
                  const tooltip = hasRead
                    ? `${slot.fullLabel} · ${slot.count} ${slot.count === 1 ? "paper" : "papers"} read${
                        slot.titles.length > 0 ? `: ${slot.titles.slice(0, 2).join(", ")}` : ""
                      }`
                    : `${slot.fullLabel} · No reads logged`;
                  return (
                    <div
                      key={slot.iso}
                      title={tooltip}
                      className="flex flex-col items-center gap-1"
                    >
                      <span
                        className={`text-[9px] leading-none ${
                          slot.isToday ? "font-semibold text-[#0F172A]" : "text-[#94A3B8]"
                        }`}
                      >
                        {slot.weekdayLetter}
                      </span>
                      <span
                        className={`h-2 w-2 rounded-full transition-colors ${
                          hasRead
                            ? slot.isToday
                              ? "bg-[#0D9488] ring-2 ring-[#0D9488]/25"
                              : "bg-[#0D9488]"
                            : slot.isToday
                              ? "bg-[#E2E8F0] ring-1 ring-[#CBD5E1]"
                              : "bg-[#E2E8F0]"
                        }`}
                      />
                    </div>
                  );
                })
              : [0, 1, 2, 3, 4, 5, 6].map((i) => (
                  <div key={i} className="flex flex-col items-center gap-1">
                    <span className="h-2 w-2 rounded bg-[#F1F5F9]" />
                    <span className="h-2 w-2 rounded-full bg-[#E2E8F0]" />
                  </div>
                ))}
          </div>

          <span className="h-5 w-px bg-[#F1F5F9]" aria-hidden="true" />

          <span className="whitespace-nowrap text-[11px] font-medium tabular-nums text-[#475569]">
            {readThisWeek} read this week
          </span>
        </div>
      </header>

      {/* Compact Apple-style Filter Controls */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex w-fit max-w-full items-center overflow-x-auto rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/80 p-0.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium transition sm:px-3.5 sm:text-xs ${
                tab === t.id
                  ? "bg-white text-[#0F172A] shadow-sm"
                  : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <div className="relative min-w-[160px] flex-1 md:w-52 lg:w-60">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#94A3B8]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, tag, concept..."
              className="w-full rounded-full border border-[#E2E8F0] bg-white py-1.5 pl-8 pr-3 text-xs text-[#0F172A] outline-none transition focus:border-[#1E3A5F]"
            />
          </div>

          <select
            value={selectedProject}
            onChange={(e) => setSelectedProject(e.target.value)}
            aria-label="Filter by area"
            className="max-w-[155px] shrink-0 truncate rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#334155] outline-none transition focus:border-[#1E3A5F]"
          >
            {projectNames.map((pr) => (
              <option key={pr} value={pr}>
                {pr === "All" ? "All areas" : pr}
              </option>
            ))}
          </select>

          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(e.target.value)}
            aria-label="Filter by year"
            className="shrink-0 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#334155] outline-none transition focus:border-[#1E3A5F]"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y === "All" ? "All years" : y}
              </option>
            ))}
          </select>

          {venueOptions.length > 1 && (
            <select
              value={selectedVenue}
              onChange={(e) => setSelectedVenue(e.target.value)}
              aria-label="Filter by venue"
              className="max-w-[140px] shrink-0 truncate rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#334155] outline-none transition focus:border-[#1E3A5F]"
            >
              {venueOptions.map((v) => (
                <option key={v} value={v}>
                  {v === "All" ? "All venues" : v}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setFiltersOpen((v) => !v)}
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-medium transition ${
              filtersOpen || selectedConcepts.length > 0 || selectedTags.length > 0
                ? "border-[#0D9488] bg-[#F0FDFA] text-[#0F766E]"
                : "border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
            }`}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>Tags &amp; Concepts</span>
            {selectedConcepts.length + selectedTags.length > 0 && (
              <span className="rounded-full bg-[#0D9488] px-1.5 text-[10px] font-semibold text-white">
                {selectedConcepts.length + selectedTags.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Collapsible Concept & Tag Filter Pills */}
      {filtersOpen && (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
          {topConcepts.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Concepts
              </div>
              <div className="flex flex-wrap gap-1.5">
                {topConcepts.map(([concept, count]) => {
                  const active = selectedConcepts.includes(concept);
                  return (
                    <button
                      key={concept}
                      type="button"
                      onClick={() => toggleConceptFilter(concept)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                        active
                          ? "border-[#0D9488] bg-[#0D9488] text-white"
                          : "border-[#E2E8F0] bg-[#FAFAF8] text-[#334155] hover:border-[#0D9488]/60 hover:bg-[#F0FDFA]"
                      }`}
                    >
                      <span>{concept}</span>
                      <span className={`text-[10px] ${active ? "text-white/80" : "text-[#94A3B8]"}`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {topTags.length > 0 && (
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                <Tag className="h-3 w-3" />
                Tags
              </div>
              <div className="flex flex-wrap gap-1.5">
                {topTags.map(([tag, count]) => {
                  const active = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTagFilter(tag)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
                        active
                          ? "border-[#1E3A5F] bg-[#1E3A5F] text-white"
                          : "border-[#E2E8F0] bg-[#FAFAF8] text-[#475569] hover:border-[#1E3A5F]/50 hover:bg-[#EFF6FF]"
                      }`}
                    >
                      <span>#{tag}</span>
                      <span className={`text-[10px] ${active ? "text-white/80" : "text-[#94A3B8]"}`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Active Filter Chips Bar */}
      {activeFilterCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[#64748B]">
            {filtered.length} result{filtered.length === 1 ? "" : "s"}:
          </span>
          {selectedProject !== "All" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD5E1] bg-white px-2 py-0.5 text-[#1E3A5F]">
              Area: {selectedProject}
              <button type="button" onClick={() => setSelectedProject("All")}>
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {selectedYear !== "All" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD5E1] bg-white px-2 py-0.5 text-[#1E3A5F]">
              Year: {selectedYear}
              <button type="button" onClick={() => setSelectedYear("All")}>
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {selectedVenue !== "All" && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD5E1] bg-white px-2 py-0.5 text-[#1E3A5F]">
              Venue: {selectedVenue}
              <button type="button" onClick={() => setSelectedVenue("All")}>
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {selectedConcepts.map((c) => (
            <span
              key={c}
              className="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2 py-0.5 text-[#0F766E]"
            >
              {c}
              <button type="button" onClick={() => toggleConceptFilter(c)}>
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          {selectedTags.map((t) => (
            <span
              key={t}
              className="inline-flex items-center gap-1 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-[#1E3A5F]"
            >
              #{t}
              <button type="button" onClick={() => toggleTagFilter(t)}>
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={clearAllFilters}
            className="ml-1 font-medium text-[#64748B] underline hover:text-[#0F172A]"
          >
            Clear all
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          {error} — Start the Socratic Studio backend on port 8769.
        </div>
      )}

      {/* Paper Library Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div
              key={i}
              className="h-36 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center text-xs text-[#64748B]">
          No papers match this filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((p) => (
            <PaperCard
              key={p.slug}
              paper={p}
              showStatus={tab === "all" || p.status === "reading" || p.status === "socratic"}
              showReadDate={tab === "done"}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function ReadsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="h-36 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white"
              />
            ))}
          </div>
        </div>
      }
    >
      <ReadsContent />
    </Suspense>
  );
}

function PaperCard({
  paper,
  showStatus,
  showReadDate,
}: {
  paper: PaperSummary;
  showStatus: boolean;
  showReadDate: boolean;
}) {
  const formattedReadDate = showReadDate ? formatShortIsoDate(paper.readDate) : "";

  return (
    <Link
      href={`/paper/${encodeURIComponent(paper.slug)}`}
      className="group flex min-w-0 flex-col justify-between rounded-2xl border border-[#E2E8F0]/90 bg-white p-4 transition hover:-translate-y-0.5 hover:border-[#CBD5E1] hover:shadow-md"
    >
      <div className="flex min-w-0 items-start gap-3.5">
        {paper.cover_url ? (
          <img
            src={paper.cover_url}
            alt={paper.title}
            className="h-14 w-16 shrink-0 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] object-cover"
          />
        ) : (
          <div className="flex h-14 w-16 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] text-[#94A3B8]">
            <FileText className="h-5 w-5" />
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
            <span className="truncate">
              {paper.firstAuthor}
              {paper.venue ? ` · ${paper.venue}` : ""}
              {paper.year ? ` ${paper.year}` : ""}
            </span>
            {showStatus ? (
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  paper.status === "reading"
                    ? "bg-blue-50 text-[#1D4ED8]"
                    : "bg-slate-100 text-[#475569]"
                }`}
              >
                {paper.status}
              </span>
            ) : formattedReadDate ? (
              <span className="shrink-0 rounded-full bg-[#F0FDFA] px-2 py-0.5 text-[10px] font-medium text-[#0F766E]">
                {formattedReadDate}
              </span>
            ) : null}
          </div>

          <h3 className="mt-1 line-clamp-2 text-sm font-semibold leading-snug text-[#0F172A] group-hover:text-[#1E3A5F]">
            {paper.title}
          </h3>
        </div>
      </div>

      <p className="mt-2.5 line-clamp-1 text-xs text-[#64748B]">
        {paper.why || paper.description}
      </p>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#F1F5F9] pt-2">
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {paper.projects.slice(0, 2).map((pr) => (
            <span
              key={pr}
              className="max-w-[150px] truncate rounded-md bg-[#F8FAFC] px-2 py-0.5 text-[10px] font-medium text-[#475569]"
            >
              {pr}
            </span>
          ))}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#1E3A5F] opacity-75 group-hover:opacity-100">
          Open
          <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </Link>
  );
}
