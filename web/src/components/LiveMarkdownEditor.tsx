"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, Trash2, X } from "lucide-react";
import { MarkdownViewer } from "./MarkdownViewer";

const PROJ_GRAPH_RE =
  /(\r?\n)*<!--\s*project-graph:start\s*-->[\s\S]*?<!--\s*project-graph:end\s*-->\s*$/i;

const LIST_ITEM_RE = /^(?:[-*+]|\d+\.)[ \t]+/;

interface ParsedDocument {
  frontmatterRaw: string;
  body: string;
  protectedSuffix: string;
}

function splitDocument(raw: string): ParsedDocument {
  const text = (raw || "").replace(/^\uFEFF/, "");
  let frontmatterRaw = "";
  let rest = text;

  const fmMatch = text.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  if (fmMatch) {
    frontmatterRaw = fmMatch[0];
    rest = text.slice(fmMatch[0].length);
  }

  let protectedSuffix = "";
  const pgMatch = rest.match(PROJ_GRAPH_RE);
  if (pgMatch && pgMatch.index !== undefined) {
    protectedSuffix = rest.slice(pgMatch.index);
    rest = rest.slice(0, pgMatch.index);
  }

  return {
    frontmatterRaw,
    body: rest,
    protectedSuffix,
  };
}

/**
 * Split Markdown body into editable/selectable blocks:
 * - Preserves fenced code blocks (``` / ~~~) and display math ($$ ... $$)
 * - Keeps multi-line blockquotes (> ...) together as a single quote block
 * - Splits individual top-level bullet/numbered items so each bullet can be selected & deleted cleanly
 */
function splitMarkdownBlocks(body: string): string[] {
  const normalized = body.replace(/\r\n/g, "\n");
  if (!normalized.trim()) return [];

  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let buf: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inMath = false;

  const flush = () => {
    const joined = buf.join("\n").trimEnd();
    if (joined.trim()) blocks.push(joined);
    buf = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (inFence) {
      buf.push(line);
      const closeMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/);
      if (
        closeMatch &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLen
      ) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }

    if (inMath) {
      buf.push(line);
      if (trimmed === "$$" || (trimmed.endsWith("$$") && trimmed !== "$$")) {
        inMath = false;
      }
      continue;
    }

    if (trimmed === "") {
      if (buf.length > 0) flush();
      continue;
    }

    const openFence = line.match(/^[ ]{0,3}(`{3,}|~{3,})/);
    if (openFence) {
      if (buf.length > 0) flush();
      inFence = true;
      fenceChar = openFence[1][0];
      fenceLen = openFence[1].length;
      buf.push(line);
      continue;
    }

    if (trimmed === "$$") {
      if (buf.length > 0) flush();
      inMath = true;
      buf.push(line);
      continue;
    }

    // Headings always form their own block
    if (/^#{1,6}[ \t]+/.test(line)) {
      if (buf.length > 0) flush();
      buf.push(line);
      flush();
      continue;
    }

    // Top-level bullet / numbered list item starts its own selectable block
    if (LIST_ITEM_RE.test(line)) {
      if (buf.length > 0) flush();
      buf.push(line);
      continue;
    }

    buf.push(line);
  }

  if (buf.length > 0) flush();
  return blocks;
}

function joinDocument(
  frontmatterRaw: string,
  blocks: string[],
  protectedSuffix: string,
): string {
  const nonEmpty = blocks
    .map((b) => b.replace(/\r\n/g, "\n").trimEnd())
    .filter((b) => b.trim());

  let bodyStr = "";
  for (let i = 0; i < nonEmpty.length; i++) {
    const cur = nonEmpty[i];
    if (i === 0) {
      bodyStr = cur;
      continue;
    }
    const prev = nonEmpty[i - 1];
    // Keep consecutive single-line list items tight with single newline
    const bothListItems = LIST_ITEM_RE.test(prev) && LIST_ITEM_RE.test(cur);
    bodyStr += bothListItems ? `\n${cur}` : `\n\n${cur}`;
  }
  if (bodyStr) bodyStr += "\n";

  const fmSep =
    frontmatterRaw && !frontmatterRaw.endsWith("\n\n") && bodyStr ? "\n" : "";
  const suffixSep =
    protectedSuffix && bodyStr && !protectedSuffix.startsWith("\n") ? "\n" : "";
  return `${frontmatterRaw}${fmSep}${bodyStr}${suffixSep}${protectedSuffix}`;
}

function getBlockInputClasses(text: string, compact: boolean): string {
  const trimmed = text.trimStart();
  if (trimmed.startsWith("# ")) {
    return compact
      ? "font-serif-editorial text-[16px] font-semibold leading-snug text-[#0F172A]"
      : "font-serif-editorial text-2xl font-semibold leading-snug text-[#0F172A]";
  }
  if (trimmed.startsWith("## ")) {
    return compact
      ? "font-serif-editorial text-[14px] font-semibold leading-snug text-[#0F172A]"
      : "font-serif-editorial text-xl font-semibold leading-snug text-[#0F172A]";
  }
  if (trimmed.startsWith("### ")) {
    return compact
      ? "text-[13px] font-semibold leading-snug text-[#1E3A5F]"
      : "text-base font-semibold leading-snug text-[#1E3A5F]";
  }
  if (trimmed.startsWith(">")) {
    return compact
      ? "border-l-[3px] border-[#0D9488] bg-[#F0FDFA]/50 pl-2.5 text-[12px] leading-relaxed text-[#334155]"
      : "border-l-[3px] border-[#0D9488] bg-[#F0FDFA]/50 pl-3 text-[13.5px] leading-relaxed text-[#334155]";
  }
  if (trimmed.startsWith("```") || trimmed.startsWith("~~~") || trimmed.startsWith("$$")) {
    return "font-mono-code bg-[#F8FAFC] text-[11.5px] leading-relaxed text-[#0F172A]";
  }
  return compact
    ? "text-[12.5px] leading-relaxed text-[#0F172A]"
    : "text-[14px] leading-relaxed text-[#0F172A]";
}

function AutoResizeTextarea({
  value,
  onChange,
  onBlur,
  onKeyDown,
  className,
  placeholder,
  autoFocusEnd = true,
}: {
  value: string;
  onChange: (next: string) => void;
  onBlur: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  className: string;
  placeholder?: string;
  autoFocusEnd?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(28, el.scrollHeight)}px`;
  }, [value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    if (autoFocusEnd) {
      const pos = el.value.length;
      el.setSelectionRange(pos, pos);
    }
  }, [autoFocusEnd]);

  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      rows={1}
      placeholder={placeholder}
      spellCheck
      className={`block w-full resize-none overflow-hidden rounded-lg border border-[#0D9488]/45 bg-white px-2.5 py-1.5 outline-none ring-2 ring-[#0D9488]/10 transition ${className}`}
    />
  );
}

export function LiveMarkdownEditor({
  value,
  onChange,
  compact = false,
  onNavigateWikilink,
  showFrontmatter = true,
  placeholder = "Click to write Markdown, LaTeX ($...$), or [[wikilinks]]…",
}: {
  value: string;
  onChange: (nextMarkdown: string) => void;
  compact?: boolean;
  onNavigateWikilink?: (target: string) => void;
  showFrontmatter?: boolean;
  placeholder?: string;
}) {
  const parsed = useMemo(() => splitDocument(value), [value]);
  const parsedBlocks = useMemo(() => splitMarkdownBlocks(parsed.body), [parsed.body]);

  const [blocks, setBlocks] = useState<string[]>(parsedBlocks);
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [selectedIdxs, setSelectedIdxs] = useState<Set<number>>(() => new Set());
  const lastSelectedIdxRef = useRef<number | null>(null);
  const lastEmittedRef = useRef<string>(value);
  const bottomAnchorRef = useRef<HTMLDivElement | null>(null);
  const prevBlockCountRef = useRef<number>(parsedBlocks.length);

  // Sync external updates (e.g. switching papers or appending a PDF quote)
  useEffect(() => {
    if (value !== lastEmittedRef.current) {
      const nextParsed = splitDocument(value);
      const nextBlocks = splitMarkdownBlocks(nextParsed.body);
      const grew = nextBlocks.length > prevBlockCountRef.current;
      prevBlockCountRef.current = nextBlocks.length;
      lastEmittedRef.current = value;
      setBlocks(nextBlocks);
      setEditingIdx(null);
      setSelectedIdxs(new Set());
      if (grew) {
        window.requestAnimationFrame(() => {
          bottomAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
      }
    }
  }, [value]);

  const commitBlocks = useCallback(
    (nextBlocks: string[]) => {
      setBlocks(nextBlocks);
      prevBlockCountRef.current = nextBlocks.length;
      const joined = joinDocument(parsed.frontmatterRaw, nextBlocks, parsed.protectedSuffix);
      lastEmittedRef.current = joined;
      onChange(joined);
    },
    [onChange, parsed.frontmatterRaw, parsed.protectedSuffix],
  );

  const handleDeleteBlock = useCallback(
    (idx: number) => {
      const next = blocks.filter((_, i) => i !== idx);
      setEditingIdx(null);
      setSelectedIdxs(new Set());
      commitBlocks(next);
    },
    [blocks, commitBlocks],
  );

  const handleDeleteSelected = useCallback(() => {
    if (selectedIdxs.size === 0) return;
    const next = blocks.filter((_, i) => !selectedIdxs.has(i));
    setEditingIdx(null);
    setSelectedIdxs(new Set());
    lastSelectedIdxRef.current = null;
    commitBlocks(next);
  }, [blocks, commitBlocks, selectedIdxs]);

  const handleToggleSelect = useCallback((idx: number, shiftKey: boolean) => {
    setEditingIdx(null);
    setSelectedIdxs((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedIdxRef.current !== null) {
        const start = Math.min(lastSelectedIdxRef.current, idx);
        const end = Math.max(lastSelectedIdxRef.current, idx);
        for (let i = start; i <= end; i++) {
          next.add(i);
        }
      } else if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      lastSelectedIdxRef.current = idx;
      return next;
    });
  }, []);

  // Delete / Backspace removes selected blocks when not editing text
  useEffect(() => {
    if (selectedIdxs.size === 0 || editingIdx !== null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        handleDeleteSelected();
      } else if (e.key === "Escape") {
        setSelectedIdxs(new Set());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingIdx, handleDeleteSelected, selectedIdxs]);

  const handleBlockChange = useCallback(
    (idx: number, nextText: string) => {
      const next = [...blocks];
      next[idx] = nextText;
      commitBlocks(next);
    },
    [blocks, commitBlocks],
  );

  const handleFinishEditing = useCallback(
    (idx: number) => {
      setEditingIdx((cur) => (cur === idx ? null : cur));
      const currentVal = blocks[idx];
      if (currentVal !== undefined && !currentVal.trim()) {
        const next = blocks.filter((_, i) => i !== idx);
        commitBlocks(next);
      }
    },
    [blocks, commitBlocks],
  );

  const handleAppendBlock = useCallback(() => {
    setSelectedIdxs(new Set());
    const next = [...blocks, ""];
    setBlocks(next);
    setEditingIdx(next.length - 1);
  }, [blocks]);

  const handleBlockKeyDown = useCallback(
    (idx: number, e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      const text = blocks[idx] ?? "";
      const target = e.currentTarget;

      if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key === "Enter")) {
        e.preventDefault();
        handleFinishEditing(idx);
        return;
      }

      // Enter at end of a bullet item starts a new bullet item block; double-Enter splits paragraphs
      if (
        e.key === "Enter" &&
        !e.shiftKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        target.selectionStart === text.length &&
        target.selectionEnd === text.length
      ) {
        const trimmedStart = text.trimStart();
        const isMultiLineSpecial =
          trimmedStart.startsWith("```") ||
          trimmedStart.startsWith("~~~") ||
          trimmedStart.startsWith("$$");

        if (!isMultiLineSpecial && LIST_ITEM_RE.test(text) && !text.includes("\n")) {
          e.preventDefault();
          const prefixMatch = text.match(/^([-*+])[ \t]+/);
          const next = [...blocks];
          next.splice(idx + 1, 0, prefixMatch ? `${prefixMatch[1]} ` : "");
          commitBlocks(next);
          setEditingIdx(idx + 1);
          return;
        }

        if (!isMultiLineSpecial && (text.endsWith("\n") || /^#{1,6}[ \t]+/.test(trimmedStart))) {
          e.preventDefault();
          const cleaned = text.trimEnd();
          const next = [...blocks];
          next[idx] = cleaned;
          next.splice(idx + 1, 0, "");
          commitBlocks(next);
          setEditingIdx(idx + 1);
          return;
        }
      }

      if (e.key === "Backspace" && text === "" && blocks.length > 0) {
        e.preventDefault();
        const next = blocks.filter((_, i) => i !== idx);
        commitBlocks(next);
        setEditingIdx(idx > 0 ? idx - 1 : next.length > 0 ? 0 : null);
        return;
      }

      if (
        e.key === "ArrowUp" &&
        target.selectionStart === 0 &&
        target.selectionEnd === 0 &&
        idx > 0
      ) {
        e.preventDefault();
        if (!text.trim()) {
          const next = blocks.filter((_, i) => i !== idx);
          commitBlocks(next);
        }
        setEditingIdx(idx - 1);
        return;
      }

      if (
        e.key === "ArrowDown" &&
        target.selectionStart === text.length &&
        target.selectionEnd === text.length &&
        idx < blocks.length - 1
      ) {
        e.preventDefault();
        if (!text.trim()) {
          const next = blocks.filter((_, i) => i !== idx);
          commitBlocks(next);
          setEditingIdx(idx);
        } else {
          setEditingIdx(idx + 1);
        }
      }
    },
    [blocks, commitBlocks, handleFinishEditing],
  );

  return (
    <div className="flex min-h-full flex-col">
      {showFrontmatter && parsed.frontmatterRaw && (
        <div className="mb-1">
          <MarkdownViewer
            content={parsed.frontmatterRaw}
            compact={compact}
            onNavigateWikilink={onNavigateWikilink}
          />
        </div>
      )}

      {/* Bulk selection delete bar */}
      {selectedIdxs.size > 0 && (
        <div className="sticky top-0 z-10 mb-2 flex items-center justify-between gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2]/95 px-2.5 py-1.5 text-[11px] backdrop-blur-sm">
          <span className="font-medium text-[#991B1B]">
            {selectedIdxs.size} item{selectedIdxs.size > 1 ? "s" : ""} selected
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleDeleteSelected}
              className="inline-flex items-center gap-1 rounded-full bg-[#DC2626] px-2.5 py-0.5 text-[11px] font-semibold text-white transition hover:bg-[#B91C1C]"
            >
              <Trash2 className="h-3 w-3" />
              Remove
            </button>
            <button
              type="button"
              onClick={() => setSelectedIdxs(new Set())}
              className="rounded-full p-0.5 text-[#991B1B]/70 transition hover:bg-red-100 hover:text-[#991B1B]"
              title="Clear selection (Esc)"
              aria-label="Clear selection"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Live Notion-style blocks with 1-click delete & multi-select */}
      <div className={compact ? "space-y-1" : "space-y-1.5"}>
        {blocks.map((block, idx) => {
          const isEditing = editingIdx === idx;
          const isSelected = selectedIdxs.has(idx);
          return (
            <div key={idx} className="group relative">
              {isEditing ? (
                <div className="relative pr-7">
                  <AutoResizeTextarea
                    value={block}
                    onChange={(nextVal) => handleBlockChange(idx, nextVal)}
                    onBlur={() => handleFinishEditing(idx)}
                    onKeyDown={(e) => handleBlockKeyDown(idx, e)}
                    className={getBlockInputClasses(block, compact)}
                    placeholder="Write Markdown, $LaTeX$, or [[wikilink]]…"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleDeleteBlock(idx);
                    }}
                    title="Delete block"
                    aria-label="Delete block"
                    className="absolute right-0.5 top-1.5 rounded-md p-1 text-[#94A3B8] transition hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div
                  className={`relative flex items-start gap-1.5 rounded-lg px-1 py-0.5 transition ${
                    isSelected
                      ? "bg-[#FEF2F2]/80 ring-1 ring-[#FCA5A5]"
                      : "hover:bg-[#F8FAFC]"
                  }`}
                >
                  {/* Select checkbox (visible on hover or when selected) */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleSelect(idx, e.shiftKey);
                    }}
                    title="Select item (Shift+click for range)"
                    aria-label="Select item"
                    className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                      isSelected
                        ? "border-[#DC2626] bg-[#DC2626] text-white opacity-100"
                        : selectedIdxs.size > 0
                          ? "border-[#CBD5E1] bg-white text-transparent opacity-100 hover:border-[#94A3B8]"
                          : "border-[#CBD5E1] bg-white text-transparent opacity-0 group-hover:opacity-100 hover:border-[#94A3B8]"
                    }`}
                  >
                    <Check className="h-2.5 w-2.5" />
                  </button>

                  {/* Rendered Markdown block — click to edit inline */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      const el = e.target as HTMLElement | null;
                      if (el?.closest("a, button")) return;
                      if (selectedIdxs.size > 0) {
                        handleToggleSelect(idx, e.shiftKey);
                        return;
                      }
                      setEditingIdx(idx);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setEditingIdx(idx);
                      }
                    }}
                    title="Click to edit"
                    className="min-w-0 flex-1 cursor-text pr-6"
                  >
                    <MarkdownViewer
                      content={block}
                      compact={compact}
                      onNavigateWikilink={onNavigateWikilink}
                    />
                  </div>

                  {/* 1-click delete button on hover */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteBlock(idx);
                    }}
                    title="Remove item"
                    aria-label="Remove item"
                    className="absolute right-1 top-1 rounded-md p-1 text-[#94A3B8] opacity-0 transition hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 focus:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Clickable Notion-style continuation canvas at the bottom */}
      <button
        type="button"
        onClick={handleAppendBlock}
        className="mt-2 flex min-h-[56px] w-full flex-1 items-start gap-1.5 rounded-xl px-1.5 py-2 text-left text-xs text-[#94A3B8] transition hover:bg-[#F8FAFC] hover:text-[#64748B]"
      >
        <Plus className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-65" />
        <span>{blocks.length === 0 ? placeholder : "Click to continue writing…"}</span>
      </button>
      <div ref={bottomAnchorRef} />
    </div>
  );
}
