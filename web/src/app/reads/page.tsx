"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  FileText,
  Loader2,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import { useAntigravityBridge } from "@/lib/antigravityBridge";
import {
  SynapticPulseCard,
  type ReadingDaySlot,
} from "@/components/SynapticPulseCard";
import {
  fetchGraph,
  fetchPapers,
  fetchSynapticPulse,
  type GraphNode,
  type GraphResponse,
  type PaperSummary,
  type SynapticPulseResponse,
} from "@/lib/studioApi";

const TABS = [
  { id: "reading", label: "Reading" },
  { id: "to-read", label: "To-Read" },
  { id: "done", label: "Done" },
  { id: "all", label: "All" },
] as const;

type ReadsTab = (typeof TABS)[number]["id"];

function isValidTab(value: string | null): value is ReadsTab {
  return (
    value === "reading" ||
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

function ReadsContent() {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab");
  const projectParam = searchParams.get("project");

  const [today, setToday] = useState<Date | null>(null);
  const [papers, setPapers] = useState<PaperSummary[]>([]);
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [pulse, setPulse] = useState<SynapticPulseResponse | null>(null);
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
  const { sendToChat } = useAntigravityBridge();
  const [suggesting, setSuggesting] = useState(false);
  const [suggestFeedback, setSuggestFeedback] = useState<string | null>(null);
  const [tab, setTab] = useState<ReadsTab>(() => {
    if (isValidTab(tabParam)) return tabParam;
    if (projectParam && projectParam.trim()) return "all";
    return "to-read";
  });

  const lastReloadRef = useRef(0);

  useEffect(() => {
    setToday(new Date());
  }, []);

  useEffect(() => {
    if (isValidTab(tabParam)) {
      setTab(tabParam);
    } else if (projectParam && projectParam.trim()) {
      setTab("all");
    } else {
      setTab("to-read");
    }
    setSelectedProject(projectParam && projectParam.trim() ? projectParam.trim() : "All");
  }, [tabParam, projectParam]);

  const loadReads = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [papersRes, graphRes, pulseRes] = await Promise.allSettled([
      fetchPapers(),
      fetchGraph(),
      fetchSynapticPulse(),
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
    if (graphRes.status === "fulfilled") {
      setGraph(graphRes.value);
      if (graphRes.value.pulse && pulseRes.status !== "fulfilled") {
        setPulse(graphRes.value.pulse);
      }
    }
    if (pulseRes.status === "fulfilled") {
      setPulse(pulseRes.value);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadReads();
    const onChanged = () => {
      const ts = Date.now();
      if (ts - lastReloadRef.current < 80) return;
      lastReloadRef.current = ts;
      void loadReads();
    };
    window.addEventListener("home:workspace-changed", onChanged);
    window.addEventListener("socratic:workspace-changed", onChanged);
    return () => {
      window.removeEventListener("home:workspace-changed", onChanged);
      window.removeEventListener("socratic:workspace-changed", onChanged);
    };
  }, [loadReads]);

  const graphNodeById = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of graph?.nodes ?? []) {
      map.set(n.id, n);
    }
    return map;
  }, [graph]);

  // Calm summary counts
  const readingCount = useMemo(
    () => papers.filter((p) => p.status === "reading" || p.status === "socratic").length,
    [papers],
  );
  const toReadCount = useMemo(
    () => papers.filter((p) => p.status === "to-read").length,
    [papers],
  );
  const doneCount = useMemo(
    () => papers.filter((p) => p.status === "done").length,
    [papers],
  );

  const handleSuggestPaper = useCallback(async () => {
    if (suggesting) return;
    setSuggesting(true);
    setSuggestFeedback(null);
    try {
      const toReadSample = papers
        .filter((p) => p.status === "to-read")
        .slice(0, 12)
        .map((p) => `- ${p.title} (${p.slug})`)
        .join("\n");
      const msg =
        "Suggest my next paper to read from Socratic Studio (or ask me what topic/goal I want to focus on right now).";
      const ctx = [
        `Socratic Studio Reads library: ${readingCount} reading, ${toReadCount} to-read, ${doneCount} done.`,
        selectedProject !== "All" ? `Active project filter: ${selectedProject}` : "",
        toReadSample ? `Sample To-Read papers:\n${toReadSample}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      const delivery = await sendToChat(msg, { context: ctx });
      setSuggestFeedback(delivery === "sent" ? "Sent to chat" : "Copied — paste in chat");
      window.setTimeout(() => setSuggestFeedback(null), 2600);
    } finally {
      setSuggesting(false);
    }
  }, [doneCount, papers, readingCount, selectedProject, sendToChat, suggesting, toReadCount]);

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

    // Always surface actively 'reading' papers at the top of All
    if (tab === "all") {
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

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 overflow-x-hidden px-3.5 py-5 sm:px-6 sm:py-6">
      {/* Header Row + Living Synaptic Pulse */}
      <header className="space-y-4 border-b border-[#E2E8F0]/75 pb-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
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
                  {toReadCount} to-read
                  {" · "}
                  {doneCount} done
                </>
              )}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {suggestFeedback && (
              <span className="text-[11px] font-medium text-[#0D9488]">{suggestFeedback}</span>
            )}
            <button
              type="button"
              onClick={() => void handleSuggestPaper()}
              disabled={suggesting}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0D9488] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0F766E] disabled:opacity-60"
              title="Ask Antigravity to suggest your next paper or help you pick a topic"
            >
              {suggesting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>Suggest paper</span>
            </button>
          </div>
        </div>

        <SynapticPulseCard pulse={pulse} weekSlots={weekSlots} loading={loading} />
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
              graphNode={graphNodeById.get(`paper:${p.slug}`)}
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
  graphNode,
  showStatus,
  showReadDate,
}: {
  paper: PaperSummary;
  graphNode?: GraphNode;
  showStatus: boolean;
  showReadDate: boolean;
}) {
  const formattedReadDate = showReadDate ? formatShortIsoDate(paper.readDate) : "";
  const dueCount = graphNode?.due_cards_count ?? 0;
  const avgStrength = graphNode?.avg_strength ?? 0.3;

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
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {paper.projects.slice(0, 2).map((pr) => (
            <span
              key={pr}
              className="max-w-[135px] truncate rounded-md bg-[#F8FAFC] px-2 py-0.5 text-[10px] font-medium text-[#475569]"
            >
              {pr}
            </span>
          ))}
          {dueCount > 0 ? (
            <span className="rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-medium text-[#B45309]">
              {dueCount} due
            </span>
          ) : avgStrength >= 0.55 ? (
            <span className="rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2 py-0.5 text-[10px] font-medium text-[#0F766E]">
              Strong synapse
            </span>
          ) : paper.status === "done" && avgStrength <= 0.28 ? (
            <span className="rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-medium text-[#B45309]">
              Cooling
            </span>
          ) : null}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#1E3A5F] opacity-75 group-hover:opacity-100">
          Open
          <ArrowRight className="h-3 w-3" />
        </span>
      </div>
    </Link>
  );
}
