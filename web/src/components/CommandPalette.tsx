"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowRightLeft,
  BookOpen,
  CalendarClock,
  Check,
  CornerDownLeft,
  FileSearch,
  FileText,
  FolderKanban,
  Lightbulb,
  Loader2,
  MessageSquare,
  Network,
  PenLine,
  Search,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { useAntigravityBridge } from "@/lib/antigravityBridge";
import {
  DEFAULT_ENABLED_MODULES,
  dispatchWorkspaceChanged,
  fetchGraph,
  fetchPapers,
  fetchSettings,
  fetchTransferContext,
  resolveEnabledModules,
  searchWorkspace,
  useDemoWorkspace,
  type EnabledModules,
  type GraphNode,
  type GraphResponse,
  type PaperSummary,
  type SearchHit,
} from "@/lib/studioApi";

export interface CommandPaletteProps {
  open?: boolean;
  onClose?: () => void;
  onToggle?: () => void;
}

interface PaletteItem {
  id: string;
  section: "papers" | "projects" | "concepts" | "fts" | "actions";
  title: string;
  subtitle?: string;
  badge?: string;
  badgeTone?: "navy" | "teal" | "coral" | "amber" | "blue" | "slate";
  dotColor?: string;
  icon:
    | "paper"
    | "project"
    | "concept"
    | "pdf"
    | "note"
    | "quiz"
    | "plan"
    | "review"
    | "today"
    | "reads"
    | "journal"
    | "body"
    | "graph"
    | "workspace";
  graphFocusId?: string;
  actionId?: string;
  execute: () => void | Promise<void>;
}

interface PaletteSection {
  key: PaletteItem["section"];
  label: string;
  meta?: string;
  items: PaletteItem[];
}

const CACHE_TTL_MS = 30_000;

const PLAN_DAY_PROMPT =
  "Plan my day using my Google Calendar, Google Tasks, Garmin sleep/body battery, and active project milestones — propose 1 Big Thing, 2–3 small tasks, and concrete time blocks around fixed events.";

const SUNDAY_REVIEW_PROMPT =
  "Let's run my dialogue-based Sunday weekly review — check my wins/energy, Garmin sleep/HRV trends, pick the week's main goal, and suggest a small concrete give-back gesture.";

function isDemoVaultPath(vaultPath: string | undefined | null): boolean {
  if (!vaultPath) return false;
  const normalized = vaultPath.replace(/\\/g, "/").replace(/\/+$/, "");
  return normalized.endsWith("/demo_workspace") || normalized === "demo_workspace";
}

function scoreMatch(
  tokens: string[],
  fullQuery: string,
  primary: string,
  secondary: string[],
): number {
  if (tokens.length === 0) return 1;
  const pLower = primary.toLowerCase();
  const sJoined = secondary.filter(Boolean).join(" ").toLowerCase();
  const combined = `${pLower} ${sJoined}`;

  for (const tok of tokens) {
    if (!combined.includes(tok)) return 0;
  }

  let score = 10;
  if (pLower === fullQuery) score += 120;
  else if (pLower.startsWith(fullQuery)) score += 70;
  else if (pLower.includes(fullQuery)) score += 40;

  for (const tok of tokens) {
    if (pLower.includes(tok)) score += 18;
    else if (sJoined.includes(tok)) score += 6;
  }
  return score;
}

function paperStatusRank(paper: PaperSummary): number {
  if (paper.status === "reading") return 0;
  if (paper.status === "to-read" && paper.suggested) return 1;
  if (paper.status === "done") return 2;
  return 3;
}

function paperStatusMeta(
  status: string,
): { label: string; dot: string; tone: PaletteItem["badgeTone"] } {
  if (status === "reading") return { label: "Reading", dot: "#2563EB", tone: "blue" };
  if (status === "done") return { label: "Done", dot: "#0D9488", tone: "teal" };
  return { label: "To read", dot: "#94A3B8", tone: "slate" };
}

function nodeKindMeta(
  kind: GraphNode["kind"],
): { label: string; dot: string; tone: PaletteItem["badgeTone"] } {
  if (kind === "thesis_hub") return { label: "Thesis Hub", dot: "#D95F38", tone: "coral" };
  if (kind === "chapter") return { label: "Chapter", dot: "#C27803", tone: "amber" };
  if (kind === "project") return { label: "Project", dot: "#1E3A5F", tone: "navy" };
  return { label: "Concept", dot: "#0D9488", tone: "teal" };
}

function ftsDocBadge(hit: SearchHit): {
  label: string;
  tone: PaletteItem["badgeTone"];
  icon: PaletteItem["icon"];
} {
  if (hit.doc_type === "pdf_block") {
    return {
      label: hit.page ? `PDF · p. ${hit.page}` : "PDF",
      tone: "teal",
      icon: "pdf",
    };
  }
  if (hit.doc_type === "paper") return { label: "Paper Note", tone: "navy", icon: "paper" };
  if (hit.doc_type === "thesis_hub") return { label: "Thesis Hub", tone: "coral", icon: "project" };
  if (hit.doc_type === "chapter") return { label: "Chapter", tone: "amber", icon: "project" };
  if (hit.doc_type === "project") return { label: "Project", tone: "navy", icon: "project" };
  if (hit.doc_type === "concept") return { label: "Concept", tone: "teal", icon: "concept" };
  return { label: "Note", tone: "slate", icon: "note" };
}

function badgeClasses(tone?: PaletteItem["badgeTone"]): string {
  switch (tone) {
    case "teal":
      return "border-[#0D9488]/20 bg-[#F0FDFA] text-[#0F766E]";
    case "coral":
      return "border-[#D95F38]/20 bg-[#FFF7ED] text-[#C2410C]";
    case "amber":
      return "border-amber-200 bg-amber-50 text-amber-800";
    case "blue":
      return "border-blue-200 bg-blue-50 text-[#1D4ED8]";
    case "navy":
      return "border-[#1E3A5F]/15 bg-[#EFF6FF] text-[#1E3A5F]";
    default:
      return "border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]";
  }
}

function ItemIcon({ icon, active }: { icon: PaletteItem["icon"]; active: boolean }) {
  const base = "h-4 w-4 shrink-0 transition-colors";
  switch (icon) {
    case "paper":
      return <FileText className={`${base} ${active ? "text-[#1E3A5F]" : "text-[#64748B]"}`} />;
    case "project":
      return <FolderKanban className={`${base} ${active ? "text-[#1E3A5F]" : "text-[#64748B]"}`} />;
    case "concept":
      return <Lightbulb className={`${base} ${active ? "text-[#0D9488]" : "text-[#64748B]"}`} />;
    case "pdf":
      return <FileSearch className={`${base} ${active ? "text-[#0D9488]" : "text-[#0D9488]/80"}`} />;
    case "note":
      return <FileText className={`${base} ${active ? "text-[#1E3A5F]" : "text-[#64748B]"}`} />;
    case "quiz":
      return <Sparkles className={`${base} text-[#0D9488]`} />;
    case "plan":
      return <CalendarClock className={`${base} text-[#0D9488]`} />;
    case "review":
      return <MessageSquare className={`${base} text-[#1E3A5F]`} />;
    case "today":
      return <Sun className={`${base} ${active ? "text-[#D95F38]" : "text-[#64748B]"}`} />;
    case "reads":
      return <BookOpen className={`${base} ${active ? "text-[#1E3A5F]" : "text-[#64748B]"}`} />;
    case "journal":
      return <PenLine className={`${base} ${active ? "text-[#1E3A5F]" : "text-[#64748B]"}`} />;
    case "body":
      return <Activity className={`${base} ${active ? "text-[#0D9488]" : "text-[#64748B]"}`} />;
    case "graph":
      return <Network className={`${base} ${active ? "text-[#1E3A5F]" : "text-[#64748B]"}`} />;
    case "workspace":
      return (
        <ArrowRightLeft className={`${base} ${active ? "text-[#D95F38]" : "text-[#64748B]"}`} />
      );
  }
}

export function CommandPalette({ open, onClose, onToggle }: CommandPaletteProps) {
  const router = useRouter();
  const { canSendDirect, sendToChat } = useAntigravityBridge();
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? Boolean(open) || (!onToggle && internalOpen) : internalOpen;

  const [query, setQuery] = useState("");
  const [papers, setPapers] = useState<PaperSummary[]>([]);
  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [isDemo, setIsDemo] = useState(false);
  const [modules, setModules] = useState<EnabledModules>(DEFAULT_ENABLED_MODULES);
  const [loadingData, setLoadingData] = useState(false);

  const [ftsHits, setFtsHits] = useState<SearchHit[]>([]);
  const [ftsLoading, setFtsLoading] = useState(false);

  const [activeIndex, setActiveIndex] = useState(0);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    actionId: string;
    mode: "sent" | "copied";
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const navSourceRef = useRef<"keyboard" | "pointer">("keyboard");
  const cacheRef = useRef<{ ts: number; loaded: boolean }>({ ts: 0, loaded: false });
  const ftsSeqRef = useRef(0);
  const lastWorkspaceEvRef = useRef(0);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closePalette = useCallback(() => {
    setInternalOpen(false);
    onClose?.();
  }, [onClose]);

  const togglePalette = useCallback(() => {
    if (onToggle) {
      onToggle();
      return;
    }
    if (isControlled) {
      if (isOpen) {
        setInternalOpen(false);
        onClose?.();
      } else {
        setInternalOpen(true);
      }
      return;
    }
    setInternalOpen((prev) => !prev);
  }, [isControlled, isOpen, onClose, onToggle]);

  const showError = useCallback((text: string, durationMs = 2600) => {
    setErrorMessage(text);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setErrorMessage(null);
    }, durationMs);
  }, []);

  const showActionFeedback = useCallback(
    (actionId: string, mode: "sent" | "copied", durationMs = 2600) => {
      setErrorMessage(null);
      setActionFeedback({ actionId, mode });
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = setTimeout(() => {
        setActionFeedback((prev) => (prev?.actionId === actionId ? null : prev));
      }, durationMs);
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const loadPaletteData = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && cacheRef.current.loaded && now - cacheRef.current.ts < CACHE_TTL_MS) {
      return;
    }
    setLoadingData(true);
    const [papersRes, graphRes, settingsRes] = await Promise.allSettled([
      fetchPapers(),
      fetchGraph(),
      fetchSettings(),
    ]);

    if (papersRes.status === "fulfilled") {
      setPapers(papersRes.value);
    }
    if (graphRes.status === "fulfilled") {
      setGraph(graphRes.value);
    }
    if (settingsRes.status === "fulfilled") {
      setIsDemo(isDemoVaultPath(settingsRes.value.settings?.vault_path));
      setModules(resolveEnabledModules(settingsRes.value.settings?.enabled_modules));
    }
    if (papersRes.status === "fulfilled" || graphRes.status === "fulfilled") {
      cacheRef.current = { ts: Date.now(), loaded: true };
    }
    setLoadingData(false);
  }, []);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopPropagation();
        togglePalette();
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [togglePalette]);

  // Invalidate cache on workspace changes
  useEffect(() => {
    const onWorkspaceChanged = () => {
      const now = Date.now();
      if (now - lastWorkspaceEvRef.current < 80) return;
      lastWorkspaceEvRef.current = now;
      cacheRef.current = { ts: 0, loaded: false };
      setFtsHits([]);
      if (isOpen) {
        void loadPaletteData(true);
      }
    };
    window.addEventListener("home:workspace-changed", onWorkspaceChanged);
    window.addEventListener("socratic:workspace-changed", onWorkspaceChanged);
    return () => {
      window.removeEventListener("home:workspace-changed", onWorkspaceChanged);
      window.removeEventListener("socratic:workspace-changed", onWorkspaceChanged);
    };
  }, [isOpen, loadPaletteData]);

  // Reset & focus on open
  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    setActiveIndex(0);
    setFtsHits([]);
    setFtsLoading(false);
    setErrorMessage(null);
    setActionFeedback(null);
    void loadPaletteData(false);

    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [isOpen, loadPaletteData]);

  // Debounced FTS5 workspace search when query trimmed length >= 2
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      ftsSeqRef.current += 1;
      setFtsHits([]);
      setFtsLoading(false);
      return;
    }

    const seq = ++ftsSeqRef.current;
    setFtsLoading(true);
    const timer = setTimeout(async () => {
      try {
        const hits = await searchWorkspace(trimmed, "all");
        if (ftsSeqRef.current === seq) {
          setFtsHits(Array.isArray(hits) ? hits.slice(0, 8) : []);
        }
      } catch {
        if (ftsSeqRef.current === seq) {
          setFtsHits([]);
        }
      } finally {
        if (ftsSeqRef.current === seq) {
          setFtsLoading(false);
        }
      }
    }, 180);

    return () => clearTimeout(timer);
  }, [isOpen, query]);

  const navigateTo = useCallback(
    (href: string) => {
      closePalette();
      router.push(href);
    },
    [closePalette, router],
  );

  const handleChatPromptAction = useCallback(
    async (actionId: string, prompt: string) => {
      setBusyActionId(actionId);
      setErrorMessage(null);
      try {
        const delivery = await sendToChat(prompt);
        if (delivery === "sent" || delivery === "copied") {
          showActionFeedback(actionId, delivery, 2600);
        } else {
          showError("Clipboard unavailable — please paste manually in chat");
        }
      } catch {
        showError("Could not send prompt to chat");
      } finally {
        setBusyActionId(null);
      }
    },
    [sendToChat, showActionFeedback, showError],
  );

  const handleTransferQuizAction = useCallback(async () => {
    setBusyActionId("transfer-quiz");
    setErrorMessage(null);
    try {
      const ctx = await fetchTransferContext("", 3);
      const topPapers = (ctx.papers || []).slice(0, 3);
      const titles = topPapers.length
        ? topPapers.map((tp) => `"${tp.title}"`).join(", ")
        : "my recent papers";
      const sharedConcepts = (ctx.shared_concepts || []).slice(0, 4);
      const derivedConcepts =
        sharedConcepts.length > 0
          ? sharedConcepts
          : Array.from(new Set(topPapers.flatMap((tp) => tp.concepts || []))).slice(0, 4);
      const conceptText =
        derivedConcepts.length > 0 ? derivedConcepts.join(", ") : "shared mechanisms and tradeoffs";

      const prompt = `Run a 3-minute Cross-Paper Transfer Quiz connecting ${titles} via home_get_transfer_quiz_context. Focus on shared mechanisms (${conceptText}), ask one sharp transfer question at a time, and map the contrast in Home.`;
      const delivery = await sendToChat(prompt);
      if (delivery === "sent" || delivery === "copied") {
        showActionFeedback("transfer-quiz", delivery, 2600);
      } else {
        showError("Clipboard unavailable — copy from Today");
      }
    } catch {
      showError("Could not load transfer quiz context");
    } finally {
      setBusyActionId(null);
    }
  }, [sendToChat, showActionFeedback, showError]);

  const handleToggleDemoWorkspace = useCallback(async () => {
    const nextDemo = !isDemo;
    setBusyActionId("toggle-workspace");
    setErrorMessage(null);
    try {
      const res = await useDemoWorkspace(nextDemo);
      const nowDemo = isDemoVaultPath(res.settings?.vault_path);
      setIsDemo(nowDemo);
      setModules(resolveEnabledModules(res.settings?.enabled_modules));
      cacheRef.current = { ts: 0, loaded: false };
      dispatchWorkspaceChanged();
      router.refresh();
      closePalette();
    } catch {
      showError("Failed to switch workspace");
    } finally {
      setBusyActionId(null);
    }
  }, [closePalette, isDemo, router, showError]);

  const paperBySlug = useMemo(() => {
    const map = new Map<string, PaperSummary>();
    for (const p of papers) map.set(p.slug, p);
    return map;
  }, [papers]);

  const sections = useMemo<PaletteSection[]>(() => {
    const trimmed = query.trim();
    const qLower = trimmed.toLowerCase();
    const tokens = qLower ? qLower.split(/\s+/).filter(Boolean) : [];

    // 1. Papers
    const paperItems: PaletteItem[] = papers
      .map((p) => {
        const s = scoreMatch(tokens, qLower, p.title, [
          p.firstAuthor,
          p.venue,
          p.year ? String(p.year) : "",
          p.slug,
          ...p.concepts,
          ...p.projects,
        ]);
        return { p, score: s };
      })
      .filter((x) => x.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          paperStatusRank(a.p) - paperStatusRank(b.p) ||
          a.p.title.localeCompare(b.p.title),
      )
      .slice(0, tokens.length > 0 ? 6 : 4)
      .map(({ p }) => {
        const st = paperStatusMeta(p.status);
        const metaParts = [
          p.firstAuthor,
          [p.venue, p.year].filter(Boolean).join(" "),
          p.projects[0],
        ].filter(Boolean);
        return {
          id: `paper:${p.slug}`,
          section: "papers",
          title: p.title,
          subtitle: metaParts.join(" · ") || p.slug,
          badge: st.label,
          badgeTone: st.tone,
          dotColor: st.dot,
          icon: "paper",
          execute: () => navigateTo(`/paper/${encodeURIComponent(p.slug)}`),
        };
      });

    const nodes = graph?.nodes || [];

    // 2. Chapters & Projects
    const projectKindRank = (k: GraphNode["kind"]) =>
      k === "thesis_hub" ? 0 : k === "chapter" ? 1 : 2;

    const projectItems: PaletteItem[] = nodes
      .filter((n) => n.kind === "thesis_hub" || n.kind === "chapter" || n.kind === "project")
      .map((n) => {
        const kindLabel = nodeKindMeta(n.kind).label;
        const s = scoreMatch(tokens, qLower, n.label, [
          n.kind,
          kindLabel,
          n.pillar || "",
          n.rel_path || "",
        ]);
        return { n, score: s };
      })
      .filter((x) => x.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          projectKindRank(a.n.kind) - projectKindRank(b.n.kind) ||
          (b.n.degree ?? 0) - (a.n.degree ?? 0) ||
          a.n.label.localeCompare(b.n.label),
      )
      .slice(0, tokens.length > 0 ? 5 : 3)
      .map(({ n }) => {
        const km = nodeKindMeta(n.kind);
        const degreePart =
          typeof n.degree === "number" && n.degree > 0
            ? `${n.degree} ${n.degree === 1 ? "link" : "links"}`
            : undefined;
        const subtitle = [n.pillar, degreePart].filter(Boolean).join(" · ") || n.rel_path;
        return {
          id: `project:${n.id}`,
          section: "projects",
          title: n.label,
          subtitle,
          badge: km.label,
          badgeTone: km.tone,
          dotColor: km.dot,
          icon: "project",
          graphFocusId: n.rel_path ? n.id : undefined,
          execute: () =>
            navigateTo(
              n.rel_path
                ? `/note?path=${encodeURIComponent(n.rel_path)}`
                : `/graph?focus=${encodeURIComponent(n.id)}`,
            ),
        };
      });

    // 3. Concepts
    const conceptItems: PaletteItem[] = nodes
      .filter((n) => n.kind === "concept")
      .map((n) => {
        const s = scoreMatch(tokens, qLower, n.label, ["concept", n.rel_path || ""]);
        return { n, score: s };
      })
      .filter((x) => x.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          (b.n.degree ?? 0) - (a.n.degree ?? 0) ||
          a.n.label.localeCompare(b.n.label),
      )
      .slice(0, tokens.length > 0 ? 5 : 3)
      .map(({ n }) => ({
        id: `concept:${n.id}`,
        section: "concepts",
        title: n.label,
        subtitle:
          typeof n.degree === "number" && n.degree > 0
            ? `${n.degree} ${n.degree === 1 ? "connection" : "connections"}`
            : n.rel_path || "Concept node",
        dotColor: "#0D9488",
        icon: "concept",
        graphFocusId: n.rel_path ? n.id : undefined,
        execute: () =>
          navigateTo(
            n.rel_path
              ? `/note?path=${encodeURIComponent(n.rel_path)}`
              : `/graph?focus=${encodeURIComponent(n.id)}`,
          ),
      }));

    // 4. Inside PDFs & Notes (FTS5)
    const ftsItems: PaletteItem[] =
      trimmed.length >= 2
        ? ftsHits.map((hit, idx) => {
            const meta = ftsDocBadge(hit);
            const fallbackPaper = hit.slug ? paperBySlug.get(hit.slug) : undefined;
            const displayTitle = hit.title || fallbackPaper?.title || hit.slug || "Workspace match";
            const cleanSnippet = (hit.snippet || "").replace(/\s+/g, " ").trim();
            return {
              id: `fts:${hit.doc_type}:${hit.slug}:${hit.page ?? 0}:${idx}`,
              section: "fts",
              title: displayTitle,
              subtitle: cleanSnippet || (hit.rel_path ? hit.rel_path : undefined),
              badge: meta.label,
              badgeTone: meta.tone,
              icon: meta.icon,
              execute: () => {
                if (hit.doc_type === "paper" || hit.doc_type === "pdf_block") {
                  navigateTo(`/paper/${encodeURIComponent(hit.slug)}`);
                } else if (hit.rel_path) {
                  navigateTo(`/note?path=${encodeURIComponent(hit.rel_path)}`);
                } else {
                  navigateTo(`/graph?focus=${encodeURIComponent(hit.slug || hit.title)}`);
                }
              },
            };
          })
        : [];

    // 5. Quick Actions (Socratic Studio only)
    const allActions: Array<PaletteItem & { keywords: string[]; visible?: boolean }> = [
      {
        id: "action:reads",
        section: "actions",
        title: "Open Reads",
        subtitle: "Browse curated reading queue, active papers, and completed reads",
        icon: "reads",
        keywords: ["reads", "library", "papers", "reading", "queue", "browse"],
        execute: () => navigateTo("/"),
      },
      {
        id: "action:graph",
        section: "actions",
        title: "Open Knowledge Graph",
        subtitle: "Explore connected papers, concepts, and synaptic edge strengths",
        icon: "graph",
        keywords: ["graph", "knowledge", "network", "nodes", "map", "synapse"],
        execute: () => navigateTo("/graph"),
      },
      {
        id: "action:quiz",
        section: "actions",
        title: "Open Quiz Studio",
        subtitle: "Configure graph quizzes in Chat and review grades & improvements",
        icon: "quiz",
        keywords: ["quiz", "grades", "improvements", "transfer", "drill", "test"],
        execute: () => navigateTo("/quiz"),
      },
    ];

    const actionItems: PaletteItem[] = allActions
      .filter((a) => a.visible !== false)
      .map((a) => ({
        item: a,
        score: scoreMatch(tokens, qLower, a.title, [a.subtitle || "", ...a.keywords]),
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.item);

    const out: PaletteSection[] = [];
    if (paperItems.length > 0) {
      out.push({ key: "papers", label: "Papers", items: paperItems });
    }
    if (projectItems.length > 0) {
      out.push({ key: "projects", label: "Chapters & Projects", items: projectItems });
    }
    if (conceptItems.length > 0) {
      out.push({ key: "concepts", label: "Concepts", items: conceptItems });
    }
    if (trimmed.length >= 2 && (ftsItems.length > 0 || ftsLoading)) {
      out.push({
        key: "fts",
        label: "Inside PDFs & Notes",
        meta: ftsLoading
          ? "Searching…"
          : `${ftsItems.length} ${ftsItems.length === 1 ? "match" : "matches"}`,
        items: ftsItems,
      });
    }
    if (actionItems.length > 0) {
      out.push({ key: "actions", label: "Quick Actions", items: actionItems });
    }

    return out;
  }, [
    canSendDirect,
    ftsHits,
    ftsLoading,
    graph,
    handleChatPromptAction,
    handleToggleDemoWorkspace,
    handleTransferQuizAction,
    isDemo,
    modules.body,
    modules.journal,
    navigateTo,
    paperBySlug,
    papers,
    query,
  ]);

  const flatItems = useMemo(() => sections.flatMap((s) => s.items), [sections]);

  // Reset selection to first item when query changes
  useEffect(() => {
    setActiveIndex(0);
    navSourceRef.current = "keyboard";
  }, [query]);

  // Clamp activeIndex if results list shrinks
  useEffect(() => {
    if (flatItems.length === 0) {
      setActiveIndex(0);
    } else if (activeIndex >= flatItems.length) {
      setActiveIndex(flatItems.length - 1);
    }
  }, [activeIndex, flatItems.length]);

  // Scroll active item into view on keyboard navigation
  useEffect(() => {
    if (!isOpen || navSourceRef.current !== "keyboard") return;
    const el = itemRefs.current.get(activeIndex);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, isOpen]);

  // Keyboard navigation while open
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closePalette();
        return;
      }
      if (e.key === "ArrowDown") {
        if (flatItems.length === 0) return;
        e.preventDefault();
        navSourceRef.current = "keyboard";
        setActiveIndex((prev) => (prev + 1) % flatItems.length);
        return;
      }
      if (e.key === "ArrowUp") {
        if (flatItems.length === 0) return;
        e.preventDefault();
        navSourceRef.current = "keyboard";
        setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
        return;
      }
      if (e.key === "Enter") {
        if (
          e.target instanceof HTMLElement &&
          e.target.closest("[data-palette-subaction='true']")
        ) {
          return;
        }
        const selected = flatItems[activeIndex];
        if (!selected) return;
        if (selected.actionId && busyActionId === selected.actionId) return;
        e.preventDefault();
        void selected.execute();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, busyActionId, closePalette, flatItems, isOpen]);

  if (!isOpen) return null;

  const hasActiveItem = flatItems.length > 0 && activeIndex < flatItems.length;
  let runningIdx = 0;

  return (
    <div
      data-studio-modal="true"
      role="dialog"
      aria-modal="true"
      aria-label="Home command palette"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closePalette();
      }}
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/25 px-3 pt-[9vh] backdrop-blur-[6px] sm:px-4 sm:pt-[13vh]"
    >
      <div className="flex w-full max-w-[600px] flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF]/95 shadow-[0_24px_70px_-12px_rgba(15,23,42,0.22)] backdrop-blur-xl">
        {/* Search Input Row */}
        <div className="flex items-center gap-2.5 border-b border-[#E2E8F0]/80 bg-[#FAFAF8]/60 px-4 py-3">
          {loadingData && papers.length === 0 ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#0D9488]" />
          ) : (
            <Search className="h-4 w-4 shrink-0 text-[#64748B]" />
          )}
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="home-command-list"
            aria-activedescendant={hasActiveItem ? `home-cmd-item-${activeIndex}` : undefined}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Home — papers, notes, PDFs, or run a command…"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-sm text-[#0F172A] placeholder:text-[#94A3B8] outline-none sm:text-[15px]"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="rounded-full p-1 text-[#94A3B8] transition hover:bg-[#F1F5F9] hover:text-[#475569]"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={closePalette}
            className="font-mono-code shrink-0 rounded-md border border-[#E2E8F0] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#64748B] transition hover:border-[#CBD5E1] hover:text-[#0F172A]"
            aria-label="Close command palette"
          >
            ESC
          </button>
        </div>

        {/* Inline Error Banner */}
        {errorMessage && (
          <div className="border-b border-[#D95F38]/20 bg-[#FFF7ED] px-4 py-2 text-xs font-medium text-[#C2410C]">
            <span className="truncate">{errorMessage}</span>
          </div>
        )}

        {/* Results List */}
        <div
          id="home-command-list"
          role="listbox"
          className="max-h-[min(56vh,460px)] overflow-y-auto overscroll-contain px-2 py-2"
        >
          {sections.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-sm font-medium text-[#0F172A]">No matches found</p>
              <p className="mt-1 text-xs text-[#64748B]">
                Try a paper title, author, concept, or phrase inside your PDFs and notes.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {sections.map((section) => (
                <div key={section.key}>
                  <div className="flex items-center justify-between gap-2 px-2.5 pb-1 pt-1">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#94A3B8]">
                      {section.label}
                    </span>
                    {section.meta && (
                      <span className="flex items-center gap-1 text-[10px] font-medium text-[#0D9488]">
                        {section.key === "fts" && ftsLoading && (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        )}
                        {section.meta}
                      </span>
                    )}
                  </div>

                  {section.items.length === 0 && section.key === "fts" && ftsLoading ? (
                    <div className="flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-[#64748B]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9488]" />
                      <span>Searching indexed PDFs &amp; notes…</span>
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {section.items.map((item) => {
                        const idx = runningIdx++;
                        const isActive = idx === activeIndex;
                        const isBusy = Boolean(item.actionId && busyActionId === item.actionId);
                        const feedbackMode =
                          item.actionId && actionFeedback?.actionId === item.actionId
                            ? actionFeedback.mode
                            : null;

                        return (
                          <div
                            key={item.id}
                            id={`home-cmd-item-${idx}`}
                            ref={(el) => {
                              if (el) itemRefs.current.set(idx, el);
                              else itemRefs.current.delete(idx);
                            }}
                            role="option"
                            aria-selected={isActive}
                            onMouseEnter={() => {
                              navSourceRef.current = "pointer";
                              setActiveIndex(idx);
                            }}
                            onClick={() => {
                              if (!isBusy) void item.execute();
                            }}
                            className={`group flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors ${
                              isActive
                                ? "bg-[#F1F5F9] text-[#0F172A]"
                                : "text-[#334155] hover:bg-[#FAFAF8]"
                            }`}
                          >
                            <div
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                                isActive
                                  ? "border-[#CBD5E1] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                                  : "border-[#E2E8F0]/80 bg-[#FAFAF8]"
                              }`}
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9488]" />
                              ) : feedbackMode ? (
                                <Check className="h-3.5 w-3.5 text-[#0D9488]" />
                              ) : (
                                <ItemIcon icon={item.icon} active={isActive} />
                              )}
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                {item.dotColor && (
                                  <span
                                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: item.dotColor }}
                                  />
                                )}
                                <span className="truncate text-[13px] font-medium text-[#0F172A]">
                                  {item.title}
                                </span>
                              </div>
                              {item.subtitle && (
                                <p className="mt-0.5 truncate text-[11px] text-[#64748B]">
                                  {item.subtitle}
                                </p>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {feedbackMode ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-[#0D9488]/25 bg-[#F0FDFA] px-2 py-0.5 text-[10px] font-medium text-[#0F766E]">
                                  <Check className="h-2.5 w-2.5" />
                                  {feedbackMode === "sent"
                                    ? "Sent to chat"
                                    : "Copied — paste in chat"}
                                </span>
                              ) : (
                                <>
                                  {item.graphFocusId && (
                                    <button
                                      type="button"
                                      data-palette-subaction="true"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        navigateTo(
                                          `/graph?focus=${encodeURIComponent(item.graphFocusId!)}`,
                                        );
                                      }}
                                      title="Inspect in Knowledge Graph"
                                      className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2 py-0.5 text-[10px] font-medium text-[#475569] transition hover:border-[#1E3A5F]/40 hover:text-[#1E3A5F]"
                                    >
                                      <Network className="h-2.5 w-2.5 text-[#0D9488]" />
                                      Graph
                                    </button>
                                  )}
                                  {item.badge && (
                                    <span
                                      className={`hidden rounded-full border px-2 py-0.5 text-[10px] font-medium sm:inline-flex ${badgeClasses(
                                        item.badgeTone,
                                      )}`}
                                    >
                                      {item.badge}
                                    </span>
                                  )}
                                  {item.section === "fts" && item.badge && (
                                    <span
                                      className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium sm:hidden ${badgeClasses(
                                        item.badgeTone,
                                      )}`}
                                    >
                                      {item.badge}
                                    </span>
                                  )}
                                </>
                              )}

                              {isActive && !feedbackMode && (
                                <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[#1E3A5F]/70" />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer Hint */}
        <div className="flex items-center justify-between gap-2 border-t border-[#E2E8F0]/80 bg-[#FAFAF8]/90 px-4 py-2 text-[11px] text-[#64748B]">
          <span className="truncate">↑↓ navigate · ↵ open · esc close</span>
          <span className="hidden shrink-0 items-center gap-1.5 text-[10px] text-[#94A3B8] sm:inline-flex">
            {isDemo && (
              <span className="rounded-full border border-[#D95F38]/20 bg-[#FFF7ED] px-1.5 py-0.5 font-medium text-[#C2410C]">
                Demo workspace
              </span>
            )}
            <span className="tabular-nums">
              {flatItems.length} {flatItems.length === 1 ? "result" : "results"}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
