"use client";

import { useEffect, useRef, useState } from "react";
import { BookmarkCheck, Eye, Maximize2, Sparkles, X } from "lucide-react";
import { saveVisualToVault, type VisualItem } from "@/lib/studioApi";

function wrapVisualHtml(rawHtml: string): string {
  const trimmed = rawHtml.trim();
  const baseCss = `<meta name="viewport" content="width=device-width, initial-scale=1" /><style>
    :root { --bg: #fafaf8; --navy: #1e3a5f; --teal: #0d9488; --coral: #d95f38; --ink: #0f172a; --muted: #475569; --border: #e2e8f0; }
    * { box-sizing: border-box; }
    html, body { width: 100%; max-width: 100%; min-height: 100%; overflow-x: hidden; overflow-y: auto; scroll-behavior: smooth; -webkit-overflow-scrolling: touch; }
    body { margin: 0; padding: 14px; background: var(--bg); color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, "Inter", sans-serif; font-size: 13px; line-height: 1.45; }
    img, svg, canvas, video { max-width: 100%; }
    img { height: auto; display: block; }
    button { cursor: pointer; font-family: inherit; }
    input[type="range"] { accent-color: var(--navy); max-width: 100%; }
  </style><script>
    document.addEventListener("keydown", function(e) {
      if (e.key === "Escape") {
        window.parent.postMessage({ type: "home-visual-esc" }, "*");
      }
    });
  </script>`;
  if (/<!doctype|<html/i.test(trimmed)) {
    return /<\/head>/i.test(trimmed)
      ? trimmed.replace(/<\/head>/i, `${baseCss}</head>`)
      : `${baseCss}${trimmed}`;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8" />${baseCss}</head><body>${trimmed}</body></html>`;
}

export function VisualBlackboard({
  slug,
  visuals,
  activeVisualId,
  onSelectVisual,
  onJumpToPage,
}: {
  slug: string;
  visuals: VisualItem[];
  activeVisualId: string | null;
  onSelectVisual: (id: string) => void;
  onJumpToPage?: (page: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const activePillRef = useRef<HTMLButtonElement | null>(null);

  const active =
    visuals.find((v) => v.visual_id === activeVisualId) ||
    visuals[visuals.length - 1] ||
    null;

  useEffect(() => {
    setSavedMsg(null);
  }, [active?.visual_id]);

  // Keep active visual pill scrolled cleanly into view on narrow screens
  useEffect(() => {
    activePillRef.current?.scrollIntoView({
      behavior: "smooth",
      inline: "nearest",
      block: "nearest",
    });
  }, [active?.visual_id]);

  // Close expanded full-screen modal with Esc (from parent window or inside iframe)
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setExpanded(false);
      }
    };
    const onMessage = (e: MessageEvent) => {
      if (
        e.data &&
        typeof e.data === "object" &&
        (e.data.type === "home-visual-esc" || e.data.type === "socratic-visual-esc")
      ) {
        setExpanded(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("message", onMessage);
    };
  }, [expanded]);

  if (!active) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-[#CBD5E1] bg-white p-8 text-center">
        <Sparkles className="h-6 w-6 text-[#0D9488]" />
        <p className="mt-2 text-xs font-medium text-[#0F172A]">No visuals yet</p>
        <p className="mt-1 max-w-xs text-[11px] text-[#64748B]">
          Ask in chat to visualize any equation, DAG, or figure from this paper.
        </p>
      </div>
    );
  }

  const srcDoc = wrapVisualHtml(active.html);

  const handleSave = async () => {
    try {
      const res = await saveVisualToVault(slug, active.visual_id);
      setSavedMsg(`Saved → ${res.rel_path}`);
    } catch {
      setSavedMsg("Save failed");
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {/* Slim 1-Row Header */}
      <div className="flex min-h-[2.25rem] min-w-0 shrink-0 items-center justify-between gap-2">
        {visuals.length > 1 ? (
          <div
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            role="tablist"
            aria-label="Visuals"
          >
            {visuals.map((v) => {
              const isSelected = v.visual_id === active.visual_id;
              return (
                <button
                  key={v.visual_id}
                  ref={isSelected ? activePillRef : undefined}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => onSelectVisual(v.visual_id)}
                  title={v.title}
                  className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                    isSelected
                      ? "bg-[#1E3A5F] text-white shadow-sm"
                      : "bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0] hover:text-[#0F172A]"
                  }`}
                >
                  {v.visual_id}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="shrink-0 rounded-full bg-[#1E3A5F] px-2 py-0.5 text-[10px] font-semibold text-white">
              {active.visual_id}
            </span>
            <span className="min-w-0 truncate text-xs font-semibold text-[#0F172A]">
              {active.title}
            </span>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-1">
          {active.linked_page && onJumpToPage && (
            <button
              type="button"
              onClick={() => onJumpToPage(active.linked_page!)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-[#1E3A5F] transition hover:bg-slate-50"
              title={`Jump to page ${active.linked_page}`}
            >
              <Eye className="h-3 w-3" />
              p.{active.linked_page}
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-medium text-[#0D9488] transition hover:bg-[#F0FDFA]"
            title="Save Visual HTML"
          >
            <BookmarkCheck className="h-3 w-3" />
            <span className="hidden min-[440px]:inline">Save</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="rounded-lg border border-[#E2E8F0] bg-white p-1 text-[#475569] transition hover:bg-slate-50 hover:text-[#0F172A]"
            title="Expand visual"
            aria-label="Expand visual"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {savedMsg && (
        <div className="font-mono-code shrink-0 truncate rounded-lg bg-teal-50 px-2.5 py-1 text-[11px] text-teal-800">
          {savedMsg}
        </div>
      )}

      {visuals.length > 1 && (
        <p className="shrink-0 truncate text-xs font-semibold text-[#0F172A]">{active.title}</p>
      )}

      <div className="min-h-[360px] min-w-0 flex-1 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#FAFAF8]">
        <iframe
          key={active.visual_id}
          title={active.title}
          srcDoc={srcDoc}
          sandbox="allow-scripts"
          className="h-full w-full border-0"
        />
      </div>

      {active.caption && (
        <p className="shrink-0 break-words text-[11px] leading-snug text-[#64748B]">
          {active.caption}
        </p>
      )}

      {expanded && (
        <div
          data-studio-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setExpanded(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4 backdrop-blur-sm"
        >
          <div className="flex h-[90vh] sm:h-[88vh] w-[95vw] max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E2E8F0] px-4 py-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 rounded-full bg-[#1E3A5F] px-2 py-0.5 text-[10px] font-semibold text-white">
                  {active.visual_id}
                </span>
                <h3 className="min-w-0 truncate font-serif-editorial text-sm sm:text-base font-semibold text-[#0F172A]">
                  {active.title}
                </h3>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {active.linked_page && onJumpToPage && (
                  <button
                    type="button"
                    onClick={() => {
                      setExpanded(false);
                      onJumpToPage(active.linked_page!);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-[#FAFAF8] px-2 py-1 text-[11px] font-medium text-[#1E3A5F] transition hover:bg-slate-100"
                  >
                    <Eye className="h-3 w-3" />
                    p.{active.linked_page}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  className="rounded-full p-1 text-[#64748B] transition hover:bg-slate-100 hover:text-[#0F172A]"
                  title="Close (Esc)"
                  aria-label="Close expanded visual"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <iframe
              title={`${active.title}-expanded`}
              srcDoc={srcDoc}
              sandbox="allow-scripts"
              className="flex-1 w-full border-0 bg-[#FAFAF8]"
            />
            {active.caption && (
              <div className="shrink-0 border-t border-[#E2E8F0] bg-white px-4 py-2 text-[11px] leading-snug text-[#64748B] sm:px-5">
                {active.caption}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
