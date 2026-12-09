"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  Eye,
  GraduationCap,
  Layers,
  Loader2,
  Network,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  acceptFlashcard,
  createFlashcard,
  deleteFlashcard,
  deleteQuizResult,
  fetchFlashcards,
  fetchGraph,
  fetchQuizHistory,
  recordQuizResult,
  reviewFlashcard,
  type FlashcardItem,
  type FlashcardsResponse,
  type GraphNode,
  type QuizHistoryResponse,
} from "@/lib/studioApi";
import { MarkdownViewer } from "@/components/MarkdownViewer";
import { useAntigravityBridge } from "@/lib/antigravityBridge";

type QuizScope = "whole_graph" | "selected_nodes" | "weak_spots";
type QuizViewTab = "fsrs" | "chat";

const QUIZ_STYLES = [
  { id: "transfer", label: "Transfer & Synthesis" },
  { id: "methods", label: "Math & Methods" },
  { id: "assumptions", label: "Assumptions & Limits" },
  { id: "defense", label: "Oral Defense Drill" },
] as const;

const FSRS_RATINGS: Array<{
  rating: 1 | 2 | 3 | 4;
  label: string;
  keyHint: string;
  classes: string;
}> = [
  {
    rating: 1,
    label: "Again",
    keyHint: "1",
    classes: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2]",
  },
  {
    rating: 2,
    label: "Hard",
    keyHint: "2",
    classes: "border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C] hover:bg-[#FFEDD5]",
  },
  {
    rating: 3,
    label: "Good",
    keyHint: "3",
    classes: "border-[#99F6E4] bg-[#F0FDFA] text-[#0F766E] hover:bg-[#CCFBF1]",
  },
  {
    rating: 4,
    label: "Easy",
    keyHint: "4",
    classes: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE]",
  },
];

function formatDate(ts: number): string {
  if (!ts) return "";
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts * 1000));
  } catch {
    return "";
  }
}

function gradeBadgeClasses(grade: string): string {
  const g = grade.trim().toLowerCase();
  if (
    g.startsWith("a") ||
    g.includes("strong") ||
    g.includes("excellent") ||
    g.startsWith("5/5") ||
    g.startsWith("9")
  ) {
    return "border-[#99F6E4] bg-[#F0FDFA] text-[#0F766E]";
  }
  if (
    g.startsWith("b") ||
    g.includes("solid") ||
    g.includes("good") ||
    g.startsWith("4/5") ||
    g.startsWith("8")
  ) {
    return "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]";
  }
  return "border-[#FED7AA] bg-[#FFF7ED] text-[#C2410C]";
}

export default function QuizPage() {
  const { sendToChat } = useAntigravityBridge();

  const [activeTab, setActiveTab] = useState<QuizViewTab>("fsrs");
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [history, setHistory] = useState<QuizHistoryResponse>({
    quizzes: [],
    node_grades: {},
    recent_improvements: [],
  });
  const [deck, setDeck] = useState<FlashcardsResponse>({
    due_cards: [],
    proposed_cards: [],
    upcoming_cards: [],
    stats: { due_count: 0, proposed_count: 0, total_active: 0 },
    due_by_label: {},
  });
  const [loading, setLoading] = useState(true);

  // FSRS Review State
  const [showAnswer, setShowAnswer] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [synapseToast, setSynapseToast] = useState<string | null>(null);
  const [showAddCard, setShowAddCard] = useState(false);
  const [newFront, setNewFront] = useState("");
  const [newBack, setNewBack] = useState("");
  const [newConcepts, setNewConcepts] = useState("");
  const [addingCard, setAddingCard] = useState(false);

  // Chat Quiz builder state
  const [scope, setScope] = useState<QuizScope>("whole_graph");
  const [style, setStyle] = useState<string>("transfer");
  const [nodeSearch, setNodeSearch] = useState("");
  const [nodeKindFilter, setNodeKindFilter] = useState<"all" | "paper" | "concept" | "project">(
    "all",
  );
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(() => new Set());
  const [customFocus, setCustomFocus] = useState("");
  const [sending, setSending] = useState(false);
  const [launchToast, setLaunchToast] = useState<string | null>(null);

  // Quick manual quiz log form
  const [showLogForm, setShowLogForm] = useState(false);
  const [logTopic, setLogTopic] = useState("");
  const [logGrade, setLogGrade] = useState("");
  const [logStrengths, setLogStrengths] = useState("");
  const [logImprovements, setLogImprovements] = useState("");
  const [logSummary, setLogSummary] = useState("");
  const [savingLog, setSavingLog] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [g, h, c] = await Promise.all([
        fetchGraph().catch(() => ({
          nodes: [],
          edges: [],
          stats: {
            total_nodes: 0,
            total_edges: 0,
            papers: 0,
            projects_and_chapters: 0,
            concepts: 0,
          },
        })),
        fetchQuizHistory().catch(() => ({
          quizzes: [],
          node_grades: {},
          recent_improvements: [],
        })),
        fetchFlashcards().catch(() => ({
          due_cards: [],
          proposed_cards: [],
          upcoming_cards: [],
          stats: { due_count: 0, proposed_count: 0, total_active: 0 },
          due_by_label: {},
        })),
      ]);
      setNodes(g.nodes || []);
      setHistory(h);
      setDeck(c);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const currentDueCard: FlashcardItem | null = deck.due_cards[0] ?? null;

  const handleReview = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!currentDueCard || reviewBusy) return;
      setReviewBusy(true);
      try {
        const res = await reviewFlashcard(currentDueCard.id, rating);
        setShowAnswer(false);
        const pct = Math.round(res.synapse_delta * 100);
        const sign = pct >= 0 ? "+" : "";
        const edgeText =
          res.edges_updated > 0
            ? ` · ${sign}${pct}% synapse on ${res.edges_updated} edge${res.edges_updated === 1 ? "" : "s"}`
            : "";
        setSynapseToast(`Next review in ${res.interval_label}${edgeText}`);
        setTimeout(() => setSynapseToast(null), 3200);
        await loadAll();
      } finally {
        setReviewBusy(false);
      }
    },
    [currentDueCard, loadAll, reviewBusy],
  );

  // Keyboard shortcuts while reviewing FSRS cards (Space = show answer, 1-4 = rate)
  useEffect(() => {
    if (activeTab !== "fsrs" || !currentDueCard || showAddCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (!showAnswer && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setShowAnswer(true);
      } else if (showAnswer && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        void handleReview(Number(e.key) as 1 | 2 | 3 | 4);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab, currentDueCard, handleReview, showAddCard, showAnswer]);

  const handleAcceptProposed = async (card: FlashcardItem) => {
    await acceptFlashcard(card.id);
    await loadAll();
  };

  const handleDeleteCard = async (cardId: string) => {
    await deleteFlashcard(cardId);
    setShowAnswer(false);
    await loadAll();
  };

  const handleCreateManualCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFront.trim() || !newBack.trim() || addingCard) return;
    setAddingCard(true);
    try {
      await createFlashcard({
        front: newFront.trim(),
        back: newBack.trim(),
        concept_labels: newConcepts
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean),
        status: "active",
        origin: "manual",
      });
      setNewFront("");
      setNewBack("");
      setNewConcepts("");
      setShowAddCard(false);
      await loadAll();
    } finally {
      setAddingCard(false);
    }
  };

  const filteredNodes = useMemo(() => {
    const q = nodeSearch.trim().toLowerCase();
    return nodes
      .filter((n) => {
        if (nodeKindFilter === "paper" && n.kind !== "paper") return false;
        if (nodeKindFilter === "concept" && n.kind !== "concept") return false;
        if (
          nodeKindFilter === "project" &&
          n.kind !== "project" &&
          n.kind !== "chapter" &&
          n.kind !== "thesis_hub"
        ) {
          return false;
        }
        if (!q) return true;
        return n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q);
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [nodeKindFilter, nodeSearch, nodes]);

  const selectedNodes = useMemo(
    () => nodes.filter((n) => selectedNodeIds.has(n.id)),
    [nodes, selectedNodeIds],
  );

  const toggleNode = (id: string) => {
    setSelectedNodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleStartQuiz = async (overridePrompt?: string) => {
    if (sending) return;
    setSending(true);
    setLaunchToast(null);
    try {
      const styleLabel = QUIZ_STYLES.find((s) => s.id === style)?.label || "Transfer & Synthesis";
      let msg = overridePrompt;
      if (!msg) {
        const extra = customFocus.trim() ? `\nFocus note: ${customFocus.trim()}` : "";
        const recordHint =
          "\nWhen we finish, call `studio_record_quiz_result` to update my grade & improvements, and call `studio_propose_flashcards` with 2-4 crisp FSRS cards for anything I should lock in.";

        if (scope === "selected_nodes") {
          const labels = selectedNodes.map((n) => `[[${n.label}]]`).join(", ");
          msg = `Start a ${styleLabel} quiz in chat covering ONLY these selected Knowledge Graph nodes: ${labels}.${extra}${recordHint}`;
        } else if (scope === "weak_spots") {
          const weakList = history.recent_improvements
            .slice(0, 5)
            .map((w) => `- ${w.text} (${w.topic})`)
            .join("\n");
          msg = `Start a targeted ${styleLabel} quiz focusing on my recent improvement areas:\n${weakList || "- General weak spots across recent papers"}${extra}${recordHint}`;
        } else {
          msg = `Start a ${styleLabel} quiz across my whole Knowledge Graph (pulling context from my completed/active papers and concepts).${extra}${recordHint}`;
        }
      }
      const delivery = await sendToChat(msg);
      setLaunchToast(
        delivery === "sent"
          ? "Quiz launched in Chat — grades & FSRS cards will sync here."
          : "Quiz prompt copied — paste in Chat to begin.",
      );
      setTimeout(() => setLaunchToast(null), 4000);
    } finally {
      setSending(false);
    }
  };

  const handleSaveManualLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!logTopic.trim() || !logGrade.trim() || savingLog) return;
    setSavingLog(true);
    try {
      await recordQuizResult({
        topic: logTopic.trim(),
        scope,
        node_labels: selectedNodes.map((n) => n.label),
        grade: logGrade.trim(),
        strengths: logStrengths
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        improvements: logImprovements
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        summary: logSummary.trim(),
      });
      setLogTopic("");
      setLogGrade("");
      setLogStrengths("");
      setLogImprovements("");
      setLogSummary("");
      setShowLogForm(false);
      await loadAll();
    } finally {
      setSavingLog(false);
    }
  };

  const handleDeleteQuiz = async (id: string) => {
    await deleteQuizResult(id);
    await loadAll();
  };

  const canStart = scope !== "selected_nodes" || selectedNodes.length > 0;

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-4 px-3 py-4 sm:px-6 sm:py-5">
      {/* Header + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <GraduationCap className="h-4 w-4 text-[#0D9488]" />
          <h1 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
            Quiz Studio
          </h1>

          <div className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setActiveTab("fsrs")}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition ${
                activeTab === "fsrs"
                  ? "bg-white text-[#0F172A] shadow-sm"
                  : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              <Layers className="h-3 w-3 text-[#0D9488]" />
              <span>FSRS Deck</span>
              {deck.stats.due_count + deck.stats.proposed_count > 0 && (
                <span className="rounded-full bg-[#0D9488] px-1.5 text-[10px] font-semibold text-white">
                  {deck.stats.due_count + deck.stats.proposed_count}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("chat")}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition ${
                activeTab === "chat"
                  ? "bg-white text-[#0F172A] shadow-sm"
                  : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              <Sparkles className="h-3 w-3 text-[#1E3A5F]" />
              <span>Chat Quiz &amp; Grades</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#475569] transition hover:bg-slate-50 hover:text-[#0F172A]"
            title="Refresh"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          {activeTab === "fsrs" ? (
            <button
              type="button"
              onClick={() => setShowAddCard((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1E3A5F] transition hover:bg-slate-50"
            >
              <Plus className="h-3 w-3 text-[#0D9488]" />
              Add Card
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowLogForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1E3A5F] transition hover:bg-slate-50"
            >
              <Plus className="h-3 w-3 text-[#0D9488]" />
              Log Result
            </button>
          )}
        </div>
      </div>

      {synapseToast && (
        <div className="flex items-center gap-2 rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-3.5 py-2 text-xs font-medium text-[#0F766E]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{synapseToast}</span>
        </div>
      )}

      {launchToast && (
        <div className="flex items-center gap-2 rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-3.5 py-2 text-xs font-medium text-[#0F766E]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{launchToast}</span>
        </div>
      )}

      {/* ==================== TAB 1: FSRS FLASHCARD DECK ==================== */}
      {activeTab === "fsrs" && (
        <div className="space-y-4">
          {showAddCard && (
            <form
              onSubmit={(e) => void handleCreateManualCard(e)}
              className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-sm space-y-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#0F172A]">
                  New FSRS Flashcard (supports $LaTeX$ &amp; Markdown)
                </h2>
                <button
                  type="button"
                  onClick={() => setShowAddCard(false)}
                  className="rounded-full p-1 text-[#94A3B8] hover:bg-slate-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <textarea
                  rows={3}
                  required
                  value={newFront}
                  onChange={(e) => setNewFront(e.target.value)}
                  placeholder="Front (Question / Concept prompt)…"
                  className="rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-2.5 text-xs outline-none focus:border-[#0D9488] focus:bg-white"
                />
                <textarea
                  rows={3}
                  required
                  value={newBack}
                  onChange={(e) => setNewBack(e.target.value)}
                  placeholder="Back (Concise answer / intuition / formula)…"
                  className="rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-2.5 text-xs outline-none focus:border-[#0D9488] focus:bg-white"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={newConcepts}
                  onChange={(e) => setNewConcepts(e.target.value)}
                  placeholder="Linked graph concepts (comma-separated, e.g. TabPFN, Causal inference)"
                  className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1.5 text-xs outline-none focus:border-[#0D9488] focus:bg-white"
                />
                <button
                  type="submit"
                  disabled={addingCard}
                  className="rounded-full bg-[#0D9488] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0F766E] disabled:opacity-50"
                >
                  {addingCard ? "Adding…" : "Add to Deck"}
                </button>
              </div>
            </form>
          )}

          {/* Proposed Cards Queue (from PDF Question quotes & Socratic Dialogues) */}
          {deck.proposed_cards.length > 0 && (
            <section className="rounded-2xl border border-[#99F6E4] bg-[#F0FDFA]/50 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F766E]">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    Proposed Cards ({deck.proposed_cards.length}) — accept to add to your FSRS deck
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {deck.proposed_cards.map((card) => (
                  <div
                    key={card.id}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-[#CBD5E1] bg-white p-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[10px] text-[#64748B]">
                        <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 font-medium">
                          {card.origin === "pdf_question" ? "From PDF Question" : "From Socratic Dialogue"}
                        </span>
                        {card.source_slug && (
                          <Link
                            href={`/paper/${encodeURIComponent(card.source_slug)}`}
                            className="truncate font-medium text-[#1E3A5F] hover:underline"
                          >
                            {card.source_slug}
                            {card.source_page ? ` · p.${card.source_page}` : ""}
                          </Link>
                        )}
                      </div>
                      <div className="text-xs font-semibold text-[#0F172A]">
                        <MarkdownViewer content={card.front} compact />
                      </div>
                      <div className="border-t border-[#F1F5F9] pt-1.5 text-xs text-[#475569]">
                        <MarkdownViewer content={card.back} compact />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap gap-1">
                        {card.concept_labels.map((c) => (
                          <span
                            key={c}
                            className="rounded-full bg-[#F0FDFA] px-2 py-0.5 text-[10px] font-medium text-[#0F766E]"
                          >
                            {c}
                          </span>
                        ))}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleAcceptProposed(card)}
                          className="inline-flex items-center gap-1 rounded-full bg-[#0D9488] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[#0F766E]"
                        >
                          <Check className="h-3 w-3" />
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCard(card.id)}
                          className="rounded-full border border-[#E2E8F0] px-2 py-1 text-[11px] text-[#64748B] transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Active FSRS Review Stage */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,0.85fr)]">
            <section className="flex min-h-[340px] flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
              {currentDueCard ? (
                <>
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F1F5F9] pb-2.5">
                      <div className="flex items-center gap-2 text-[11px] text-[#64748B]">
                        <span className="rounded-full bg-[#FFF7ED] px-2 py-0.5 font-semibold text-[#C2410C]">
                          {deck.stats.due_count} due
                        </span>
                        <span className="capitalize">{currentDueCard.state}</span>
                        {currentDueCard.stability > 0 && (
                          <span className="font-mono-code text-[10px] text-[#94A3B8]">
                            S={currentDueCard.stability.toFixed(1)}d
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {currentDueCard.source_slug && (
                          <Link
                            href={`/paper/${encodeURIComponent(currentDueCard.source_slug)}`}
                            className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-0.5 text-[11px] font-medium text-[#1E3A5F] hover:border-[#0D9488]"
                          >
                            <BookOpen className="h-3 w-3" />
                            {currentDueCard.source_slug}
                            {currentDueCard.source_page ? ` · p.${currentDueCard.source_page}` : ""}
                          </Link>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteCard(currentDueCard.id)}
                          title="Delete card"
                          className="rounded-md p-1 text-[#94A3B8] hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Card Front */}
                    <div className="py-2 text-base font-medium text-[#0F172A]">
                      <MarkdownViewer content={currentDueCard.front} />
                    </div>

                    {currentDueCard.concept_labels.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {currentDueCard.concept_labels.map((c) => (
                          <Link
                            key={c}
                            href={`/graph?focus=${encodeURIComponent(c)}`}
                            className="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2 py-0.5 text-[10px] font-medium text-[#0F766E] hover:bg-[#CCFBF1]"
                          >
                            <Network className="h-2.5 w-2.5" />
                            {c}
                          </Link>
                        ))}
                      </div>
                    )}

                    {/* Card Back */}
                    {showAnswer && (
                      <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-4">
                        <MarkdownViewer content={currentDueCard.back} />
                      </div>
                    )}
                  </div>

                  {/* Flip or Rate Controls */}
                  <div className="mt-6 border-t border-[#F1F5F9] pt-4">
                    {!showAnswer ? (
                      <button
                        type="button"
                        onClick={() => setShowAnswer(true)}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#162C47]"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Show Answer</span>
                        <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono-code text-[10px]">
                          Space
                        </kbd>
                      </button>
                    ) : (
                      <div className="grid grid-cols-4 gap-2">
                        {FSRS_RATINGS.map((r) => (
                          <button
                            key={r.rating}
                            type="button"
                            disabled={reviewBusy}
                            onClick={() => void handleReview(r.rating)}
                            className={`flex flex-col items-center justify-center rounded-xl border px-2 py-2 transition disabled:opacity-50 ${r.classes}`}
                          >
                            <span className="text-xs font-semibold">{r.label}</span>
                            <span className="font-mono-code mt-0.5 text-[10px] opacity-80">
                              {currentDueCard.interval_previews[String(r.rating)] || ""}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 py-12 text-center">
                  <CheckCircle2 className="h-7 w-7 text-[#0D9488]" />
                  <h2 className="font-serif-editorial text-base font-semibold text-[#0F172A]">
                    All caught up
                  </h2>
                  <p className="max-w-sm text-xs text-[#64748B]">
                    No FSRS cards due right now. Highlight a passage in any PDF as a{" "}
                    <span className="font-medium text-[#0F172A]">Question</span>, finish a Socratic
                    Dialogue, or click <span className="font-medium text-[#0F172A]">Add Card</span>{" "}
                    to grow your deck.
                  </p>
                </div>
              )}
            </section>

            {/* Right: Deck Overview & Upcoming Cards */}
            <aside className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-serif-editorial text-sm font-semibold text-[#0F172A]">
                  Deck Overview
                </h2>
                <span className="text-[11px] text-[#64748B]">
                  {deck.stats.total_active} active
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-[#FFF7ED] p-2.5">
                  <div className="text-base font-semibold text-[#C2410C]">
                    {deck.stats.due_count}
                  </div>
                  <div className="text-[10px] text-[#9A3412]">Due now</div>
                </div>
                <div className="rounded-xl bg-[#F0FDFA] p-2.5">
                  <div className="text-base font-semibold text-[#0F766E]">
                    {deck.stats.proposed_count}
                  </div>
                  <div className="text-[10px] text-[#115E59]">Proposed</div>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] p-2.5">
                  <div className="text-base font-semibold text-[#1E3A5F]">
                    {deck.upcoming_cards.length}
                  </div>
                  <div className="text-[10px] text-[#475569]">Scheduled</div>
                </div>
              </div>

              <p className="text-[11px] leading-relaxed text-[#64748B]">
                Every FSRS rating directly updates your Knowledge Graph&apos;s{" "}
                <span className="font-medium text-[#0F766E]">synaptic edge strength</span>{" "}
                (Good/Easy thickens synapses; Again flags fading links).
              </p>

              {deck.upcoming_cards.length > 0 && (
                <div className="space-y-1.5 border-t border-[#F1F5F9] pt-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                    Upcoming Reviews
                  </div>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                    {deck.upcoming_cards.slice(0, 12).map((c) => (
                      <div
                        key={c.id}
                        className="flex items-start justify-between gap-2 rounded-xl border border-[#F1F5F9] bg-[#FAFAF8] px-2.5 py-2 text-[11px]"
                      >
                        <span className="line-clamp-2 min-w-0 flex-1 text-[#0F172A]">
                          {c.front}
                        </span>
                        <span className="shrink-0 font-mono-code text-[10px] text-[#64748B]">
                          {formatDate(c.due_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </aside>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: CHAT QUIZ & GRADES ==================== */}
      {activeTab === "chat" && (
        <>
          {showLogForm && (
            <form
              onSubmit={(e) => void handleSaveManualLog(e)}
              className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-sm space-y-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[#0F172A]">Log Quiz Grade &amp; Notes</h2>
                <button
                  type="button"
                  onClick={() => setShowLogForm(false)}
                  className="rounded-full p-1 text-[#94A3B8] hover:bg-slate-100 hover:text-[#475569]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[2fr_1fr]">
                <input
                  type="text"
                  required
                  value={logTopic}
                  onChange={(e) => setLogTopic(e.target.value)}
                  placeholder="Quiz topic (e.g. Causal PFNs & Identifiability)"
                  className="rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1.5 text-xs outline-none focus:border-[#0D9488] focus:bg-white"
                />
                <input
                  type="text"
                  required
                  value={logGrade}
                  onChange={(e) => setLogGrade(e.target.value)}
                  placeholder="Grade (e.g. A-, 4/5, Solid)"
                  className="rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1.5 text-xs outline-none focus:border-[#0D9488] focus:bg-white"
                />
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <textarea
                  rows={2}
                  value={logStrengths}
                  onChange={(e) => setLogStrengths(e.target.value)}
                  placeholder="Strengths (one per line)…"
                  className="rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-2.5 text-xs outline-none focus:border-[#0D9488] focus:bg-white"
                />
                <textarea
                  rows={2}
                  value={logImprovements}
                  onChange={(e) => setLogImprovements(e.target.value)}
                  placeholder="Areas to improve (one per line)…"
                  className="rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-2.5 text-xs outline-none focus:border-[#0D9488] focus:bg-white"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={logSummary}
                  onChange={(e) => setLogSummary(e.target.value)}
                  placeholder="Optional 1-line summary…"
                  className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1.5 text-xs outline-none focus:border-[#0D9488] focus:bg-white"
                />
                <button
                  type="submit"
                  disabled={savingLog}
                  className="rounded-full bg-[#0D9488] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0F766E] disabled:opacity-50"
                >
                  {savingLog ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1.35fr)]">
            {/* Left: Configure & Start Quiz in Chat */}
            <section className="flex flex-col gap-3.5 rounded-2xl border border-[#E2E8F0] bg-white p-4">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                  1. Choose Quiz Scope
                </h2>
                <div className="mt-2 grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: "whole_graph", label: "Whole Graph", sub: "Cross-paper" },
                      { id: "selected_nodes", label: "Selected Nodes", sub: "Pick exact" },
                      { id: "weak_spots", label: "Weak Spots", sub: "Improvements" },
                    ] as const
                  ).map((opt) => {
                    const active = scope === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setScope(opt.id)}
                        className={`rounded-xl border px-2.5 py-2 text-left transition ${
                          active
                            ? "border-[#0D9488] bg-[#F0FDFA] text-[#0F172A] ring-1 ring-[#0D9488]/25"
                            : "border-[#E2E8F0] bg-[#FAFAF8] text-[#475569] hover:border-[#CBD5E1]"
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.label}</div>
                        <div className="text-[10px] text-[#64748B]">{opt.sub}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {scope === "selected_nodes" && (
                <div className="space-y-2 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-2 py-1">
                      <Search className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                      <input
                        type="text"
                        value={nodeSearch}
                        onChange={(e) => setNodeSearch(e.target.value)}
                        placeholder="Search papers, concepts, projects…"
                        className="min-w-0 flex-1 bg-transparent text-xs text-[#0F172A] outline-none"
                      />
                    </div>
                    <div className="flex rounded-full border border-[#E2E8F0] bg-white p-0.5 text-[10px]">
                      {(["all", "paper", "concept", "project"] as const).map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setNodeKindFilter(k)}
                          className={`rounded-full px-2 py-0.5 font-medium capitalize transition ${
                            nodeKindFilter === k
                              ? "bg-[#1E3A5F] text-white"
                              : "text-[#64748B] hover:text-[#0F172A]"
                          }`}
                        >
                          {k}
                        </button>
                      ))}
                    </div>
                  </div>

                  {selectedNodes.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {selectedNodes.map((n) => (
                        <span
                          key={n.id}
                          className="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2 py-0.5 text-[10px] font-medium text-[#0F766E]"
                        >
                          {n.label}
                          <button
                            type="button"
                            onClick={() => toggleNode(n.id)}
                            className="hover:text-red-600"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
                    {filteredNodes.slice(0, 60).map((n) => {
                      const checked = selectedNodeIds.has(n.id);
                      const prevGrade = history.node_grades[n.label]?.grade;
                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => toggleNode(n.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                            checked
                              ? "bg-[#F0FDFA] text-[#0F172A] ring-1 ring-[#99F6E4]"
                              : "bg-white text-[#334155] hover:bg-slate-50"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                checked
                                  ? "border-[#0D9488] bg-[#0D9488] text-white"
                                  : "border-[#CBD5E1] bg-white text-transparent"
                              }`}
                            >
                              <Check className="h-2.5 w-2.5" />
                            </span>
                            <span className="truncate font-medium">{n.label}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {prevGrade && (
                              <span className="rounded-full bg-[#F1F5F9] px-1.5 py-0.5 text-[9px] font-semibold text-[#475569]">
                                {prevGrade}
                              </span>
                            )}
                            <span className="text-[10px] capitalize text-[#94A3B8]">{n.kind}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
                  2. Quiz Style
                </h2>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {QUIZ_STYLES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setStyle(s.id)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        style === s.id
                          ? "border-[#1E3A5F] bg-[#1E3A5F] text-white"
                          : "border-[#E2E8F0] bg-[#FAFAF8] text-[#475569] hover:border-[#CBD5E1]"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <input
                  type="text"
                  value={customFocus}
                  onChange={(e) => setCustomFocus(e.target.value)}
                  placeholder="Optional focus (e.g. compare Do-PFN vs TabPFN assumptions)…"
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] outline-none focus:border-[#0D9488] focus:bg-white"
                />
              </div>

              <button
                type="button"
                disabled={!canStart || sending}
                onClick={() => void handleStartQuiz()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0D9488] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0F766E] disabled:opacity-45"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>Start Quiz in Chat</span>
              </button>
            </section>

            {/* Right: Grades, Improvements & History */}
            <section className="flex flex-col gap-4">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <AlertCircle className="h-4 w-4 text-[#D95F38]" />
                    <h2 className="font-serif-editorial text-sm font-semibold text-[#0F172A]">
                      Focus Improvements
                    </h2>
                  </div>
                  <span className="text-[11px] text-[#64748B]">
                    {history.recent_improvements.length} item
                    {history.recent_improvements.length === 1 ? "" : "s"}
                  </span>
                </div>

                {history.recent_improvements.length === 0 ? (
                  <p className="text-xs text-[#94A3B8]">
                    No open gaps logged yet. Start a quiz in Chat and concrete improvement points
                    will appear here.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {history.recent_improvements.map((imp, idx) => (
                      <div
                        key={`${imp.quiz_id}-${idx}`}
                        className="flex items-start justify-between gap-2 rounded-xl border border-[#F1F5F9] bg-[#FAFAF8] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-[#0F172A]">{imp.text}</p>
                          {imp.topic && (
                            <p className="mt-0.5 text-[10px] text-[#94A3B8]">From: {imp.topic}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void handleStartQuiz(
                              `Drill me in Chat specifically on this improvement point from "${imp.topic}": ${imp.text}. When done, update my Quiz view via studio_record_quiz_result and propose 1-2 FSRS flashcards via studio_propose_flashcards.`,
                            )
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-0.5 text-[10px] font-medium text-[#1E3A5F] transition hover:border-[#0D9488] hover:text-[#0D9488]"
                        >
                          <Sparkles className="h-2.5 w-2.5" />
                          Drill
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="font-serif-editorial text-sm font-semibold text-[#0F172A]">
                    Quiz History &amp; Grades
                  </h2>
                  <span className="text-[11px] text-[#64748B]">
                    {history.quizzes.length} session{history.quizzes.length === 1 ? "" : "s"}
                  </span>
                </div>

                {loading ? (
                  <div className="flex items-center justify-center py-8 text-xs text-[#64748B]">
                    <Loader2 className="h-4 w-4 animate-spin" />
                  </div>
                ) : history.quizzes.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#CBD5E1] py-8 text-center text-xs text-[#94A3B8]">
                    No completed quizzes yet. Pick a scope on the left and click{" "}
                    <span className="font-medium text-[#0F172A]">Start Quiz in Chat</span>.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {history.quizzes.map((q) => (
                      <article
                        key={q.id}
                        className="group relative rounded-xl border border-[#E2E8F0] bg-[#FAFAF8]/70 p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="text-xs font-semibold text-[#0F172A]">{q.topic}</h3>
                            <p className="text-[10px] text-[#94A3B8]">
                              {formatDate(q.created_at)} · {q.scope.replace("_", " ")}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${gradeBadgeClasses(q.grade)}`}
                            >
                              {q.grade}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDeleteQuiz(q.id)}
                              title="Delete quiz record"
                              aria-label="Delete quiz record"
                              className="rounded-md p-1 text-[#94A3B8] opacity-0 transition hover:bg-red-50 hover:text-red-600 group-hover:opacity-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {q.node_labels.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {q.node_labels.map((lbl) => (
                              <Link
                                key={lbl}
                                href={`/graph?focus=${encodeURIComponent(lbl)}`}
                                className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2 py-0.5 text-[10px] font-medium text-[#1E3A5F] hover:border-[#0D9488] hover:text-[#0D9488]"
                              >
                                <Network className="h-2.5 w-2.5" />
                                {lbl}
                              </Link>
                            ))}
                          </div>
                        )}

                        {q.summary && (
                          <p className="text-xs leading-relaxed text-[#334155]">{q.summary}</p>
                        )}

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {q.strengths.length > 0 && (
                            <div className="rounded-lg bg-white p-2 text-[11px]">
                              <div className="mb-1 font-semibold text-[#0F766E]">Strengths</div>
                              <ul className="space-y-0.5 text-[#334155]">
                                {q.strengths.map((s, i) => (
                                  <li key={i}>• {s}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {q.improvements.length > 0 && (
                            <div className="rounded-lg bg-white p-2 text-[11px]">
                              <div className="mb-1 font-semibold text-[#C2410C]">To Improve</div>
                              <ul className="space-y-0.5 text-[#334155]">
                                {q.improvements.map((imp, i) => (
                                  <li key={i}>• {imp}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
