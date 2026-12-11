"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  appendPaperFigureQuote,
  appendPaperQuote,
  BACKEND_WS_BASE,
  fetchPaper,
  fetchProjects,
  fetchSpatialPaper,
  postCompanionInbox,
  preparePaper,
  updatePaperStage,
  type CompanionState,
  type CuratedAnchor,
  type PaperStage,
  type PaperSummary,
  type PdfPointer,
  type ProjectContext,
  type VisualItem,
} from "@/lib/studioApi";
import { PdfPointerViewer } from "@/components/PdfPointerViewer";
import { StudioSidePanel } from "@/components/StudioSidePanel";
import { useAntigravityBridge } from "@/lib/antigravityBridge";

const PAPER_STAGES: Array<{ id: PaperStage; label: string; shortLabel: string }> = [
  { id: "blank", label: "To-Read", shortLabel: "To-Read" },
  { id: "reading", label: "Reading", shortLabel: "Reading" },
  { id: "socratic", label: "Socratic Dialogue", shortLabel: "Socratic" },
  { id: "done", label: "Done", shortLabel: "Done" },
];

function statusToStage(raw?: string | null): PaperStage {
  const key = (raw || "").trim().toLowerCase();
  if (key === "reading") return "reading";
  if (key === "socratic") return "socratic";
  if (key === "done") return "done";
  return "blank";
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable='true']"));
}

export default function PaperStudioPage() {
  const params = useParams<{ slug: string }>();
  const slug = decodeURIComponent(params.slug || "");
  const { sendToChat } = useAntigravityBridge();

  const [paper, setPaper] = useState<PaperSummary | null>(null);
  const [projects, setProjects] = useState<ProjectContext[]>([]);
  const [curatedAnchors, setCuratedAnchors] = useState<CuratedAnchor[]>([]);
  const [pointers, setPointers] = useState<PdfPointer[]>([]);
  const [activePinId, setActivePinId] = useState<string | null>(null);
  const [pinScrollSeq, setPinScrollSeq] = useState(0);
  const [noteRefreshSeq, setNoteRefreshSeq] = useState(0);
  const [latestNoteContent, setLatestNoteContent] = useState<string | null>(null);
  const [cropMode, setCropMode] = useState(false);
  const [visuals, setVisuals] = useState<VisualItem[]>([]);
  const [activeVisualId, setActiveVisualId] = useState<string | null>(null);
  const [stage, setStage] = useState<PaperStage>("blank");
  const [stageSaving, setStageSaving] = useState(false);

  const [visualHighlighted, setVisualHighlighted] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Draggable horizontal split ratio (% width for PDF, persisted in localStorage)
  const [pdfWidthPct, setPdfWidthPct] = useState<number>(58);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushNoteSaveRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("socratic:split-pct");
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 30 && parsed <= 75) {
          setPdfWidthPct(parsed);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleSplitPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handleEl = e.currentTarget;
    handleEl.setPointerCapture(e.pointerId);
    setIsDraggingSplit(true);

    const onMove = (ev: PointerEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.max(30, Math.min(75, Math.round(pct * 10) / 10));
      setPdfWidthPct(clamped);
    };

    const onUp = (ev: PointerEvent) => {
      handleEl.releasePointerCapture(ev.pointerId);
      setIsDraggingSplit(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      const container = splitContainerRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        if (rect.width > 0) {
          const pct = Math.max(30, Math.min(75, Math.round((((ev.clientX - rect.left) / rect.width) * 100) * 10) / 10));
          try {
            window.localStorage.setItem("socratic:split-pct", String(pct));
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

  const handleResetSplit = useCallback(() => {
    setPdfWidthPct(58);
    try {
      window.localStorage.setItem("socratic:split-pct", "58");
    } catch {
      // Ignore storage errors
    }
  }, []);

  const triggerVisualHighlight = useCallback(() => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    setVisualHighlighted(true);
    highlightTimerRef.current = setTimeout(() => setVisualHighlighted(false), 1000);
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!slug) return;
    let active = true;
    Promise.all([
      fetchPaper(slug),
      fetchProjects(),
      preparePaper(slug),
      fetchSpatialPaper(slug),
    ])
      .then(([p, projList, , spatial]) => {
        if (!active) return;
        setPaper(p);
        setStage(statusToStage(p.status));
        setProjects(projList);
        setCuratedAnchors(spatial.curated_anchors || []);
      })
      .catch((e) => {
        if (active) setErr(e instanceof Error ? e.message : "Failed to load paper");
      });
    return () => {
      active = false;
    };
  }, [slug]);

  // Companion WebSocket (receives pins, inline visuals, and stage updates from Antigravity)
  useEffect(() => {
    if (!slug) return;
    let closedByUser = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      ws = new WebSocket(`${BACKEND_WS_BASE}/ws/companion/${encodeURIComponent(slug)}`);
      ws.onclose = () => {
        if (!closedByUser) {
          retryTimer = setTimeout(connect, 2000);
        }
      };
      ws.onmessage = (ev) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === "state_sync" && msg.state) {
          const st = msg.state as CompanionState;
          setPointers(st.pointers || []);
          setVisuals(st.visuals || []);
          if (st.stage && ["blank", "reading", "socratic", "done"].includes(st.stage)) {
            setStage(st.stage as PaperStage);
          }
          if (st.visuals?.length) {
            setActiveVisualId(st.visuals[st.visuals.length - 1].visual_id);
          }
          if (st.pointers?.length) {
            setActivePinId(st.pointers[st.pointers.length - 1].pin_id);
          }
        } else if (msg.type === "stage_update" && typeof msg.stage === "string") {
          if (["blank", "reading", "socratic", "done"].includes(msg.stage)) {
            setStage(msg.stage as PaperStage);
          }
        } else if (msg.type === "pdf_pointer") {
          const ptr = msg as unknown as PdfPointer;
          setPointers((prev) =>
            prev.some((x) => x.pin_id === ptr.pin_id) ? prev : [...prev, ptr],
          );
          setActivePinId(ptr.pin_id);
        } else if (msg.type === "visual_item") {
          const vis = msg as unknown as VisualItem;
          setVisuals((prev) => [...prev, vis]);
          setActiveVisualId(vis.visual_id);
          triggerVisualHighlight();
        }
      };
    };

    connect();
    return () => {
      closedByUser = true;
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
    };
  }, [slug, triggerVisualHighlight]);

  const jumpToPin = useCallback((ptr: PdfPointer) => {
    setActivePinId(ptr.pin_id);
    setPinScrollSeq((n) => n + 1);
  }, []);

  const jumpToPage = useCallback(
    (page: number) => {
      const existing = pointers.find((p) => p.page === page);
      if (existing) {
        jumpToPin(existing);
        return;
      }
      const temp: PdfPointer = {
        pin_id: `p.${page}`,
        page,
        box: { x: 0.08, y: 0.08, width: 0.84, height: 0.1 },
        rects: [{ x: 0.08, y: 0.08, width: 0.84, height: 0.1 }],
        matched_text: `Page ${page}`,
        question: `Visual reference on page ${page}`,
        pin_type: "highlight",
      };
      setPointers((prev) => [...prev, temp]);
      setActivePinId(temp.pin_id);
      setPinScrollSeq((n) => n + 1);
    },
    [jumpToPin, pointers],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('[data-studio-modal="true"]')) return;
      if (isEditableTarget(e.target)) return;

      if (e.key === "Escape") {
        if (cropMode) {
          e.preventDefault();
          setCropMode(false);
        }
        return;
      }

      if (e.key === "j" || e.key === "k") {
        if (pointers.length === 0) return;
        e.preventDefault();
        const curIdx = pointers.findIndex((p) => p.pin_id === activePinId);
        const nextIdx =
          e.key === "j"
            ? curIdx < 0
              ? 0
              : (curIdx + 1) % pointers.length
            : curIdx < 0
              ? pointers.length - 1
              : (curIdx - 1 + pointers.length) % pointers.length;
        jumpToPin(pointers[nextIdx]);
        return;
      }

      if (e.key === "c") {
        if (!paper?.has_pdf) return;
        e.preventDefault();
        setCropMode((prev) => !prev);
        return;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePinId, cropMode, jumpToPin, paper?.has_pdf, pointers]);

  const handleStageChange = useCallback(
    async (nextStage: PaperStage) => {
      if (stageSaving || nextStage === stage) return;
      setStage(nextStage);
      setStageSaving(true);
      try {
        if (flushNoteSaveRef.current) {
          await flushNoteSaveRef.current();
        }
        const res = await updatePaperStage(slug, nextStage);
        if (typeof res?.content === "string") {
          setLatestNoteContent(res.content);
        }
        setNoteRefreshSeq((n) => n + 1);
      } catch {
        // Keep UI responsive; next load will reconcile
      } finally {
        setStageSaving(false);
      }
    },
    [slug, stage, stageSaving],
  );

  const handleSendCropToAgent = useCallback(
    async (page: number, jpegBase64: string, note: string) => {
      const cleanNote = note.trim();
      await postCompanionInbox(slug, {
        kind: "crop",
        page,
        text: cleanNote || `Cropped figure p.${page}`,
        image_jpeg: jpegBase64,
      });
      const title = paper?.title || slug;
      const modeHint =
        stage === "socratic"
          ? " (Socratic dialogue stage)"
          : " (Reading stage — plain, simple explanation, no Socratic dialogue)";
      const msg = `Check my Home figure sketch in inbox for "${title}" (${slug}, p. ${page})${modeHint}${cleanNote ? `: ${cleanNote}` : ""}`;
      return await sendToChat(msg);
    },
    [paper?.title, sendToChat, slug, stage],
  );

  const handleAskSelection = useCallback(
    async (
      page: number,
      quote: string,
      question?: string,
      options?: { addToNotes?: boolean; includeVisual?: boolean },
    ) => {
      const cleanQuote = quote.trim();
      const cleanQuestion = (question ?? "").trim();
      await postCompanionInbox(slug, {
        kind: "selection",
        page,
        text: cleanQuestion ? `${cleanQuestion}\n\nQuote: "${cleanQuote}"` : cleanQuote,
      });
      const title = paper?.title || slug;
      const shortQuote =
        cleanQuote.length > 220 ? `${cleanQuote.slice(0, 217).trimEnd()}…` : cleanQuote;
      const fullQuoteContext = `Socratic Studio PDF selection from "${title}" (${slug}, p. ${page}, stage=${stage}):\n"${cleanQuote}"`;

      const extras: string[] = [];
      if (options?.addToNotes) {
        extras.push("Please add your answer directly to this paper's Markdown notes.");
      }
      if (options?.includeVisual) {
        extras.push("Please also render an interactive visual in Notes to illustrate this.");
      }
      const extraSuffix = extras.length > 0 ? `\n\n${extras.join(" ")}` : "";

      let msg: string;
      if (stage === "socratic") {
        msg = cleanQuestion
          ? `In "${title}" (${slug}, p. ${page}) — "${shortQuote}"\n\nQuestion: ${cleanQuestion}${extraSuffix}`
          : `Let's run a Socratic probe on this passage from "${title}" (${slug}, p. ${page}): "${shortQuote}"${extraSuffix}`;
      } else {
        msg = cleanQuestion
          ? `In "${title}" (${slug}, p. ${page}) — "${shortQuote}"\n\nQuestion (reading stage, plain simple help — no Socratic dialogue): ${cleanQuestion}${extraSuffix}`
          : `Explain this passage from "${title}" (${slug}, p. ${page}) in plain, simple terms (reading stage — no Socratic dialogue): "${shortQuote}"${extraSuffix}`;
      }
      return await sendToChat(msg, { context: fullQuoteContext });
    },
    [paper?.title, sendToChat, slug, stage],
  );

  const handleQuoteToNote = useCallback(
    async (page: number, text: string, comment: string) => {
      if (flushNoteSaveRef.current) {
        await flushNoteSaveRef.current();
      }
      const res = await appendPaperQuote(slug, { quote: text, page, note: comment });
      if (typeof res?.content === "string") {
        setLatestNoteContent(res.content);
      }
      setNoteRefreshSeq((n) => n + 1);
    },
    [slug],
  );

  const handleSaveCropToNote = useCallback(
    async (page: number, jpegBase64: string, comment: string) => {
      if (flushNoteSaveRef.current) {
        await flushNoteSaveRef.current();
      }
      const res = await appendPaperFigureQuote(slug, {
        imageJpeg: jpegBase64,
        page,
        note: comment,
      });
      if (typeof res?.content === "string") {
        setLatestNoteContent(res.content);
      }
      setNoteRefreshSeq((n) => n + 1);
    },
    [slug],
  );

  if (err) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          {err}
        </div>
      </div>
    );
  }

  if (!paper) {
    return (
      <div className="flex h-[75vh] items-center justify-center gap-2 text-xs text-[#64748B]">
        <Loader2 className="h-4 w-4 animate-spin" />
        Opening paper…
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-[calc(100vh-3.1rem)] max-w-[1600px] flex-col overflow-x-hidden px-3 py-2.5 sm:px-5">
      {/* Minimal 1-Line Header with Clickable 4-Stage Paper Progress Selector */}
      <div className="mb-2.5 flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-serif-editorial text-base font-semibold text-[#0F172A] sm:text-lg">
            {paper.title}
          </h1>
          <p className="truncate text-[11px] text-[#64748B]">
            {paper.firstAuthor}
            {paper.venue ? ` · ${paper.venue}` : ""}
            {paper.year ? ` ${paper.year}` : ""}
          </p>
        </div>

        {/* Interactive 4-Stage Paper Selector: Blank · Reading · Socratic Dialogue · Done */}
        <div
          className="inline-flex shrink-0 items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5 text-[11px]"
          role="radiogroup"
          aria-label="Paper reading stage"
        >
          {PAPER_STAGES.map((s) => {
            const isActive = s.id === stage;
            return (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={isActive}
                disabled={stageSaving}
                onClick={() => void handleStageChange(s.id)}
                title={
                  s.id === "reading"
                    ? "Reading — plain simple help (no Socratic dialogue)"
                    : s.id === "socratic"
                      ? "Socratic Dialogue — stress-test ideas & link graph concepts"
                      : s.label
                }
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 font-medium transition disabled:opacity-60 ${
                  isActive
                    ? s.id === "done"
                      ? "bg-[#0D9488] text-white shadow-sm"
                      : s.id === "socratic"
                        ? "bg-[#1E3A5F] text-white shadow-sm"
                        : "bg-white text-[#0F172A] shadow-sm"
                    : "text-[#64748B] hover:text-[#0F172A]"
                }`}
              >
                <span className="hidden sm:inline">{s.label}</span>
                <span className="sm:hidden">{s.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content: Always show PDF + Notes simultaneously with draggable horizontal splitter (>=680px) */}
      <div
        ref={splitContainerRef}
        style={{ "--pdf-split": `${pdfWidthPct}%` } as React.CSSProperties}
        className={`grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1.2fr)_minmax(0,1fr)] gap-3 min-[680px]:flex min-[680px]:flex-row min-[680px]:gap-0 ${
          isDraggingSplit ? "select-none cursor-col-resize" : ""
        }`}
      >
        {/* PDF Canvas */}
        <div
          className={`flex min-h-0 min-w-0 flex-col min-[680px]:shrink-0 min-[680px]:basis-[var(--pdf-split)] ${
            isDraggingSplit ? "pointer-events-none" : ""
          }`}
        >
          {paper.has_pdf ? (
            <PdfPointerViewer
              slug={slug}
              pdfUrl={`/api/studio/papers/${encodeURIComponent(slug)}/pdf`}
              pointers={pointers}
              activePinId={activePinId}
              pinScrollSeq={pinScrollSeq}
              curatedAnchors={curatedAnchors}
              cropMode={cropMode}
              onCropModeChange={setCropMode}
              onSelectPin={jumpToPin}
              onSendCropToAgent={handleSendCropToAgent}
              onSaveCropToNote={handleSaveCropToNote}
              onAskSelection={handleAskSelection}
              onQuoteToNote={handleQuoteToNote}
              projectNames={projects.map((p) => p.title)}
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-2xl border border-[#E2E8F0] bg-white p-8 text-xs text-[#64748B]">
              No local PDF linked for this paper yet.
            </div>
          )}
        </div>

        {/* Draggable Vertical Splitter Handle (>=680px) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize PDF and Notes panes"
          title="Drag to resize · Double-click to reset"
          onPointerDown={handleSplitPointerDown}
          onDoubleClick={handleResetSplit}
          className="group hidden min-[680px]:flex w-3 shrink-0 cursor-col-resize items-center justify-center"
        >
          <div
            className={`h-12 w-1 rounded-full transition-colors ${
              isDraggingSplit
                ? "bg-[#0D9488]"
                : "bg-[#CBD5E1]/80 group-hover:bg-[#0D9488]"
            }`}
          />
        </div>

        {/* Unified Notes Panel (Live Markdown + Inline Visuals + Graph Concepts) */}
        <div
          className={`flex min-h-0 min-w-0 flex-1 flex-col ${
            isDraggingSplit ? "pointer-events-none" : ""
          }`}
        >
          <StudioSidePanel
            slug={slug}
            paperTitle={paper.title}
            paperRelPath={paper.rel_path}
            paperStage={stage}
            noteRefreshSeq={noteRefreshSeq}
            latestNoteContent={latestNoteContent}
            flushNoteSaveRef={flushNoteSaveRef}
            visualHighlighted={visualHighlighted}
            pointers={pointers}
            activePinId={activePinId}
            visuals={visuals}
            activeVisualId={activeVisualId}
            allProjects={projects}
            onSelectVisual={setActiveVisualId}
            onSelectPin={jumpToPin}
            onJumpToPage={jumpToPage}
          />
        </div>
      </div>
    </div>
  );
}
