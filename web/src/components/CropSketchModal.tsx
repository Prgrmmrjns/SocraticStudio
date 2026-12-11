"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, BookmarkPlus, Loader2, Pen, Send, Trash2, Undo2, X } from "lucide-react";

type SketchTool = "pen" | "arrow";
type FigureNoteKind = "note" | "insight" | "question" | "critique" | "project";

const FIGURE_KINDS: Array<{ id: FigureNoteKind; label: string; active: string }> = [
  { id: "note", label: "Note", active: "bg-[#E0F2FE] text-[#0369A1] ring-1 ring-[#7DD3FC]" },
  { id: "insight", label: "Key Insight", active: "bg-[#FEF3C7] text-[#B45309] ring-1 ring-[#FCD34D]" },
  { id: "question", label: "Question", active: "bg-[#EDE9FE] text-[#6D28D9] ring-1 ring-[#C4B5FD]" },
  { id: "critique", label: "Critique", active: "bg-[#FFE4E6] text-[#BE123C] ring-1 ring-[#FDA4AF]" },
  { id: "project", label: "Project Idea", active: "bg-[#D1FAE5] text-[#047857] ring-1 ring-[#6EE7B7]" },
];

interface NormPoint {
  x: number;
  y: number;
}

type SketchStroke =
  | { kind: "pen"; points: NormPoint[]; color: string; width: number }
  | { kind: "arrow"; from: NormPoint; to: NormPoint; color: string; width: number };

export interface CropSketchResult {
  page: number;
  jpegBase64: string;
  note: string;
}

const CORAL = "#D95F38";
const BASE_STROKE_WIDTH = 3;

function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: SketchStroke,
  width: number,
  height: number,
  scale: number,
) {
  ctx.save();
  const lw = Math.max(1.5, stroke.width * scale);
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = lw;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (stroke.kind === "pen") {
    const pts = stroke.points;
    if (pts.length === 0) {
      ctx.restore();
      return;
    }
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x * width, pts[0].y * height, lw * 0.55, 0, Math.PI * 2);
      ctx.fill();
    } else if (pts.length === 2) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x * width, pts[0].y * height);
      ctx.lineTo(pts[1].x * width, pts[1].y * height);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0].x * width, pts[0].y * height);
      for (let i = 1; i < pts.length - 1; i++) {
        const cx = pts[i].x * width;
        const cy = pts[i].y * height;
        const mx = ((pts[i].x + pts[i + 1].x) / 2) * width;
        const my = ((pts[i].y + pts[i + 1].y) / 2) * height;
        ctx.quadraticCurveTo(cx, cy, mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x * width, last.y * height);
      ctx.stroke();
    }
  } else {
    const x1 = stroke.from.x * width;
    const y1 = stroke.from.y * height;
    const x2 = stroke.to.x * width;
    const y2 = stroke.to.y * height;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 2 * scale) {
      ctx.restore();
      return;
    }

    const angle = Math.atan2(dy, dx);
    const headLen = Math.min(Math.max(13 * scale, lw * 4.2), len * 0.48);
    const spread = Math.PI / 6.5;

    const shaftEndX = x2 - Math.cos(angle) * (headLen * 0.72);
    const shaftEndY = y2 - Math.sin(angle) * (headLen * 0.72);

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(shaftEndX, shaftEndY);
    ctx.stroke();

    const leftX = x2 - headLen * Math.cos(angle - spread);
    const leftY = y2 - headLen * Math.sin(angle - spread);
    const rightX = x2 - headLen * Math.cos(angle + spread);
    const rightY = y2 - headLen * Math.sin(angle + spread);
    const notchX = x2 - headLen * 0.78 * Math.cos(angle);
    const notchY = y2 - headLen * 0.78 * Math.sin(angle);

    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(leftX, leftY);
    ctx.lineTo(notchX, notchY);
    ctx.lineTo(rightX, rightY);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

export function CropSketchModal({
  page,
  initialJpegBase64,
  onCancel,
  onSend,
  onSaveToNote,
}: {
  page: number;
  initialJpegBase64: string;
  onCancel: () => void;
  onSend: (result: CropSketchResult) => Promise<void> | void;
  onSaveToNote?: (result: CropSketchResult) => Promise<void> | void;
}) {
  const [tool, setTool] = useState<SketchTool>("pen");
  const [strokes, setStrokes] = useState<SketchStroke[]>([]);
  const [draftStroke, setDraftStroke] = useState<SketchStroke | null>(null);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<FigureNoteKind>("note");
  const [busyAction, setBusyAction] = useState<"chat" | "note" | null>(null);
  const sending = busyAction !== null;
  const [error, setError] = useState<string | null>(null);
  const [imgNatural, setImgNatural] = useState<{ w: number; h: number } | null>(null);
  const [stageWidth, setStageWidth] = useState(460);
  const [viewportH, setViewportH] = useState(850);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const draftStrokeRef = useRef<SketchStroke | null>(null);

  // Load cropped base JPEG
  useEffect(() => {
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      imgRef.current = img;
      setImgNatural({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.onerror = () => {
      if (!cancelled) setError("Could not decode cropped region.");
    };
    img.src = `data:image/jpeg;base64,${initialJpegBase64}`;
    return () => {
      cancelled = true;
    };
  }, [initialJpegBase64]);

  // Measure available stage width & viewport height for responsive HiDPI fit
  useEffect(() => {
    const updateViewport = () => setViewportH(window.innerHeight);
    updateViewport();
    window.addEventListener("resize", updateViewport);
    const el = stageRef.current;
    if (!el) return () => window.removeEventListener("resize", updateViewport);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width || 460;
      setStageWidth((prev) => (Math.abs(w - prev) > 2 ? w : prev));
    });
    ro.observe(el);
    return () => {
      window.removeEventListener("resize", updateViewport);
      ro.disconnect();
    };
  }, []);

  const displaySize = (() => {
    if (!imgNatural || imgNatural.w <= 0 || imgNatural.h <= 0) {
      return { w: 0, h: 0 };
    }
    const availW = Math.max(220, stageWidth - 24);
    const availH = Math.max(180, Math.min(viewportH * 0.5, 480));
    const scale = Math.min(availW / imgNatural.w, availH / imgNatural.h, 1.85);
    return {
      w: Math.max(1, Math.round(imgNatural.w * scale)),
      h: Math.max(1, Math.round(imgNatural.h * scale)),
    };
  })();

  // Redraw HiDPI canvas whenever base image, size, or strokes change
  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || displaySize.w === 0 || displaySize.h === 0) return;

    const dpr = window.devicePixelRatio || 1;
    const backingW = Math.round(displaySize.w * dpr);
    const backingH = Math.round(displaySize.h * dpr);
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }
    canvas.style.width = `${displaySize.w}px`;
    canvas.style.height = `${displaySize.h}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, displaySize.w, displaySize.h);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, displaySize.w, displaySize.h);
    ctx.drawImage(img, 0, 0, displaySize.w, displaySize.h);

    for (const s of strokes) {
      drawStroke(ctx, s, displaySize.w, displaySize.h, 1);
    }
    if (draftStroke) {
      drawStroke(ctx, draftStroke, displaySize.w, displaySize.h, 1);
    }
  }, [displaySize.w, displaySize.h, imgNatural, strokes, draftStroke]);

  const handleUndo = useCallback(() => {
    setStrokes((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
  }, []);

  const handleClear = useCallback(() => {
    setStrokes([]);
    setDraftStroke(null);
    draftStrokeRef.current = null;
  }, []);

  // Keyboard: Esc to close, Cmd/Ctrl+Z to undo stroke when not typing in note input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!sending) onCancel();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        const target = e.target as HTMLElement | null;
        if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [handleUndo, onCancel, sending]);

  const getNormPoint = (e: React.PointerEvent<HTMLCanvasElement>): NormPoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0;
    const y = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0;
    return {
      x: Math.max(0, Math.min(1, x)),
      y: Math.max(0, Math.min(1, y)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (activePointerIdRef.current !== null || sending) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;

    const pt = getNormPoint(e);
    const next: SketchStroke =
      tool === "pen"
        ? { kind: "pen", points: [pt], color: CORAL, width: BASE_STROKE_WIDTH }
        : { kind: "arrow", from: pt, to: pt, color: CORAL, width: BASE_STROKE_WIDTH };
    draftStrokeRef.current = next;
    setDraftStroke(next);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const current = draftStrokeRef.current;
    if (!current) return;

    e.preventDefault();
    const pt = getNormPoint(e);

    if (current.kind === "pen") {
      const last = current.points[current.points.length - 1];
      const dist = Math.hypot(
        (pt.x - last.x) * displaySize.w,
        (pt.y - last.y) * displaySize.h,
      );
      if (dist < 1.5) return;
      const updated: SketchStroke = {
        ...current,
        points: [...current.points, pt],
      };
      draftStrokeRef.current = updated;
      setDraftStroke(updated);
    } else {
      const updated: SketchStroke = {
        ...current,
        to: pt,
      };
      draftStrokeRef.current = updated;
      setDraftStroke(updated);
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>, commit: boolean) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    activePointerIdRef.current = null;

    const current = draftStrokeRef.current;
    draftStrokeRef.current = null;
    setDraftStroke(null);

    if (!commit || !current) return;

    if (current.kind === "arrow") {
      const len = Math.hypot(
        (current.to.x - current.from.x) * displaySize.w,
        (current.to.y - current.from.y) * displaySize.h,
      );
      if (len < 4) return;
    }
    setStrokes((prev) => [...prev, current]);
  };

  const exportFlattenedJpeg = useCallback((): string => {
    const img = imgRef.current;
    if (!img) throw new Error("Figure image not ready");
    const offscreen = document.createElement("canvas");
    offscreen.width = img.naturalWidth;
    offscreen.height = img.naturalHeight;
    const ctx = offscreen.getContext("2d");
    if (!ctx) throw new Error("Canvas export unavailable");

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, offscreen.width, offscreen.height);
    ctx.drawImage(img, 0, 0, offscreen.width, offscreen.height);

    const exportScale = displaySize.w > 0 ? offscreen.width / displaySize.w : 1;
    for (const s of strokes) {
      drawStroke(ctx, s, offscreen.width, offscreen.height, exportScale);
    }

    const dataUrl = offscreen.toDataURL("image/jpeg", 0.9);
    return dataUrl.replace(/^data:image\/jpeg;base64,/, "");
  }, [displaySize.w, strokes]);

  const handleSend = useCallback(async () => {
    if (!imgRef.current || sending) return;
    setBusyAction("chat");
    setError(null);
    try {
      const jpegBase64 = exportFlattenedJpeg();
      await onSend({ page, jpegBase64, note: note.trim() });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to send sketch");
      setBusyAction(null);
    }
  }, [exportFlattenedJpeg, note, onSend, page, sending]);

  const handleSaveToNote = useCallback(async () => {
    if (!imgRef.current || sending || !onSaveToNote) return;
    setBusyAction("note");
    setError(null);
    try {
      const jpegBase64 = exportFlattenedJpeg();
      const trimmed = note.trim();
      let formatted = trimmed;
      if (trimmed) {
        if (noteKind === "insight") formatted = `**Insight:** ${trimmed}`;
        else if (noteKind === "question") formatted = `**Question:** ${trimmed}`;
        else if (noteKind === "critique") formatted = `**Critique:** ${trimmed}`;
        else if (noteKind === "project") formatted = `**Project Idea:** ${trimmed}`;
      } else if (noteKind !== "note") {
        const label = FIGURE_KINDS.find((k) => k.id === noteKind)?.label || "Note";
        formatted = `**${label}:** Figure from p. ${page}`;
      }
      await onSaveToNote({ page, jpegBase64, note: formatted });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save figure to note");
      setBusyAction(null);
    }
  }, [exportFlattenedJpeg, note, noteKind, onSaveToNote, page, sending]);

  return (
    <div
      data-studio-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sending) onCancel();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-2.5 sm:p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[92vh] w-[95vw] max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl">
        {/* Compact Apple-clean Toolbar */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E2E8F0] bg-white px-3 py-2.5 sm:px-4 whitespace-nowrap">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-mono-code rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-semibold text-[#1E3A5F]">
              p.{page}
            </span>
            <span className="hidden sm:inline text-xs font-medium text-[#64748B]">
              Figure capture
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Pen | Arrow segmented toggle */}
            <div
              className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5"
              role="group"
              aria-label="Drawing tool"
            >
              <button
                type="button"
                onClick={() => setTool("pen")}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  tool === "pen"
                    ? "bg-white text-[#D95F38] shadow-sm"
                    : "text-[#64748B] hover:text-[#0F172A]"
                }`}
                title="Freehand coral pen"
              >
                <Pen className="h-3 w-3" />
                Pen
              </button>
              <button
                type="button"
                onClick={() => setTool("arrow")}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  tool === "arrow"
                    ? "bg-white text-[#D95F38] shadow-sm"
                    : "text-[#64748B] hover:text-[#0F172A]"
                }`}
                title="Click-drag coral arrow"
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
                Arrow
              </button>
            </div>

            <div className="h-4 w-px bg-[#E2E8F0]" />

            <button
              type="button"
              onClick={handleUndo}
              disabled={strokes.length === 0 || sending}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#475569] transition hover:bg-slate-100 disabled:opacity-35 disabled:hover:bg-transparent"
              title="Undo last stroke"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span className="hidden min-[440px]:inline">Undo</span>
            </button>
            <button
              type="button"
              onClick={handleClear}
              disabled={strokes.length === 0 || sending}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#475569] transition hover:bg-slate-100 hover:text-[#D95F38] disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[#475569]"
              title="Clear all strokes"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden min-[440px]:inline">Clear</span>
            </button>

            <button
              type="button"
              onClick={() => !sending && onCancel()}
              className="ml-0.5 rounded-full p-1 text-[#64748B] transition hover:bg-slate-100 hover:text-[#0F172A]"
              aria-label="Close sketch modal"
              title="Close (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Interactive HiDPI Canvas Stage */}
        <div
          ref={stageRef}
          className="flex min-h-[200px] flex-1 items-center justify-center overflow-auto bg-[#FAFAF8] p-3"
        >
          {!imgNatural && !error ? (
            <div className="flex items-center gap-2 text-xs text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Preparing figure…
            </div>
          ) : imgNatural ? (
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={(e) => finishPointer(e, true)}
              onPointerCancel={(e) => finishPointer(e, false)}
              style={{ touchAction: "none" }}
              className="block cursor-crosshair select-none rounded-xl bg-white shadow-sm ring-1 ring-[#E2E8F0]"
            />
          ) : null}
        </div>

        {/* Note Input + Actions */}
        <div className="shrink-0 space-y-2.5 border-t border-[#E2E8F0] bg-white px-3.5 py-3 sm:px-4">
          {error && (
            <div className="rounded-lg bg-red-50 px-3 py-1.5 text-[11px] text-red-700">
              {error}
            </div>
          )}

          {onSaveToNote && (
            <div className="flex flex-wrap items-center gap-1">
              {FIGURE_KINDS.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => setNoteKind(k.id)}
                  className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium transition ${
                    noteKind === k.id
                      ? k.active
                      : "bg-[#F1F5F9] text-[#64748B] hover:bg-[#E2E8F0] hover:text-[#334155]"
                  }`}
                >
                  {k.label}
                </button>
              ))}
            </div>
          )}

          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !sending && imgNatural) {
                e.preventDefault();
                if (onSaveToNote && (e.metaKey || e.ctrlKey)) {
                  void handleSaveToNote();
                } else {
                  void handleSend();
                }
              }
            }}
            placeholder="Add a comment for Notes or ask a question in Chat (optional)…"
            className="w-full rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15"
          />

          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] text-[#94A3B8]">
              {strokes.length > 0
                ? `${strokes.length} mark${strokes.length === 1 ? "" : "s"} baked into image`
                : "Annotate with pen/arrow · save to Notes or send to Chat"}
            </span>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onCancel}
                disabled={sending}
                className="rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] transition hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              {onSaveToNote && (
                <button
                  type="button"
                  onClick={() => void handleSaveToNote()}
                  disabled={sending || !imgNatural}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#F59E0B]/40 bg-[#FFFBEB] px-3.5 py-1.5 text-xs font-semibold text-[#B45309] shadow-sm transition hover:bg-[#FEF3C7] disabled:opacity-50"
                  title="Save cropped figure & comment into # Notes"
                >
                  {busyAction === "note" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BookmarkPlus className="h-3.5 w-3.5" />
                  )}
                  Add to Notes
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={sending || !imgNatural}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0D9488] px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0F766E] disabled:opacity-50"
              >
                {busyAction === "chat" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Send to Chat
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
