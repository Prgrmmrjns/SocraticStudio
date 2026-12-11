"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Crop,
  Eye,
  Layers,
  Loader2,
  Quote,
  RotateCw,
  Send,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
  TextLayer,
} from "pdfjs-dist";
import {
  cropPdfRegion,
  getExportPdfUrl,
  type CuratedAnchor,
  type PdfPointer,
  type RectNorm,
} from "@/lib/studioApi";
import type { ChatDeliveryResult } from "@/lib/antigravityBridge";
import { CropSketchModal, type CropSketchResult } from "./CropSketchModal";

type PdfjsTextLayerCtor = typeof import("pdfjs-dist").TextLayer;

interface PageSize {
  width: number;
  height: number;
}

interface SelectionPopoverState {
  page: number;
  text: string;
  box: RectNorm;
  rects: RectNorm[];
  anchorX: number;
  anchorTop: number;
  anchorBottom: number;
}

const DEFAULT_PAGE_SIZE: PageSize = { width: 612, height: 792 };
const MIN_CONTAINER_WIDTH = 120;
const RESIZE_DEBOUNCE_MS = 120;
const RESIZE_DELTA_THRESHOLD = 12;

function roundNorm(n: number): number {
  return Math.round(Math.max(0, Math.min(1, n)) * 10000) / 10000;
}

function mergeSelectionRects(rawRects: RectNorm[]): RectNorm[] {
  if (rawRects.length <= 1) {
    return rawRects.map((r) => ({
      x: roundNorm(r.x),
      y: roundNorm(r.y),
      width: roundNorm(r.width),
      height: roundNorm(r.height),
    }));
  }

  const sorted = [...rawRects].sort((a, b) => {
    const lineTol = Math.max(a.height, b.height) * 0.55;
    if (Math.abs(a.y - b.y) > lineTol) return a.y - b.y;
    return a.x - b.x;
  });

  const merged: RectNorm[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const maxH = Math.max(prev.height, r.height);
      const prevBottom = prev.y + prev.height;
      const curBottom = r.y + r.height;
      const sameLine =
        Math.abs(prev.y - r.y) <= maxH * 0.55 && Math.abs(prevBottom - curBottom) <= maxH * 0.55;
      const closeHorizontally = r.x <= prev.x + prev.width + 0.025;
      if (sameLine && closeHorizontally) {
        const minX = Math.min(prev.x, r.x);
        const minY = Math.min(prev.y, r.y);
        const maxX = Math.max(prev.x + prev.width, r.x + r.width);
        const maxY = Math.max(prevBottom, curBottom);
        prev.x = minX;
        prev.y = minY;
        prev.width = maxX - minX;
        prev.height = maxY - minY;
        continue;
      }
    }
    merged.push({ ...r });
  }

  return merged.map((r) => ({
    x: roundNorm(r.x),
    y: roundNorm(r.y),
    width: roundNorm(r.width),
    height: roundNorm(r.height),
  }));
}

function unionRects(rects: RectNorm[]): RectNorm {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return {
    x: roundNorm(minX),
    y: roundNorm(minY),
    width: roundNorm(Math.max(0.005, maxX - minX)),
    height: roundNorm(Math.max(0.005, maxY - minY)),
  };
}

interface PdfPageCanvasProps {
  doc: PDFDocumentProxy;
  docKey: number;
  textLayerCtor: PdfjsTextLayerCtor | null;
  pageNumber: number;
  shouldRender: boolean;
  canRender: boolean;
  cropMode: boolean;
  fitMode: boolean;
  availW: number;
  manualScale: number;
  onPageSizeMeasured: (pageNumber: number, size: PageSize) => void;
}

const PdfPageCanvas = memo(function PdfPageCanvas({
  doc,
  docKey,
  textLayerCtor,
  pageNumber,
  shouldRender,
  canRender,
  cropMode,
  fitMode,
  availW,
  manualScale,
  onPageSizeMeasured,
}: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const activeTaskRef = useRef<RenderTask | null>(null);
  const activeTextLayerRef = useRef<TextLayer | null>(null);
  const serialChainRef = useRef<Promise<void>>(Promise.resolve());
  const renderedKeyRef = useRef<string | null>(null);
  const measuredBaseWidthRef = useRef<number | null>(null);
  const desiredJobIdRef = useRef(0);
  const lastRetryTickRef = useRef(0);

  const [hasRenderedOnce, setHasRenderedOnce] = useState(false);
  const [isRendering, setIsRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const cancelActiveTextLayer = useCallback(() => {
    const activeTl = activeTextLayerRef.current;
    if (activeTl) {
      activeTextLayerRef.current = null;
      try {
        activeTl.cancel();
      } catch {
        // Ignore TextLayer cancellation errors
      }
    }
  }, []);

  // Reset per-document caches when a new PDF document loads
  useEffect(() => {
    cancelActiveTextLayer();
    textLayerRef.current?.replaceChildren();
    renderedKeyRef.current = null;
    measuredBaseWidthRef.current = null;
    setHasRenderedOnce(false);
    setRenderError(null);
  }, [cancelActiveTextLayer, docKey]);

  // Ensure any in-flight render task & text layer are cancelled on unmount
  useEffect(() => {
    return () => {
      desiredJobIdRef.current += 1;
      cancelActiveTextLayer();
      const active = activeTaskRef.current;
      if (active) {
        try {
          active.cancel();
        } catch {
          // Ignore cancellation errors during unmount
        }
      }
    };
  }, [cancelActiveTextLayer]);

  useEffect(() => {
    if (!shouldRender || !canRender || availW < MIN_CONTAINER_WIDTH) {
      // Cancel any in-flight render for an off-screen page, but preserve already-rendered canvases
      if (activeTaskRef.current || activeTextLayerRef.current) {
        desiredJobIdRef.current += 1;
        cancelActiveTextLayer();
        try {
          activeTaskRef.current?.cancel();
        } catch {
          // Ignore cancellation errors
        }
      }
      setIsRendering(false);
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (measuredBaseWidthRef.current !== null && retryTick === lastRetryTickRef.current) {
      const prelimScale = fitMode ? availW / measuredBaseWidthRef.current : manualScale;
      const prelimKey = `${docKey}:${prelimScale.toFixed(3)}@${dpr.toFixed(2)}`;
      if (renderedKeyRef.current === prelimKey) {
        return;
      }
    }

    const jobId = ++desiredJobIdRef.current;

    // Immediately cancel any active task so the serialized queue drains promptly
    cancelActiveTextLayer();
    if (activeTaskRef.current) {
      try {
        activeTaskRef.current.cancel();
      } catch {
        // Ignore cancellation errors
      }
    }

    const run = async () => {
      if (desiredJobIdRef.current !== jobId) return;

      const canvas = canvasRef.current;
      if (!canvas) return;

      // Strictly await any lingering render task before touching the canvas
      cancelActiveTextLayer();
      if (activeTaskRef.current) {
        const prevTask = activeTaskRef.current;
        try {
          prevTask.cancel();
        } catch {
          // Ignore
        }
        await prevTask.promise.catch(() => {});
        if (activeTaskRef.current === prevTask) {
          activeTaskRef.current = null;
        }
      }

      if (desiredJobIdRef.current !== jobId) return;

      setRenderError(null);
      setIsRendering(true);

      let page: PDFPageProxy;
      try {
        page = await doc.getPage(pageNumber);
      } catch {
        if (desiredJobIdRef.current === jobId) {
          setRenderError("Could not load page");
          setIsRendering(false);
        }
        return;
      }

      if (desiredJobIdRef.current !== jobId) return;

      const baseVp = page.getViewport({ scale: 1 });
      measuredBaseWidthRef.current = baseVp.width;
      onPageSizeMeasured(pageNumber, { width: baseVp.width, height: baseVp.height });

      const effectiveScale = fitMode ? availW / baseVp.width : manualScale;
      const outputScale = Math.min(window.devicePixelRatio || 1, 2);
      const targetKey = `${docKey}:${effectiveScale.toFixed(3)}@${outputScale.toFixed(2)}`;

      if (renderedKeyRef.current === targetKey && retryTick === lastRetryTickRef.current) {
        setIsRendering(false);
        setRenderError(null);
        return;
      }

      const viewport = page.getViewport({ scale: effectiveScale });
      const cssW = Math.max(1, Math.floor(viewport.width));
      const cssH = Math.max(1, Math.floor(viewport.height));

      // Invalidate cached key right before mutating the canvas so a cancelled re-render cannot spoof a cache hit
      renderedKeyRef.current = null;
      canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
      canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;

      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) {
        if (desiredJobIdRef.current === jobId) {
          setRenderError("Canvas unavailable");
          setIsRendering(false);
        }
        return;
      }

      // Paint a clean white background while preserving identity CTM for PDF.js v4
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.restore();

      if (desiredJobIdRef.current !== jobId) return;

      const transform =
        outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;
      const task = page.render({ canvasContext: ctx, viewport, transform });
      activeTaskRef.current = task;

      try {
        await task.promise;
        if (activeTaskRef.current === task) {
          activeTaskRef.current = null;
        }
        if (desiredJobIdRef.current !== jobId) return;

        // Reveal crisp canvas immediately while transparent text layer mounts
        setHasRenderedOnce(true);
        setIsRendering(false);
        setRenderError(null);

        const textLayerEl = textLayerRef.current;
        if (textLayerEl && textLayerCtor) {
          let textLayer: TextLayer | null = null;
          try {
            const textContent = await page.getTextContent();
            if (desiredJobIdRef.current !== jobId) return;

            textLayerEl.replaceChildren();
            textLayerEl.style.setProperty("--scale-factor", String(viewport.scale));
            textLayerEl.style.setProperty("--total-scale-factor", String(viewport.scale));

            textLayer = new textLayerCtor({
              textContentSource: textContent,
              container: textLayerEl,
              viewport,
            });
            activeTextLayerRef.current = textLayer;
            await textLayer.render();
            if (activeTextLayerRef.current === textLayer) {
              activeTextLayerRef.current = null;
            }
          } catch (tlErr: unknown) {
            if (textLayer && activeTextLayerRef.current === textLayer) {
              activeTextLayerRef.current = null;
            }
            const tlErrName =
              tlErr && typeof tlErr === "object" && "name" in tlErr
                ? String((tlErr as { name?: unknown }).name)
                : "";
            if (tlErrName === "AbortException" || desiredJobIdRef.current !== jobId) {
              return;
            }
            // Non-fatal text layer failure: preserve rendered canvas
          }
        }

        if (desiredJobIdRef.current === jobId) {
          renderedKeyRef.current = targetKey;
          lastRetryTickRef.current = retryTick;
        }
      } catch (err: unknown) {
        if (activeTaskRef.current === task) {
          activeTaskRef.current = null;
        }
        const errName =
          err && typeof err === "object" && "name" in err
            ? String((err as { name?: unknown }).name)
            : "";
        if (errName === "RenderingCancelledException" || desiredJobIdRef.current !== jobId) {
          return;
        }
        setRenderError("Could not render page");
        setIsRendering(false);
      }
    };

    serialChainRef.current = serialChainRef.current.catch(() => {}).then(run);

    return () => {
      desiredJobIdRef.current += 1;
      cancelActiveTextLayer();
      const active = activeTaskRef.current;
      if (active) {
        try {
          active.cancel();
        } catch {
          // Ignore cancellation errors
        }
      }
    };
  }, [
    availW,
    canRender,
    cancelActiveTextLayer,
    doc,
    docKey,
    fitMode,
    manualScale,
    onPageSizeMeasured,
    pageNumber,
    retryTick,
    shouldRender,
    textLayerCtor,
  ]);

  return (
    <>
      <canvas ref={canvasRef} className="block" />
      <div
        ref={textLayerRef}
        className={`socratic-pdf-text-layer ${cropMode ? "pointer-events-none select-none" : ""}`}
      />

      {!hasRenderedOnce && !renderError && isRendering && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-white/80">
          <Loader2 className="h-4 w-4 animate-spin text-[#94A3B8]" />
        </div>
      )}

      {renderError && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-white/95 p-4 text-center">
          <span className="text-[11px] font-medium text-[#64748B]">
            Page {pageNumber} failed to render
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              renderedKeyRef.current = null;
              setRenderError(null);
              setRetryTick((t) => t + 1);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-1 text-[11px] font-medium text-[#1E3A5F] transition hover:bg-slate-100"
          >
            <RotateCw className="h-3 w-3" />
            Retry
          </button>
        </div>
      )}
    </>
  );
});

export function PdfPointerViewer({
  slug,
  pdfUrl,
  pointers,
  activePinId,
  pinScrollSeq = 0,
  curatedAnchors,
  cropMode: controlledCropMode,
  onCropModeChange,
  onSelectPin,
  onSendCropToAgent,
  onSaveCropToNote,
  onAskSelection,
  onQuoteToNote,
  projectNames = [],
}: {
  slug: string;
  pdfUrl: string;
  pointers: PdfPointer[];
  activePinId: string | null;
  pinScrollSeq?: number;
  curatedAnchors: CuratedAnchor[];
  cropMode?: boolean;
  onCropModeChange?: (next: boolean) => void;
  onSelectPin: (ptr: PdfPointer) => void;
  onSendCropToAgent: (
    page: number,
    jpegBase64: string,
    note: string,
  ) => Promise<ChatDeliveryResult | void> | ChatDeliveryResult | void;
  onSaveCropToNote?: (
    page: number,
    jpegBase64: string,
    note: string,
  ) => Promise<void> | void;
  onAskSelection?: (
    page: number,
    text: string,
    question?: string,
    options?: { addToNotes?: boolean; includeVisual?: boolean },
  ) => Promise<ChatDeliveryResult | void> | ChatDeliveryResult | void;
  onQuoteToNote?: (page: number, text: string, comment: string) => Promise<void> | void;
  projectNames?: string[];
}) {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [textLayerCtor, setTextLayerCtor] = useState<PdfjsTextLayerCtor | null>(null);
  const [docKey, setDocKey] = useState(0);
  const [numPages, setNumPages] = useState(0);
  const [defaultPageSize, setDefaultPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  const [pageSizes, setPageSizes] = useState<Record<number, PageSize>>({});
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1, 2, 3]));
  const [currentPage, setCurrentPage] = useState(1);

  const [fitMode, setFitMode] = useState(true);
  const [manualScale, setManualScale] = useState(1.1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [showCurated, setShowCurated] = useState(false);
  const [internalCropMode, setInternalCropMode] = useState(false);
  const [croppingPage, setCroppingPage] = useState<number | null>(null);
  const [pendingCrop, setPendingCrop] = useState<{ page: number; jpegBase64: string } | null>(
    null,
  );
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);
  const [dismissedPinId, setDismissedPinId] = useState<string | null>(null);
  const [dragBox, setDragBox] = useState<{
    page: number;
    pointerId: number;
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const [selectionPopover, setSelectionPopover] = useState<SelectionPopoverState | null>(null);
  const [composerMode, setComposerMode] = useState<"ask" | "quote" | null>(null);
  const [askQuestion, setAskQuestion] = useState("");
  const [askAddToNotes, setAskAddToNotes] = useState(false);
  const [askIncludeVisual, setAskIncludeVisual] = useState(false);
  const [quoteComment, setQuoteComment] = useState("");
  const [quoteKind, setQuoteKind] = useState<"comment" | "question" | "project" | "critique">(
    "comment",
  );
  const [quoteProject, setQuoteProject] = useState("");
  const [selectionActionBusy, setSelectionActionBusy] = useState<"ask" | "quote" | null>(null);
  const [popoverCoords, setPopoverCoords] = useState<{ left: number; top: number } | null>(null);

  const cropMode = controlledCropMode ?? internalCropMode;
  const setCropMode = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      const resolved = typeof next === "function" ? next(cropMode) : next;
      if (onCropModeChange) {
        onCropModeChange(resolved);
      } else {
        setInternalCropMode(resolved);
      }
    },
    [cropMode, onCropModeChange],
  );

  const viewerRootRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const askInputRef = useRef<HTMLInputElement | null>(null);
  const quoteInputRef = useRef<HTMLInputElement | null>(null);
  const pageContainerRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const pinMarkerRefs = useRef<Record<string, HTMLElement | null>>({});
  const defaultPageSizeRef = useRef<PageSize>(DEFAULT_PAGE_SIZE);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectionRafRef = useRef<number | null>(null);

  defaultPageSizeRef.current = defaultPageSize;

  const showToast = useCallback((text: string, tone: "ok" | "error" = "ok") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ text, tone });
    toastTimerRef.current = setTimeout(() => setToast(null), 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (selectionRafRef.current !== null) window.cancelAnimationFrame(selectionRafRef.current);
    };
  }, []);

  const closeSelectionPopover = useCallback((clearNativeSelection = false) => {
    setSelectionPopover(null);
    setComposerMode(null);
    setAskQuestion("");
    setQuoteComment("");
    if (clearNativeSelection) {
      window.getSelection()?.removeAllRanges();
    }
  }, []);

  // Reset inline composer whenever the popover is dismissed
  useEffect(() => {
    if (!selectionPopover) {
      setComposerMode(null);
      setAskQuestion("");
      setQuoteComment("");
    }
  }, [selectionPopover]);

  // Auto-focus inline composer when opened
  useEffect(() => {
    if (!composerMode) return;
    const raf = window.requestAnimationFrame(() => {
      if (composerMode === "ask") {
        askInputRef.current?.focus();
      } else {
        quoteInputRef.current?.focus();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [composerMode]);

  // Dismiss stale selection popover whenever zoom level or document changes
  useEffect(() => {
    closeSelectionPopover(false);
  }, [closeSelectionPopover, fitMode, manualScale, pdfUrl]);

  // Cancel any in-progress crop box when cropMode is exited, and clear text selection when entering cropMode
  useEffect(() => {
    if (!cropMode) {
      setDragBox(null);
    } else {
      closeSelectionPopover(true);
    }
  }, [closeSelectionPopover, cropMode]);

  // Dismiss selection popover on Esc or outside click
  useEffect(() => {
    if (!selectionPopover) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeSelectionPopover(true);
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      closeSelectionPopover(false);
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [closeSelectionPopover, selectionPopover]);

  // Clamp selection popover strictly inside viewer bounds so it never clips at 520px or 1440px
  useLayoutEffect(() => {
    if (!selectionPopover) {
      setPopoverCoords(null);
      return;
    }
    const rootEl = viewerRootRef.current;
    const popEl = popoverRef.current;
    if (!rootEl) return;

    const rootW = rootEl.clientWidth;
    const rootH = rootEl.clientHeight;
    const composerOpen = composerMode !== null;
    const targetComposerW = Math.min(360, Math.max(120, rootW - 16));
    const popW = composerOpen
      ? Math.max(popEl?.offsetWidth ?? 0, targetComposerW)
      : popEl?.offsetWidth ?? 232;
    const popH = popEl?.offsetHeight ?? (composerOpen ? 92 : 34);

    const padX = 8;
    const halfW = popW / 2;
    const clampedLeft =
      rootW <= popW + padX * 2
        ? rootW / 2
        : Math.max(halfW + padX, Math.min(rootW - halfW - padX, selectionPopover.anchorX));

    const minTop = 46;
    const maxTop = Math.max(minTop, rootH - popH - 10);
    const preferredAbove = selectionPopover.anchorTop - popH - 8;
    const top =
      preferredAbove >= minTop
        ? Math.min(maxTop, preferredAbove)
        : Math.min(maxTop, Math.max(minTop, selectionPopover.anchorBottom + 8));

    setPopoverCoords({ left: Math.round(clampedLeft), top: Math.round(top) });
  }, [composerMode, containerWidth, selectionPopover]);

  const inspectTextSelection = useCallback(() => {
    if (cropMode) {
      setSelectionPopover(null);
      return;
    }
    const rootEl = viewerRootRef.current;
    const scrollEl = scrollContainerRef.current;
    if (!rootEl || !scrollEl) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionPopover(null);
      return;
    }

    const cleanedText = sel.toString().replace(/\s+/g, " ").trim();
    if (cleanedText.length < 3) {
      setSelectionPopover(null);
      return;
    }

    const range = sel.getRangeAt(0);
    const toEl = (node: Node | null): HTMLElement | null =>
      node instanceof HTMLElement ? node : node?.parentElement ?? null;

    const commonPage = toEl(range.commonAncestorContainer)?.closest<HTMLElement>("[data-pdf-page]");
    const startPage = toEl(range.startContainer)?.closest<HTMLElement>("[data-pdf-page]");
    const endPage = toEl(range.endContainer)?.closest<HTMLElement>("[data-pdf-page]");
    const pageEl = commonPage ?? startPage ?? endPage;
    if (!pageEl || !scrollEl.contains(pageEl)) {
      setSelectionPopover(null);
      return;
    }

    const pageNum = Number(pageEl.dataset.pdfPage || pageEl.dataset.page || 0);
    if (!pageNum) {
      setSelectionPopover(null);
      return;
    }

    const pageRect = pageEl.getBoundingClientRect();
    if (pageRect.width < 10 || pageRect.height < 10) {
      setSelectionPopover(null);
      return;
    }

    const rawNormRects: RectNorm[] = [];
    let visMinLeft = Infinity;
    let visMaxRight = -Infinity;
    let visMinTop = Infinity;
    let visMaxBottom = -Infinity;

    const clientRects = Array.from(range.getClientRects());
    for (const r of clientRects) {
      if (r.width < 1.5 || r.height < 1.5) continue;
      const left = Math.max(pageRect.left, r.left);
      const right = Math.min(pageRect.right, r.right);
      const top = Math.max(pageRect.top, r.top);
      const bottom = Math.min(pageRect.bottom, r.bottom);
      if (right - left < 1.5 || bottom - top < 1.5) continue;

      const nx = Math.max(0, Math.min(1, (left - pageRect.left) / pageRect.width));
      const ny = Math.max(0, Math.min(1, (top - pageRect.top) / pageRect.height));
      const nw = Math.max(0, Math.min(1 - nx, (right - left) / pageRect.width));
      const nh = Math.max(0, Math.min(1 - ny, (bottom - top) / pageRect.height));
      if (nw < 0.002 || nh < 0.002) continue;

      rawNormRects.push({ x: nx, y: ny, width: nw, height: nh });
      visMinLeft = Math.min(visMinLeft, left);
      visMaxRight = Math.max(visMaxRight, right);
      visMinTop = Math.min(visMinTop, top);
      visMaxBottom = Math.max(visMaxBottom, bottom);
    }

    if (rawNormRects.length === 0) {
      const br = range.getBoundingClientRect();
      const left = Math.max(pageRect.left, br.left);
      const right = Math.min(pageRect.right, br.right);
      const top = Math.max(pageRect.top, br.top);
      const bottom = Math.min(pageRect.bottom, br.bottom);
      if (right - left < 1.5 || bottom - top < 1.5) {
        setSelectionPopover(null);
        return;
      }
      rawNormRects.push({
        x: Math.max(0, Math.min(1, (left - pageRect.left) / pageRect.width)),
        y: Math.max(0, Math.min(1, (top - pageRect.top) / pageRect.height)),
        width: Math.max(0.005, Math.min(1, (right - left) / pageRect.width)),
        height: Math.max(0.005, Math.min(1, (bottom - top) / pageRect.height)),
      });
      visMinLeft = left;
      visMaxRight = right;
      visMinTop = top;
      visMaxBottom = bottom;
    }

    const mergedRects = mergeSelectionRects(rawNormRects);
    const box = unionRects(mergedRects);
    const rootRect = rootEl.getBoundingClientRect();

    setComposerMode(null);
    setAskQuestion("");
    setQuoteComment("");
    setSelectionPopover({
      page: pageNum,
      text: cleanedText,
      box,
      rects: mergedRects,
      anchorX: (visMinLeft + visMaxRight) / 2 - rootRect.left,
      anchorTop: visMinTop - rootRect.top,
      anchorBottom: visMaxBottom - rootRect.top,
    });
  }, [cropMode]);

  const handleViewerSelectionRelease = useCallback(
    (e: React.SyntheticEvent) => {
      if (cropMode || composerMode !== null) return;
      const target = e.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      if (selectionRafRef.current !== null) {
        window.cancelAnimationFrame(selectionRafRef.current);
      }
      selectionRafRef.current = window.requestAnimationFrame(() => {
        selectionRafRef.current = null;
        inspectTextSelection();
      });
    },
    [composerMode, cropMode, inspectTextSelection],
  );

  const handleOpenAskComposer = useCallback(() => {
    if (!selectionPopover || selectionActionBusy) return;
    setAskQuestion("");
    setAskAddToNotes(false);
    setAskIncludeVisual(false);
    setComposerMode("ask");
  }, [selectionActionBusy, selectionPopover]);

  const handleOpenQuoteComposer = useCallback(() => {
    if (!selectionPopover || selectionActionBusy) return;
    setQuoteComment("");
    setQuoteKind("comment");
    setQuoteProject(projectNames[0] || "");
    setComposerMode("quote");
  }, [projectNames, selectionActionBusy, selectionPopover]);

  const handleSubmitAsk = useCallback(async () => {
    const current = selectionPopover;
    if (!current || selectionActionBusy) return;
    setSelectionActionBusy("ask");
    try {
      const delivery = await onAskSelection?.(current.page, current.text, askQuestion.trim(), {
        addToNotes: askAddToNotes,
        includeVisual: askIncludeVisual,
      });
      if (delivery === "sent") {
        showToast("Sent to chat", "ok");
      } else if (delivery === "failed") {
        showToast("Saved to inbox (clipboard unavailable)", "ok");
      } else {
        showToast("Saved to inbox & copied — paste in chat", "ok");
      }
      closeSelectionPopover(true);
    } catch (actionErr) {
      const msg = actionErr instanceof Error ? actionErr.message : "Selection action failed";
      showToast(msg, "error");
    } finally {
      setSelectionActionBusy(null);
    }
  }, [
    askAddToNotes,
    askIncludeVisual,
    askQuestion,
    closeSelectionPopover,
    onAskSelection,
    selectionActionBusy,
    selectionPopover,
    showToast,
  ]);

  const handleSubmitQuote = useCallback(async () => {
    const current = selectionPopover;
    const trimmedComment = quoteComment.trim();
    if (!current || selectionActionBusy || !trimmedComment) {
      quoteInputRef.current?.focus();
      return;
    }
    let formattedComment = trimmedComment;
    if (quoteKind === "question") {
      formattedComment = `**Question:** ${trimmedComment}`;
    } else if (quoteKind === "critique") {
      formattedComment = `**Critique:** ${trimmedComment}`;
    } else if (quoteKind === "project") {
      const projTag = quoteProject.trim() ? ` ([[${quoteProject.trim()}]])` : "";
      formattedComment = `**Project Idea${projTag}:** ${trimmedComment}`;
    }
    setSelectionActionBusy("quote");
    try {
      await onQuoteToNote?.(current.page, current.text, formattedComment);
      showToast(`Saved quote to Note (p.${current.page})`, "ok");
      closeSelectionPopover(true);
    } catch (actionErr) {
      const msg = actionErr instanceof Error ? actionErr.message : "Failed to save quote";
      showToast(msg, "error");
    } finally {
      setSelectionActionBusy(null);
    }
  }, [
    closeSelectionPopover,
    onQuoteToNote,
    quoteComment,
    quoteKind,
    quoteProject,
    selectionActionBusy,
    selectionPopover,
    showToast,
  ]);

  // Rock-solid debounced ResizeObserver: ignore hidden/narrow widths (< 120px) and tiny deltas (<= 12px)
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleWidth = (rawW: number) => {
      if (rawW < MIN_CONTAINER_WIDTH) {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const nextW = Math.round(rawW);
        setContainerWidth((prev) =>
          prev === 0 || Math.abs(nextW - prev) > RESIZE_DELTA_THRESHOLD ? nextW : prev,
        );
      }, RESIZE_DEBOUNCE_MS);
    };

    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width ?? el.clientWidth ?? 0;
      scheduleWidth(w);
    });
    ro.observe(el);

    return () => {
      if (timer) clearTimeout(timer);
      ro.disconnect();
    };
  }, []);

  // Load PDF document and inspect page 1's base viewport immediately for accurate frame-1 heights
  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;

    setLoading(true);
    setErr(null);
    setPdfDoc(null);
    setNumPages(0);
    setPageSizes({});
    setCurrentPage(1);
    setVisiblePages(new Set([1, 2, 3]));
    pageContainerRefs.current = {};

    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        loadingTask = pdfjs.getDocument(pdfUrl);
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy().catch(() => {});
          return;
        }

        let baseSize = DEFAULT_PAGE_SIZE;
        if (doc.numPages > 0) {
          try {
            const page1 = await doc.getPage(1);
            if (!cancelled) {
              const vp1 = page1.getViewport({ scale: 1 });
              if (vp1.width > 0 && vp1.height > 0) {
                baseSize = { width: vp1.width, height: vp1.height };
              }
            }
          } catch {
            // Fall back to US Letter aspect ratio if page 1 metadata fails
          }
        }

        if (cancelled) {
          void loadingTask.destroy().catch(() => {});
          return;
        }

        setDefaultPageSize(baseSize);
        setTextLayerCtor(() => pdfjs.TextLayer);
        setPdfDoc(doc);
        setDocKey((k) => k + 1);
        setNumPages(doc.numPages);
        setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : "Failed to load PDF");
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
    };
  }, [pdfUrl]);

  // Track visible & near-visible pages via IntersectionObserver (900px vertical buffer)
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root || numPages === 0) return;

    const io = new IntersectionObserver(
      (entries) => {
        setVisiblePages((prev) => {
          let changed = false;
          const next = new Set(prev);
          for (const entry of entries) {
            const attr = (entry.target as HTMLElement).dataset.page;
            const pNum = attr ? Number(attr) : 0;
            if (!pNum) continue;
            if (entry.isIntersecting) {
              if (!next.has(pNum)) {
                next.add(pNum);
                changed = true;
              }
            } else if (next.has(pNum)) {
              next.delete(pNum);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { root, rootMargin: "900px 0px", threshold: 0 },
    );

    for (let p = 1; p <= numPages; p++) {
      const node = pageContainerRefs.current[p];
      if (node) io.observe(node);
    }

    return () => {
      io.disconnect();
    };
  }, [numPages, docKey]);

  // Live current-page indicator on scroll (rAF-throttled)
  const updateCurrentPage = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || numPages === 0) return;
    const cRect = container.getBoundingClientRect();
    if (cRect.height < 40) return;
    const probeY = cRect.top + cRect.height * 0.35;
    let bestPage = 1;
    let bestDist = Infinity;

    for (let p = 1; p <= numPages; p++) {
      const el = pageContainerRefs.current[p];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.top <= probeY && r.bottom >= probeY) {
        bestPage = p;
        break;
      }
      const center = (r.top + r.bottom) * 0.5;
      const dist = Math.abs(center - probeY);
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = p;
      }
    }

    setCurrentPage((prev) => (prev === bestPage ? prev : bestPage));
  }, [numPages]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || numPages === 0) return;

    let rafId: number | null = null;
    const onScroll = () => {
      setSelectionPopover((prev) => (prev ? null : prev));
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updateCurrentPage();
      });
    };

    updateCurrentPage();
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [numPages, containerWidth, fitMode, manualScale, updateCurrentPage]);

  const hasMeasuredWidth = containerWidth >= MIN_CONTAINER_WIDTH;
  const availW = hasMeasuredWidth ? Math.max(240, containerWidth - 32) : 0;

  // Smooth scroll when activePinId or pinScrollSeq changes (and once initial layout width settles)
  useEffect(() => {
    if (!activePinId || numPages === 0) return;
    setDismissedPinId(null);
    const ptr = pointers.find((p) => p.pin_id === activePinId);
    if (!ptr) return;
    const raf = window.requestAnimationFrame(() => {
      const target = pinMarkerRefs.current[ptr.pin_id] || pageContainerRefs.current[ptr.page];
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activePinId, pinScrollSeq, pointers, numPages, hasMeasuredWidth]);

  const activePinPage = useMemo(() => {
    if (!activePinId) return null;
    return pointers.find((p) => p.pin_id === activePinId)?.page ?? null;
  }, [activePinId, pointers]);

  const pointersByPage = useMemo(() => {
    const map = new Map<number, PdfPointer[]>();
    for (const pt of pointers) {
      const list = map.get(pt.page);
      if (list) list.push(pt);
      else map.set(pt.page, [pt]);
    }
    return map;
  }, [pointers]);

  const curatedByPage = useMemo(() => {
    if (!showCurated) return new Map<number, CuratedAnchor[]>();
    const map = new Map<number, CuratedAnchor[]>();
    for (const a of curatedAnchors) {
      const list = map.get(a.page);
      if (list) list.push(a);
      else map.set(a.page, [a]);
    }
    return map;
  }, [curatedAnchors, showCurated]);

  const handlePageSizeMeasured = useCallback((pageNum: number, size: PageSize) => {
    const def = defaultPageSizeRef.current;
    const matchesDefault =
      Math.abs(size.width - def.width) <= 1 && Math.abs(size.height - def.height) <= 1;
    setPageSizes((prev) => {
      const existing = prev[pageNum];
      if (matchesDefault && !existing) return prev;
      if (
        existing &&
        Math.abs(existing.width - size.width) <= 1 &&
        Math.abs(existing.height - size.height) <= 1
      ) {
        return prev;
      }
      return { ...prev, [pageNum]: size };
    });
  }, []);

  const stepZoom = useCallback(
    (delta: number) => {
      const baseScale = fitMode
        ? availW >= MIN_CONTAINER_WIDTH && defaultPageSize.width > 0
          ? availW / defaultPageSize.width
          : manualScale
        : manualScale;
      const next = Math.min(2.4, Math.max(0.55, +(baseScale + delta).toFixed(2)));
      setFitMode(false);
      setManualScale(next);
    },
    [availW, defaultPageSize.width, fitMode, manualScale],
  );

  const handlePointerDown = (pageNum: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropMode && !e.shiftKey) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (croppingPage !== null) return;
    e.preventDefault();
    setSelectionPopover(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setDragBox({ page: pageNum, pointerId: e.pointerId, startX: x, startY: y, curX: x, curY: y });
  };

  const handlePointerMove = (pageNum: number, e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragBox || dragBox.page !== pageNum || dragBox.pointerId !== e.pointerId) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setDragBox((prev) => (prev ? { ...prev, curX: x, curY: y } : null));
  };

  const handlePointerUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragBox || dragBox.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const x = Math.min(dragBox.startX, dragBox.curX);
    const y = Math.min(dragBox.startY, dragBox.curY);
    const width = Math.abs(dragBox.curX - dragBox.startX);
    const height = Math.abs(dragBox.curY - dragBox.startY);
    const pg = dragBox.page;
    setDragBox(null);
    if (width < 0.03 || height < 0.03) return;

    setCropMode(false);
    setCroppingPage(pg);
    try {
      const box: RectNorm = { x, y, width, height };
      const b64 = await cropPdfRegion(slug, pg, box);
      setPendingCrop({ page: pg, jpegBase64: b64 });
    } catch {
      showToast("Failed to crop figure", "error");
    } finally {
      setCroppingPage(null);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragBox || dragBox.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragBox(null);
  };

  const handleSketchSend = async ({ page, jpegBase64, note }: CropSketchResult) => {
    const delivery = await onSendCropToAgent(page, jpegBase64, note);
    setPendingCrop(null);
    if (delivery === "sent") {
      showToast("Sketch sent to chat", "ok");
    } else if (delivery === "failed") {
      showToast("Sketch saved to inbox", "ok");
    } else {
      showToast("Sketch saved & prompt copied — paste in chat", "ok");
    }
  };

  const handleSketchSaveToNote = async ({ page, jpegBase64, note }: CropSketchResult) => {
    if (!onSaveCropToNote) return;
    await onSaveCropToNote(page, jpegBase64, note);
    setPendingCrop(null);
    showToast(`Saved figure to Note (p.${page})`, "ok");
  };

  const rootClientW = viewerRootRef.current?.clientWidth || containerWidth || 480;
  const isComposerOpen = composerMode !== null;
  const fallbackPopW = Math.min(isComposerOpen ? 360 : 232, Math.max(120, rootClientW - 16));
  const fallbackHalfW = fallbackPopW / 2 + 8;
  const fallbackPopH = isComposerOpen ? 92 : 42;
  const fallbackPopoverLeft = selectionPopover
    ? rootClientW <= fallbackPopW + 16
      ? rootClientW / 2
      : Math.max(fallbackHalfW, Math.min(rootClientW - fallbackHalfW, selectionPopover.anchorX))
    : 0;
  const fallbackPopoverTop = selectionPopover
    ? selectionPopover.anchorTop - fallbackPopH >= 46
      ? selectionPopover.anchorTop - fallbackPopH
      : Math.max(46, selectionPopover.anchorBottom + 8)
    : 46;
  const quotePreviewSnippet = selectionPopover
    ? selectionPopover.text.length > 90
      ? `${selectionPopover.text.slice(0, 87).trimEnd()}…`
      : selectionPopover.text
    : "";

  return (
    <div
      ref={viewerRootRef}
      className="relative flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#EEF1F5]"
    >
      {/* Minimal Single-Row Toolbar */}
      {/* Minimal Top Toolbar — no page count, no Export PDF */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1.5 border-b border-[#E2E8F0] bg-white px-2.5 sm:px-3 text-xs whitespace-nowrap">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          {pointers.length > 0 && (
            <span
              title="Cycle active pin (j / k)"
              className="rounded-full bg-[#FFF7ED] px-2 py-0.5 text-[10px] font-semibold text-[#D95F38]"
            >
              {pointers.length} pin{pointers.length === 1 ? "" : "s"}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setCropMode((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
              cropMode
                ? "bg-[#FFF7ED] text-[#D95F38] ring-1 ring-[#D95F38]/30"
                : "text-[#475569] hover:bg-slate-100"
            }`}
            title="Crop & Sketch figure (c)"
          >
            <Crop className="h-3.5 w-3.5" />
            <span className="hidden min-[420px]:inline">{cropMode ? "Drag…" : "Crop"}</span>
          </button>

          {curatedAnchors.length > 0 && (
            <button
              type="button"
              onClick={() => setShowCurated((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                showCurated
                  ? "bg-[#F0FDFA] text-[#0D9488]"
                  : "text-[#475569] hover:bg-slate-100"
              }`}
              title="Toggle curated provenance highlights"
            >
              <Layers className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => stepZoom(-0.15)}
            className="rounded-lg p-1 text-[#475569] hover:bg-slate-100"
            aria-label="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setFitMode(true)}
            className={`rounded-lg px-1.5 py-0.5 text-[10px] font-semibold ${
              fitMode ? "bg-[#1E3A5F] text-white" : "text-[#475569] hover:bg-slate-100"
            }`}
          >
            Fit
          </button>
          <button
            type="button"
            onClick={() => stepZoom(0.15)}
            className="rounded-lg p-1 text-[#475569] hover:bg-slate-100"
            aria-label="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {croppingPage !== null && (
        <div className="flex items-center justify-center gap-1.5 bg-[#1E3A5F] px-3 py-1 text-[11px] font-medium text-white">
          <Loader2 className="h-3 w-3 animate-spin" />
          Cropping p.{croppingPage}…
        </div>
      )}

      {toast && (
        <div
          className={`flex items-center justify-center gap-1.5 px-3 py-1 text-[11px] font-medium text-white ${
            toast.tone === "error" ? "bg-[#D95F38]" : "bg-[#0D9488]"
          }`}
        >
          {toast.tone === "ok" && <Check className="h-3.5 w-3.5" />}
          {toast.text}
        </div>
      )}

      {/* Scrollable Pages */}
      <div
        ref={scrollContainerRef}
        onMouseUp={handleViewerSelectionRelease}
        onPointerUp={handleViewerSelectionRelease}
        className="flex-1 overflow-auto p-3 space-y-3"
      >
        {loading && (
          <div className="flex h-64 items-center justify-center gap-2 text-xs text-[#64748B]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading PDF…
          </div>
        )}
        {err && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
            {err}
          </div>
        )}

        {pdfDoc &&
          Array.from({ length: numPages }, (_, i) => i + 1).map((pNum) => {
            const pagePointers = pointersByPage.get(pNum) ?? [];
            const pageCurated = curatedByPage.get(pNum) ?? [];
            const baseSize = pageSizes[pNum] ?? defaultPageSize;
            const effectiveScale = hasMeasuredWidth
              ? fitMode
                ? availW / baseSize.width
                : manualScale
              : fitMode
                ? 1
                : manualScale;
            const displayW = Math.max(1, Math.floor(baseSize.width * effectiveScale));
            const displayH = Math.max(1, Math.floor(baseSize.height * effectiveScale));
            const shouldRender =
              pNum <= 3 ||
              visiblePages.has(pNum) ||
              (activePinPage !== null && Math.abs(pNum - activePinPage) <= 1);

            return (
              <div
                key={pNum}
                data-page={pNum}
                data-pdf-page={pNum}
                ref={(el) => {
                  pageContainerRefs.current[pNum] = el;
                }}
                onPointerDown={(e) => handlePointerDown(pNum, e)}
                onPointerMove={(e) => handlePointerMove(pNum, e)}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                style={{
                  width: `${displayW}px`,
                  height: `${displayH}px`,
                  ...(hasMeasuredWidth ? {} : { maxWidth: "100%" }),
                  ...(cropMode ? { touchAction: "none" } : {}),
                }}
                className={`relative mx-auto overflow-hidden rounded-lg bg-white shadow-sm ${
                  cropMode ? "cursor-crosshair select-none" : ""
                }`}
              >
                <PdfPageCanvas
                  doc={pdfDoc}
                  docKey={docKey}
                  textLayerCtor={textLayerCtor}
                  pageNumber={pNum}
                  shouldRender={shouldRender}
                  canRender={hasMeasuredWidth}
                  cropMode={cropMode}
                  fitMode={fitMode}
                  availW={availW}
                  manualScale={manualScale}
                  onPageSizeMeasured={handlePageSizeMeasured}
                />

                <div className="font-mono-code pointer-events-none absolute right-2 top-2 z-10 rounded bg-slate-900/60 px-1.5 py-0.5 text-[10px] text-white">
                  {pNum}
                </div>

                {showCurated &&
                  pageCurated.map((a) =>
                    (a.rects.length > 0 ? a.rects : a.box ? [a.box] : []).map((r, idx) => (
                      <div
                        key={`${a.curated_id}-${idx}`}
                        title={a.summary}
                        style={{
                          left: `${r.x * 100}%`,
                          top: `${r.y * 100}%`,
                          width: `${r.width * 100}%`,
                          height: `${r.height * 100}%`,
                        }}
                        className="pointer-events-none absolute rounded-sm bg-[#0D9488]/20 ring-1 ring-[#0D9488]/45"
                      />
                    )),
                  )}

                {pagePointers.map((ptr) => {
                  const isActive = ptr.pin_id === activePinId;
                  const isHovered = ptr.pin_id === hoveredPinId;
                  const showTooltip = isHovered || (isActive && dismissedPinId !== ptr.pin_id);
                  const placeAbove = ptr.box.y > 0.72;
                  const rects = ptr.rects?.length ? ptr.rects : [ptr.box];
                  return (
                    <div key={ptr.pin_id}>
                      {rects.map((r, idx) => (
                        <div
                          key={idx}
                          onClick={() => {
                            if (cropMode) return;
                            setDismissedPinId(null);
                            onSelectPin(ptr);
                          }}
                          onMouseEnter={() => setHoveredPinId(ptr.pin_id)}
                          onMouseLeave={() =>
                            setHoveredPinId((cur) => (cur === ptr.pin_id ? null : cur))
                          }
                          style={{
                            left: `${r.x * 100}%`,
                            top: `${r.y * 100}%`,
                            width: `${Math.max(2, r.width * 100)}%`,
                            height: `${Math.max(1.2, r.height * 100)}%`,
                          }}
                          className={`absolute rounded-sm transition ${
                            cropMode ? "pointer-events-none" : "cursor-pointer"
                          } ${
                            isActive
                              ? "bg-[#D95F38]/30 ring-2 ring-[#D95F38] animate-pulse"
                              : "bg-[#F59E0B]/25 ring-1 ring-[#D95F38]/60"
                          }`}
                        />
                      ))}

                      <button
                        type="button"
                        ref={(el) => {
                          pinMarkerRefs.current[ptr.pin_id] = el;
                        }}
                        onClick={() => {
                          if (cropMode) return;
                          setDismissedPinId(null);
                          onSelectPin(ptr);
                        }}
                        onMouseEnter={() => setHoveredPinId(ptr.pin_id)}
                        onMouseLeave={() =>
                          setHoveredPinId((cur) => (cur === ptr.pin_id ? null : cur))
                        }
                        title={ptr.question}
                        style={{ top: `${ptr.box.y * 100}%`, right: "8px" }}
                        className={`absolute z-10 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold shadow-md transition ${
                          cropMode ? "pointer-events-none opacity-60" : ""
                        } ${
                          isActive
                            ? "bg-[#D95F38] text-white scale-110"
                            : "bg-[#1E3A5F] text-white hover:bg-[#D95F38]"
                        }`}
                      >
                        <Eye className="h-3 w-3" />
                        {ptr.pin_id}
                      </button>

                      {showTooltip && !cropMode && (
                        <div
                          style={
                            placeAbove
                              ? { bottom: `calc(${(1 - ptr.box.y) * 100}% + 6px)`, right: "8px" }
                              : { top: `calc(${ptr.box.y * 100}% + 26px)`, right: "8px" }
                          }
                          onMouseEnter={() => setHoveredPinId(ptr.pin_id)}
                          onMouseLeave={() =>
                            setHoveredPinId((cur) => (cur === ptr.pin_id ? null : cur))
                          }
                          className="absolute z-20 w-64 max-w-[calc(100%-16px)] rounded-xl border border-[#E2E8F0] bg-white/95 p-2.5 text-left shadow-lg backdrop-blur-sm"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-[#D95F38]">
                              <span>{ptr.pin_id}</span>
                              <span className="text-[#94A3B8]">·</span>
                              <span className="text-[#64748B]">p.{ptr.page}</span>
                              {ptr.pin_type && (
                                <span className="rounded-full bg-[#F1F5F9] px-1.5 py-0.5 text-[9px] font-medium text-[#475569]">
                                  {ptr.pin_type}
                                </span>
                              )}
                            </span>
                            {isActive && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDismissedPinId(ptr.pin_id);
                                  setHoveredPinId(null);
                                }}
                                className="rounded p-0.5 text-[#94A3B8] hover:bg-slate-100 hover:text-[#475569]"
                                aria-label="Close pin card"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                          <p className="mt-1 break-words text-xs leading-snug text-[#0F172A]">
                            {ptr.question}
                          </p>
                          {ptr.matched_text && (
                            <p className="mt-1.5 line-clamp-2 break-words border-l-2 border-[#D95F38]/40 pl-2 text-[10px] leading-snug text-[#64748B]">
                              {ptr.matched_text}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {dragBox && dragBox.page === pNum && (
                  <div
                    style={{
                      left: `${Math.min(dragBox.startX, dragBox.curX) * 100}%`,
                      top: `${Math.min(dragBox.startY, dragBox.curY) * 100}%`,
                      width: `${Math.abs(dragBox.curX - dragBox.startX) * 100}%`,
                      height: `${Math.abs(dragBox.curY - dragBox.startY) * 100}%`,
                    }}
                    className="pointer-events-none absolute z-20 border-2 border-[#D95F38] bg-[#D95F38]/15"
                  />
                )}
              </div>
            );
          })}
      </div>

      {/* 3-Action Floating PDF Text Selection Popover / Expandable Ask Composer */}
      {selectionPopover && !cropMode && (
        <div
          ref={popoverRef}
          data-selection-popover="true"
          data-studio-modal={isComposerOpen ? "true" : undefined}
          data-ask-composer={composerMode === "ask" ? "true" : undefined}
          data-quote-composer={composerMode === "quote" ? "true" : undefined}
          onMouseDown={(e) => {
            if (!isComposerOpen) {
              e.preventDefault();
            } else {
              e.stopPropagation();
            }
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          style={{
            left: `${popoverCoords?.left ?? fallbackPopoverLeft}px`,
            top: `${popoverCoords?.top ?? fallbackPopoverTop}px`,
            transform: "translateX(-50%)",
          }}
          className={
            isComposerOpen
              ? "absolute z-30 w-[360px] max-w-[calc(100%-16px)] rounded-2xl border border-[#E2E8F0] bg-white/95 p-2.5 text-[#0F172A] shadow-[0_18px_42px_-10px_rgba(15,23,42,0.2)] backdrop-blur-md transition-shadow duration-150"
              : "absolute z-30 flex max-w-[calc(100%-16px)] items-center gap-0.5 whitespace-nowrap rounded-full bg-[#0F172A]/95 px-1.5 py-1 text-[11px] font-medium text-white shadow-xl backdrop-blur-md ring-1 ring-white/10 transition-shadow duration-150"
          }
        >
          {composerMode === "ask" ? (
            <div className="min-w-0">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-[#64748B]">
                  <Sparkles className="h-3 w-3 shrink-0 text-[#0D9488]" />
                  <span className="truncate">
                    <span className="font-mono-code font-medium text-[#1E3A5F]">
                      p.{selectionPopover.page}
                    </span>
                    {` · "${quotePreviewSnippet}"`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => closeSelectionPopover(true)}
                  disabled={selectionActionBusy === "ask"}
                  className="shrink-0 rounded-full p-0.5 text-[#94A3B8] transition hover:bg-[#F1F5F9] hover:text-[#475569] disabled:opacity-50"
                  aria-label="Cancel question"
                  title="Cancel (Esc)"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSubmitAsk();
                }}
                className="space-y-2"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    ref={askInputRef}
                    type="text"
                    value={askQuestion}
                    onChange={(e) => setAskQuestion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        closeSelectionPopover(true);
                        return;
                      }
                      e.stopPropagation();
                    }}
                    placeholder="Ask a question… (or press Enter)"
                    disabled={selectionActionBusy === "ask"}
                    className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-1.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15 disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={selectionActionBusy === "ask"}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#0D9488] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0F766E] disabled:opacity-60"
                  >
                    {selectionActionBusy === "ask" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    <span>Send</span>
                  </button>
                </div>

                {/* Optional Ask toggles: Add answer to Notes & Include Visual */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAskAddToNotes((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                      askAddToNotes
                        ? "border-[#0D9488] bg-[#F0FDFA] text-[#0F766E]"
                        : "border-[#E2E8F0] bg-[#FAFAF8] text-[#64748B] hover:border-[#CBD5E1]"
                    }`}
                  >
                    <Check className={`h-2.5 w-2.5 ${askAddToNotes ? "opacity-100" : "opacity-30"}`} />
                    Add to Notes
                  </button>
                  <button
                    type="button"
                    onClick={() => setAskIncludeVisual((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                      askIncludeVisual
                        ? "border-[#0D9488] bg-[#F0FDFA] text-[#0F766E]"
                        : "border-[#E2E8F0] bg-[#FAFAF8] text-[#64748B] hover:border-[#CBD5E1]"
                    }`}
                  >
                    <Sparkles className={`h-2.5 w-2.5 ${askIncludeVisual ? "opacity-100" : "opacity-40"}`} />
                    Include Visual
                  </button>
                </div>
              </form>
            </div>
          ) : composerMode === "quote" ? (
            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-[#64748B]">
                  <Quote className="h-3 w-3 shrink-0 text-[#FB923C]" />
                  <span className="truncate">
                    <span className="font-mono-code font-medium text-[#1E3A5F]">
                      p.{selectionPopover.page}
                    </span>
                    {` · "${quotePreviewSnippet}"`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => closeSelectionPopover(true)}
                  disabled={selectionActionBusy === "quote"}
                  className="shrink-0 rounded-full p-0.5 text-[#94A3B8] transition hover:bg-[#F1F5F9] hover:text-[#475569] disabled:opacity-50"
                  aria-label="Cancel quote"
                  title="Cancel (Esc)"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Quote Intent Selector */}
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: "comment", label: "Comment" },
                    { id: "question", label: "Question" },
                    { id: "project", label: "Project Idea" },
                    { id: "critique", label: "Critique" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setQuoteKind(opt.id);
                      quoteInputRef.current?.focus();
                    }}
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                      quoteKind === opt.id
                        ? "border-[#0D9488] bg-[#F0FDFA] text-[#0F766E]"
                        : "border-[#E2E8F0] bg-[#FAFAF8] text-[#64748B] hover:border-[#CBD5E1]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {quoteKind === "project" && projectNames.length > 0 && (
                <select
                  value={quoteProject}
                  onChange={(e) => setQuoteProject(e.target.value)}
                  className="w-full rounded-lg border border-[#E2E8F0] bg-[#FAFAF8] px-2 py-1 text-[11px] text-[#0F172A] outline-none focus:border-[#0D9488]"
                >
                  <option value="">General project idea</option>
                  {projectNames.map((name) => (
                    <option key={name} value={name}>
                      Link to [[{name}]]
                    </option>
                  ))}
                </select>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSubmitQuote();
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  ref={quoteInputRef}
                  type="text"
                  required
                  value={quoteComment}
                  onChange={(e) => setQuoteComment(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      closeSelectionPopover(true);
                      return;
                    }
                    e.stopPropagation();
                  }}
                  placeholder={
                    quoteKind === "question"
                      ? "Your comprehension question… (required)"
                      : quoteKind === "project"
                        ? "How does this connect to your project? (required)"
                        : quoteKind === "critique"
                          ? "Methodological gap or critique… (required)"
                          : "Add your comment… (required)"
                  }
                  disabled={selectionActionBusy === "quote"}
                  className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-1.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8] transition focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/15 disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={selectionActionBusy === "quote" || !quoteComment.trim()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#0D9488] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0F766E] disabled:opacity-45"
                >
                  {selectionActionBusy === "quote" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  <span>Save</span>
                </button>
              </form>
            </div>
          ) : (
            <>
              <button
                type="button"
                disabled={selectionActionBusy !== null}
                onClick={handleOpenAskComposer}
                className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-white/95 transition hover:bg-white/15 disabled:opacity-50"
                title="Ask about this selection in chat"
              >
                <Sparkles className="h-3 w-3 shrink-0 text-[#2DD4BF]" />
                <span>Ask in Chat</span>
              </button>
              <span className="h-3.5 w-px bg-white/15" aria-hidden="true" />
              <button
                type="button"
                disabled={selectionActionBusy !== null}
                onClick={handleOpenQuoteComposer}
                className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-white/95 transition hover:bg-white/15 disabled:opacity-50"
                title="Quote passage with a comment to your Markdown note"
              >
                <Quote className="h-3 w-3 shrink-0 text-[#FB923C]" />
                <span>Quote → Note</span>
              </button>
            </>
          )}
        </div>
      )}

      {pendingCrop && (
        <CropSketchModal
          page={pendingCrop.page}
          initialJpegBase64={pendingCrop.jpegBase64}
          onCancel={() => setPendingCrop(null)}
          onSend={handleSketchSend}
          onSaveToNote={onSaveCropToNote ? handleSketchSaveToNote : undefined}
        />
      )}
    </div>
  );
}
