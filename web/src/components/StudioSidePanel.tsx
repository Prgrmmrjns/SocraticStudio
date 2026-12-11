"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  FileText,
  Loader2,
  Network,
  Plus,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import {
  fetchGraph,
  fetchMarkdownNote,
  linkPaperConcept,
  saveMarkdownNote,
  scanPaperConcepts,
  unlinkPaperConcept,
  type ConceptSuggestion,
  type GraphEdge,
  type GraphNode,
  type PaperStage,
  type PdfPointer,
  type ProjectContext,
  type VisualItem,
} from "@/lib/studioApi";
import { LiveMarkdownEditor } from "./LiveMarkdownEditor";
import { LocalPaperGraph } from "./LocalPaperGraph";
import { MarkdownViewer } from "./MarkdownViewer";
import { VisualBlackboard } from "./VisualBlackboard";

export function StudioSidePanel({
  slug,
  paperTitle,
  paperRelPath,
  paperStage,
  noteRefreshSeq = 0,
  latestNoteContent = null,
  flushNoteSaveRef,
  visualHighlighted = false,
  pointers,
  activePinId,
  visuals,
  activeVisualId,
  allProjects,
  onSelectVisual,
  onSelectPin,
  onJumpToPage,
}: {
  slug: string;
  paperTitle?: string;
  paperRelPath?: string;
  paperStage: PaperStage;
  noteRefreshSeq?: number;
  latestNoteContent?: string | null;
  flushNoteSaveRef?: React.MutableRefObject<(() => Promise<void>) | null>;
  visualHighlighted?: boolean;
  pointers: PdfPointer[];
  activePinId: string | null;
  visuals: VisualItem[];
  activeVisualId: string | null;
  allProjects: ProjectContext[];
  onSelectVisual: (id: string) => void;
  onSelectPin: (ptr: PdfPointer) => void;
  onJumpToPage: (page: number) => void;
}) {
  const router = useRouter();

  // Draggable vertical split between Upper Local Graph and Lower Notes (% height for Upper Graph)
  const [graphHeightPct, setGraphHeightPct] = useState<number>(34);
  const [isDraggingVertical, setIsDraggingVertical] = useState(false);
  const panelRootRef = useRef<HTMLDivElement | null>(null);

  // Unified Notes state (Notion-style Live Preview + auto-save)
  const [noteText, setNoteText] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [rawMode, setRawMode] = useState(false);
  const [noteLoading, setNoteLoading] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteSavedFlash, setNoteSavedFlash] = useState(false);

  // Inline Visuals collapsible state
  const [visualsExpanded, setVisualsExpanded] = useState(true);

  // Live Local Graph + Concept Scan & Inline Concept Preview
  const [linkedConcepts, setLinkedConcepts] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<ConceptSuggestion[]>([]);
  const [scanningConcepts, setScanningConcepts] = useState(false);
  const [linkingConcept, setLinkingConcept] = useState<string | null>(null);
  const [customConcept, setCustomConcept] = useState("");
  const [showGraphDrawer, setShowGraphDrawer] = useState(false);
  const [showLocalGraph, setShowLocalGraph] = useState(true);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("socratic:show-local-graph");
      if (saved === "0" || saved === "false") setShowLocalGraph(false);
    } catch {
      // Ignore storage errors
    }
  }, []);
  const toggleLocalGraph = useCallback(() => {
    setShowLocalGraph((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("socratic:show-local-graph", next ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);
  const [graphNodes, setGraphNodes] = useState<GraphNode[]>([]);
  const [graphEdges, setGraphEdges] = useState<GraphEdge[]>([]);
  const [previewConcept, setPreviewConcept] = useState<{
    name: string;
    relPath?: string;
    content: string;
    loading: boolean;
  } | null>(null);

  const noteTextRef = useRef(noteText);
  const noteDraftRef = useRef(noteDraft);
  const savedFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  noteTextRef.current = noteText;
  noteDraftRef.current = noteDraft;

  const isNoteDirty = noteDraft !== noteText;

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("socratic:local-graph-pct");
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 18 && parsed <= 62) {
          setGraphHeightPct(parsed);
        }
      }
    } catch {
      // Ignore storage errors
    }
    return () => {
      if (savedFlashTimerRef.current) clearTimeout(savedFlashTimerRef.current);
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, []);

  const handleVerticalSplitDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handleEl = e.currentTarget;
    handleEl.setPointerCapture(e.pointerId);
    setIsDraggingVertical(true);

    const onMove = (ev: PointerEvent) => {
      const container = panelRootRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.height <= 0) return;
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      const clamped = Math.max(18, Math.min(62, Math.round(pct * 10) / 10));
      setGraphHeightPct(clamped);
    };

    const onUp = (ev: PointerEvent) => {
      handleEl.releasePointerCapture(ev.pointerId);
      setIsDraggingVertical(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      const container = panelRootRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        if (rect.height > 0) {
          const pct = Math.max(
            18,
            Math.min(62, Math.round((((ev.clientY - rect.top) / rect.height) * 100) * 10) / 10),
          );
          try {
            window.localStorage.setItem("socratic:local-graph-pct", String(pct));
          } catch {
            // Ignore storage errors
          }
        }
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, []);

  const refreshGraphAndConcepts = useCallback(async () => {
    if (!slug) return;
    setScanningConcepts(true);
    try {
      const [res, gr] = await Promise.all([
        scanPaperConcepts(slug).catch(() => null),
        fetchGraph().catch(() => null),
      ]);
      if (res) {
        setLinkedConcepts(res.linked_concepts || []);
        setSuggestions(res.suggestions || []);
      }
      if (gr) {
        setGraphNodes(gr.nodes || []);
        setGraphEdges(gr.edges || []);
      }
    } finally {
      setScanningConcepts(false);
    }
  }, [slug]);

  // Reset state when switching papers
  useEffect(() => {
    setNoteText("");
    setNoteDraft("");
    setRawMode(false);
    setNoteError(null);
    setLinkedConcepts([]);
    setSuggestions([]);
    setPreviewConcept(null);
  }, [paperRelPath]);

  // Auto-expand inline visuals when a new visual arrives
  useEffect(() => {
    if (visuals.length > 0) {
      setVisualsExpanded(true);
    }
  }, [visuals.length, activeVisualId]);

  // Apply instant note updates & live-refresh the Upper Local Graph (e.g. after PDF quote / stage change)
  useEffect(() => {
    if (latestNoteContent !== null) {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      setNoteText(latestNoteContent);
      setNoteDraft(latestNoteContent);
      setNoteSavedFlash(true);
      if (savedFlashTimerRef.current) clearTimeout(savedFlashTimerRef.current);
      savedFlashTimerRef.current = setTimeout(() => setNoteSavedFlash(false), 2000);
      void refreshGraphAndConcepts();
    }
  }, [latestNoteContent, noteRefreshSeq, refreshGraphAndConcepts]);

  // Load Markdown note initially or on refresh
  useEffect(() => {
    if (!paperRelPath) return;
    let active = true;
    setNoteLoading(true);
    setNoteError(null);

    fetchMarkdownNote(paperRelPath)
      .then((res) => {
        if (!active) return;
        const fresh = res.content ?? "";
        setNoteText(fresh);
        setNoteDraft(fresh);
      })
      .catch((e) => {
        if (active) {
          setNoteError(e instanceof Error ? e.message : "Failed to load note");
        }
      })
      .finally(() => {
        if (active) setNoteLoading(false);
      });

    return () => {
      active = false;
    };
  }, [paperRelPath, noteRefreshSeq]);

  // Real-time external note sync (picks up Antigravity / Obsidian / Syncthing edits within 2s without clobbering local typing)
  const noteSavingRef = useRef(false);
  useEffect(() => {
    noteSavingRef.current = noteSaving;
  }, [noteSaving]);

  useEffect(() => {
    if (!paperRelPath) return;
    let active = true;
    let inFlight = false;

    const syncExternal = async () => {
      if (!active || inFlight) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (noteSavingRef.current) return;
      if (noteDraftRef.current !== noteTextRef.current) return;

      inFlight = true;
      try {
        const res = await fetchMarkdownNote(paperRelPath);
        if (!active) return;
        const fresh = res.content ?? "";
        // Re-check dirty/saving state after async fetch so we never clobber edits started mid-request
        if (noteSavingRef.current || noteDraftRef.current !== noteTextRef.current) return;
        if (fresh !== noteTextRef.current) {
          setNoteText(fresh);
          setNoteDraft(fresh);
          void refreshGraphAndConcepts();
        }
      } catch {
        // Ignore transient background sync errors
      } finally {
        inFlight = false;
      }
    };

    const intervalId = window.setInterval(() => {
      void syncExternal();
    }, 2000);
    const onFocusOrVisible = () => {
      if (document.visibilityState === "visible") {
        void syncExternal();
      }
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [paperRelPath, refreshGraphAndConcepts]);

  // Automatically load/refresh Local Graph & concept scan on mount or when entering Socratic Dialogue
  useEffect(() => {
    if (!slug) return;
    if (paperStage === "socratic") {
      setShowGraphDrawer(true);
    }
    void refreshGraphAndConcepts();
  }, [paperStage, refreshGraphAndConcepts, slug]);

  const handleSaveNote = useCallback(
    async (overrideContent?: string) => {
      const contentToSave = overrideContent ?? noteDraftRef.current;
      if (!paperRelPath || contentToSave === noteTextRef.current) return;
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      setNoteSaving(true);
      setNoteError(null);
      try {
        await saveMarkdownNote(paperRelPath, contentToSave);
        setNoteText(contentToSave);
        setNoteSavedFlash(true);
        if (savedFlashTimerRef.current) clearTimeout(savedFlashTimerRef.current);
        savedFlashTimerRef.current = setTimeout(() => setNoteSavedFlash(false), 1800);
        // Live-expand Upper Local Graph whenever new [[wikilinks]] are written in Notes
        void refreshGraphAndConcepts();
      } catch (e) {
        setNoteError(e instanceof Error ? e.message : "Failed to save note");
      } finally {
        setNoteSaving(false);
      }
    },
    [paperRelPath, refreshGraphAndConcepts],
  );

  // Expose flush callback so Quote → Note / Stage / Concept updates never collide with unsaved edits
  useEffect(() => {
    if (!flushNoteSaveRef) return;
    flushNoteSaveRef.current = async () => {
      if (noteDraftRef.current !== noteTextRef.current) {
        await handleSaveNote(noteDraftRef.current);
      }
    };
    return () => {
      flushNoteSaveRef.current = null;
    };
  }, [flushNoteSaveRef, handleSaveNote]);

  // Auto-save to .md file right away (short 500ms debounce)
  useEffect(() => {
    if (!paperRelPath || !isNoteDirty) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void handleSaveNote(noteDraftRef.current);
    }, 500);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [handleSaveNote, isNoteDirty, noteDraft, paperRelPath]);

  // Cmd+S / Ctrl+S immediate save
  useEffect(() => {
    if (!paperRelPath) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveNote(noteDraftRef.current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSaveNote, paperRelPath]);

  const handleConfirmConcept = useCallback(
    async (name: string, kind: "concept" | "project" = "concept") => {
      const clean = name.trim();
      if (!clean || linkingConcept) return;
      setLinkingConcept(clean);
      try {
        if (noteDraftRef.current !== noteTextRef.current) {
          await handleSaveNote(noteDraftRef.current);
        }
        const res = await linkPaperConcept(slug, {
          concept: clean,
          kind,
          create_note: kind === "concept",
        });
        if (typeof res.content === "string") {
          setNoteText(res.content);
          setNoteDraft(res.content);
        }
        setCustomConcept("");
        await refreshGraphAndConcepts();
      } catch (e) {
        setNoteError(e instanceof Error ? e.message : "Failed to link concept");
      } finally {
        setLinkingConcept(null);
      }
    },
    [handleSaveNote, linkingConcept, refreshGraphAndConcepts, slug],
  );

  const handleRemoveConcept = useCallback(
    async (name: string) => {
      if (linkingConcept) return;
      setLinkingConcept(name);
      try {
        if (noteDraftRef.current !== noteTextRef.current) {
          await handleSaveNote(noteDraftRef.current);
        }
        const res = await unlinkPaperConcept(slug, name, "concept");
        if (typeof res.content === "string") {
          setNoteText(res.content);
          setNoteDraft(res.content);
        }
        await refreshGraphAndConcepts();
      } catch (e) {
        setNoteError(e instanceof Error ? e.message : "Failed to unlink concept");
      } finally {
        setLinkingConcept(null);
      }
    },
    [handleSaveNote, linkingConcept, refreshGraphAndConcepts, slug],
  );

  const handlePreviewConcept = useCallback(
    async (conceptName: string, explicitRelPath?: string) => {
      if (previewConcept?.name.toLowerCase() === conceptName.toLowerCase()) {
        setPreviewConcept(null);
        return;
      }
      const lc = conceptName.trim().toLowerCase();
      const matched = explicitRelPath
        ? { rel_path: explicitRelPath }
        : graphNodes.find(
            (n) =>
              n.rel_path &&
              (n.label.toLowerCase() === lc ||
                n.id.toLowerCase() === `concept:${lc}` ||
                n.rel_path.toLowerCase().endsWith(`/${lc}.md`)),
          );
      setShowGraphDrawer(true);
      if (!matched?.rel_path) {
        setPreviewConcept({
          name: conceptName,
          content: "",
          loading: false,
        });
        return;
      }
      setPreviewConcept({
        name: conceptName,
        relPath: matched.rel_path,
        content: "",
        loading: true,
      });
      try {
        const res = await fetchMarkdownNote(matched.rel_path);
        setPreviewConcept({
          name: conceptName,
          relPath: matched.rel_path,
          content: res.content || "",
          loading: false,
        });
      } catch {
        setPreviewConcept({
          name: conceptName,
          relPath: matched.rel_path,
          content: "(Could not load note)",
          loading: false,
        });
      }
    },
    [graphNodes, previewConcept?.name],
  );

  const handleSelectLocalGraphNode = useCallback(
    (node: GraphNode) => {
      if (node.kind === "paper" && node.slug && node.slug !== slug) {
        router.push(`/paper/${encodeURIComponent(node.slug)}`);
        return;
      }
      void handlePreviewConcept(node.label, node.rel_path);
    },
    [handlePreviewConcept, router, slug],
  );

  const handleNavigateWikilink = useCallback(
    (target: string) => {
      const normalized = target.trim().toLowerCase();
      const matchedProject = allProjects.find(
        (p) =>
          p.rel_path &&
          (p.id.toLowerCase() === normalized || p.title.toLowerCase() === normalized),
      );
      if (matchedProject?.rel_path) {
        router.push(`/note?path=${encodeURIComponent(matchedProject.rel_path)}`);
        return;
      }
      router.push(`/graph?focus=${encodeURIComponent(target)}`);
    },
    [allProjects, router],
  );

  return (
    <div
      ref={panelRootRef}
      style={{ "--local-graph-h": `${graphHeightPct}%` } as React.CSSProperties}
      className={`flex h-full min-h-0 min-w-0 flex-col ${
        isDraggingVertical ? "select-none cursor-row-resize" : ""
      }`}
    >
      {/* UPPER PANE: Live Local Graph (collapsible so Notes can use full height) */}
      {showLocalGraph && (
        <>
          <div
            className={`min-h-[130px] shrink-0 basis-[var(--local-graph-h)] ${
              isDraggingVertical ? "pointer-events-none" : ""
            }`}
          >
            <LocalPaperGraph
              slug={slug}
              paperTitle={paperTitle}
              nodes={graphNodes}
              edges={graphEdges}
              loading={scanningConcepts}
              onSelectConceptNode={handleSelectLocalGraphNode}
              onQuickAddConcept={(name) => handleConfirmConcept(name, "concept")}
              onRefresh={() => void refreshGraphAndConcepts()}
            />
          </div>

          {/* Draggable Horizontal Splitter Bar between Upper Local Graph & Lower Notes */}
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize Local Graph and Notes"
            title="Drag to resize · Double-click to reset"
            onPointerDown={handleVerticalSplitDown}
            onDoubleClick={() => {
              setGraphHeightPct(34);
              try {
                window.localStorage.setItem("socratic:local-graph-pct", "34");
              } catch {
                // Ignore
              }
            }}
            className="group flex h-2.5 shrink-0 cursor-row-resize items-center justify-center"
          >
            <div
              className={`h-1 w-12 rounded-full transition-colors ${
                isDraggingVertical
                  ? "bg-[#0D9488]"
                  : "bg-[#CBD5E1]/80 group-hover:bg-[#0D9488]"
              }`}
            />
          </div>
        </>
      )}

      {/* LOWER PANE: Unified Notes + Inline Visuals + Socratic Concept Confirmation */}
      <div
        className={`flex min-h-0 min-w-0 flex-1 flex-col rounded-2xl border bg-white p-3.5 sm:p-4 transition-all duration-300 ${
          visualHighlighted
            ? "border-[#0D9488] ring-2 ring-[#0D9488]/30"
            : "border-[#E2E8F0]"
        } ${isDraggingVertical ? "pointer-events-none" : ""}`}
      >
        {/* Notes Header */}
        <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2 border-b border-[#F1F5F9] pb-2">
          <div className="flex items-center gap-2">
            <span className="font-serif-editorial text-sm font-semibold text-[#0F172A]">
              Notes
            </span>
            {noteSaving || isNoteDirty ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#64748B]">
                <Loader2 className="h-3 w-3 animate-spin text-[#0D9488]" />
                Saving…
              </span>
            ) : noteSavedFlash ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#0D9488]">
                <Check className="h-3 w-3" />
                Saved
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={toggleLocalGraph}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                showLocalGraph
                  ? "border-[#99F6E4] bg-[#F0FDFA] text-[#0D9488]"
                  : "border-[#E2E8F0] bg-[#FAFAF8] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
              }`}
              title={showLocalGraph ? "Hide Local Graph" : "Show Local Graph"}
            >
              <Network className="h-3 w-3" />
              <span>{showLocalGraph ? "Hide Graph" : "Graph"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !showGraphDrawer;
                setShowGraphDrawer(next);
                if (next) void refreshGraphAndConcepts();
              }}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                showGraphDrawer || paperStage === "socratic"
                  ? "border-[#99F6E4] bg-[#F0FDFA] text-[#0D9488]"
                  : "border-[#E2E8F0] bg-[#FAFAF8] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]"
              }`}
              title="Linked concepts & Socratic concept scan"
            >
              <Network className="h-3 w-3" />
              <span>Concepts</span>
              {linkedConcepts.length > 0 && (
                <span className="rounded-full bg-white/80 px-1 text-[10px] font-semibold">
                  {linkedConcepts.length}
                </span>
              )}
            </button>

            {paperRelPath && (
              <button
                type="button"
                onClick={() => setRawMode((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium transition ${
                  rawMode
                    ? "border-[#1E3A5F] bg-[#1E3A5F] text-white"
                    : "border-[#E2E8F0] bg-[#FAFAF8] text-[#64748B] hover:border-[#CBD5E1] hover:text-[#0F172A]"
                }`}
                title={rawMode ? "Back to rendered notes" : "Edit raw Markdown"}
              >
                <Code2 className="h-3 w-3" />
                <span>Raw</span>
              </button>
            )}
          </div>
        </div>

        {noteError && (
          <div className="mb-2 shrink-0 break-words rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">
            {noteError}
          </div>
        )}

        {/* Scrollable Lower Notes Canvas */}
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pr-0.5 space-y-3">
          {/* Compact PDF Pins strip — only when Antigravity pushed pins */}
          {pointers.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#F1F5F9] bg-[#FAFAF8] px-2.5 py-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Pins
              </span>
              {pointers.map((ptr) => {
                const active = ptr.pin_id === activePinId;
                return (
                  <button
                    key={ptr.pin_id}
                    type="button"
                    onClick={() => onSelectPin(ptr)}
                    title={ptr.question}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                      active
                        ? "border-[#D95F38] bg-[#FFF7ED] text-[#D95F38]"
                        : "border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1]"
                    }`}
                  >
                    <Eye className="h-2.5 w-2.5" />
                    <span>p.{ptr.page}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Concepts & Socratic Concept Scan Drawer */}
          {(paperStage === "socratic" || showGraphDrawer) && (
            <section className="rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1E3A5F]">
                  <Network className="h-3.5 w-3.5 text-[#0D9488]" />
                  <span>
                    {paperStage === "socratic"
                      ? "Socratic Concept Scan · Confirm to expand graph"
                      : "Linked Concept Notes"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshGraphAndConcepts()}
                  disabled={scanningConcepts}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium text-[#64748B] transition hover:bg-white hover:text-[#0F172A] disabled:opacity-50"
                >
                  <RefreshCw className={`h-2.5 w-2.5 ${scanningConcepts ? "animate-spin" : ""}`} />
                  Scan
                </button>
              </div>

              {/* Linked Concepts */}
              {linkedConcepts.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {linkedConcepts.map((c) => {
                    const isPreviewing = previewConcept?.name.toLowerCase() === c.toLowerCase();
                    return (
                      <span
                        key={c}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                          isPreviewing
                            ? "border-[#0D9488] bg-[#0D9488] text-white"
                            : "border-[#99F6E4] bg-[#F0FDFA] text-[#0F766E]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => void handlePreviewConcept(c)}
                          className="hover:underline"
                          title="Preview concept note"
                        >
                          {c}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveConcept(c)}
                          disabled={linkingConcept !== null}
                          className={
                            isPreviewing
                              ? "text-white/80 hover:text-white"
                              : "text-[#0F766E]/60 hover:text-red-600"
                          }
                          title="Unlink concept"
                          aria-label={`Unlink ${c}`}
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[10px] text-[#94A3B8]">No concepts linked yet.</p>
              )}

              {/* Inline Concept Note Preview */}
              {previewConcept && (
                <div className="rounded-xl border border-[#CBD5E1] bg-white p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 border-b border-[#F1F5F9] pb-1.5">
                    <span className="truncate text-[11px] font-semibold text-[#0F172A]">
                      {previewConcept.name}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleNavigateWikilink(previewConcept.name)}
                        className="text-[10px] font-medium text-[#0D9488] hover:underline"
                      >
                        Open in Graph →
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewConcept(null)}
                        className="rounded p-0.5 text-[#94A3B8] hover:bg-slate-100 hover:text-[#475569]"
                        aria-label="Close preview"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  {previewConcept.loading ? (
                    <div className="flex items-center gap-1.5 py-2 text-[11px] text-[#64748B]">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Loading note…
                    </div>
                  ) : previewConcept.content.trim() ? (
                    <div className="max-h-44 overflow-y-auto pr-0.5">
                      <MarkdownViewer
                        content={previewConcept.content}
                        compact
                        onNavigateWikilink={handleNavigateWikilink}
                      />
                    </div>
                  ) : (
                    <p className="text-[11px] italic text-[#94A3B8]">
                      No concept note file yet.
                    </p>
                  )}
                </div>
              )}

              {/* Suggested concepts — 1-click confirm to expand Upper Local Graph live */}
              {suggestions.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] text-[#64748B]">
                    Suggested — click to confirm &amp; strengthen synapse:
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {suggestions.slice(0, 8).map((s) => (
                      <button
                        key={`${s.kind}-${s.name}`}
                        type="button"
                        disabled={linkingConcept !== null}
                        onClick={() => void handleConfirmConcept(s.name, s.kind)}
                        title={s.reason}
                        className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#CBD5E1] bg-white px-2 py-0.5 text-[10px] font-medium text-[#334155] transition hover:border-[#0D9488] hover:bg-[#F0FDFA] hover:text-[#0F766E] disabled:opacity-50"
                      >
                        {linkingConcept === s.name ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin text-[#0D9488]" />
                        ) : (
                          <Plus className="h-2.5 w-2.5 text-[#0D9488]" />
                        )}
                        <span>{s.name}</span>
                        {!s.exists_in_graph && (
                          <span className="text-[9px] text-[#94A3B8]">new</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick custom concept link input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (customConcept.trim()) {
                    void handleConfirmConcept(customConcept.trim(), "concept");
                  }
                }}
                className="flex items-center gap-1.5 pt-0.5"
              >
                <input
                  type="text"
                  value={customConcept}
                  onChange={(e) => setCustomConcept(e.target.value)}
                  placeholder="Link a concept to expand graph…"
                  className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] text-[#0F172A] placeholder:text-[#94A3B8] outline-none focus:border-[#0D9488]"
                />
                <button
                  type="submit"
                  disabled={!customConcept.trim() || linkingConcept !== null}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#0D9488] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-[#0F766E] disabled:opacity-45"
                >
                  <Plus className="h-3 w-3" />
                  Link
                </button>
              </form>
            </section>
          )}

          {/* Inline Visuals — part of Notes */}
          {visuals.length > 0 && (
            <section className="rounded-xl border border-[#E2E8F0] bg-[#FAFAF8]/70 p-2.5">
              <button
                type="button"
                onClick={() => setVisualsExpanded((v) => !v)}
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1E3A5F]">
                  <Sparkles className="h-3.5 w-3.5 text-[#0D9488]" />
                  Visuals ({visuals.length})
                </span>
                {visualsExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[#64748B]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[#64748B]" />
                )}
              </button>
              {visualsExpanded && (
                <div className="mt-2 flex min-h-[280px] flex-col">
                  <VisualBlackboard
                    slug={slug}
                    visuals={visuals}
                    activeVisualId={activeVisualId}
                    onSelectVisual={onSelectVisual}
                    onJumpToPage={onJumpToPage}
                  />
                </div>
              )}
            </section>
          )}

          {/* Live Notion-style Markdown Notes Editor */}
          {!paperRelPath ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-xs text-[#94A3B8]">
              <FileText className="h-5 w-5 text-[#CBD5E1]" />
              <p>No Markdown note linked for this paper yet.</p>
            </div>
          ) : noteLoading && !noteDraft ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading notes…
            </div>
          ) : rawMode ? (
            <textarea
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              spellCheck={false}
              placeholder="Write Markdown, LaTeX ($...$), or [[wikilinks]]…"
              className="font-mono-code min-h-[260px] w-full flex-1 resize-y rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-3 text-xs leading-relaxed text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15"
            />
          ) : (
            <LiveMarkdownEditor
              value={noteDraft}
              onChange={setNoteDraft}
              compact
              showFrontmatter={false}
              onNavigateWikilink={handleNavigateWikilink}
              onJumpToPage={onJumpToPage}
              placeholder="Click anywhere to write, or select PDF text and click Quote → Note…"
            />
          )}
        </div>
      </div>
    </div>
  );
}
