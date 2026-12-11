"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  FileText,
  HelpCircle,
  Lightbulb,
  Link2,
  MessageSquare,
  Pencil,
  Sigma,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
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
  initialCursorPos = null,
}: {
  value: string;
  onChange: (next: string) => void;
  onBlur: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  className: string;
  placeholder?: string;
  autoFocusEnd?: boolean;
  initialCursorPos?: number | null;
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
    if (typeof initialCursorPos === "number") {
      const clamped = Math.max(0, Math.min(el.value.length, initialCursorPos));
      el.setSelectionRange(clamped, clamped);
    } else if (autoFocusEnd) {
      const pos = el.value.length;
      el.setSelectionRange(pos, pos);
    }
  }, [autoFocusEnd, initialCursorPos]);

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

type NoteCardTone = "question" | "critique" | "project" | "insight" | "note" | "callout";

interface ParsedQuoteCard {
  tone: NoteCardTone;
  badge: string;
  page?: number;
  comment: string;
  quote: string;
  imageAsset?: string;
  htmlAsset?: string;
  calloutTitle?: string;
}

const TONE_STYLES: Record<
  NoteCardTone,
  {
    card: string;
    badge: string;
    quoteBox: string;
    pageChip: string;
    Icon: typeof MessageSquare;
  }
> = {
  question: {
    card: "border-[#DDD6FE] border-l-[#7C3AED] bg-[#F5F3FF]/80 hover:bg-[#F5F3FF]",
    badge: "bg-[#EDE9FE] text-[#6D28D9]",
    quoteBox: "border-[#DDD6FE]/80 bg-white/90 text-[#475569]",
    pageChip: "bg-white/85 text-[#6D28D9] ring-1 ring-[#DDD6FE] hover:bg-[#EDE9FE]",
    Icon: HelpCircle,
  },
  critique: {
    card: "border-[#FECDD3] border-l-[#E11D48] bg-[#FFF1F2]/80 hover:bg-[#FFF1F2]",
    badge: "bg-[#FFE4E6] text-[#BE123C]",
    quoteBox: "border-[#FECDD3]/80 bg-white/90 text-[#475569]",
    pageChip: "bg-white/85 text-[#BE123C] ring-1 ring-[#FECDD3] hover:bg-[#FFE4E6]",
    Icon: AlertTriangle,
  },
  project: {
    card: "border-[#A7F3D0] border-l-[#059669] bg-[#ECFDF5]/80 hover:bg-[#ECFDF5]",
    badge: "bg-[#D1FAE5] text-[#047857]",
    quoteBox: "border-[#A7F3D0]/80 bg-white/90 text-[#475569]",
    pageChip: "bg-white/85 text-[#047857] ring-1 ring-[#A7F3D0] hover:bg-[#D1FAE5]",
    Icon: Lightbulb,
  },
  insight: {
    card: "border-[#FDE68A] border-l-[#D97706] bg-[#FFFBEB]/85 hover:bg-[#FFFBEB]",
    badge: "bg-[#FEF3C7] text-[#B45309]",
    quoteBox: "border-[#FDE68A]/80 bg-white/90 text-[#475569]",
    pageChip: "bg-white/85 text-[#B45309] ring-1 ring-[#FDE68A] hover:bg-[#FEF3C7]",
    Icon: Sparkles,
  },
  note: {
    card: "border-[#BAE6FD] border-l-[#0284C7] bg-[#F0F9FF]/80 hover:bg-[#F0F9FF]",
    badge: "bg-[#E0F2FE] text-[#0369A1]",
    quoteBox: "border-[#BAE6FD]/80 bg-white/90 text-[#475569]",
    pageChip: "bg-white/85 text-[#0369A1] ring-1 ring-[#BAE6FD] hover:bg-[#E0F2FE]",
    Icon: MessageSquare,
  },
  callout: {
    card: "border-[#CCFBF1] border-l-[#0D9488] bg-[#F0FDFA]/70 hover:bg-[#F0FDFA]/95",
    badge: "bg-[#CCFBF1] text-[#0F766E]",
    quoteBox: "border-[#CCFBF1]/80 bg-white/90 text-[#475569]",
    pageChip: "bg-white/85 text-[#0F766E] ring-1 ring-[#CCFBF1] hover:bg-[#CCFBF1]",
    Icon: BookOpen,
  },
};

function classifyQuoteTone(
  rawTag: string,
  rawComment: string,
): { tone: NoteCardTone; badge: string; cleanedComment: string } {
  const tag = rawTag.trim().toLowerCase();
  const comment = rawComment.trim();

  const qMatch = comment.match(/^\*\*Question:\*\*\s*/i);
  if (qMatch) {
    return { tone: "question", badge: "Question", cleanedComment: comment.slice(qMatch[0].length).trim() };
  }
  const cMatch = comment.match(/^\*\*Critique:\*\*\s*/i);
  if (cMatch) {
    return { tone: "critique", badge: "Critique", cleanedComment: comment.slice(cMatch[0].length).trim() };
  }
  const pMatch = comment.match(/^\*\*Project Idea(?:\s*\(([^)]+)\))?:\*\*\s*/i);
  if (pMatch) {
    const proj = pMatch[1] ? ` · ${pMatch[1].replace(/^\[\[|\]\]$/g, "")}` : "";
    return {
      tone: "project",
      badge: `Project Idea${proj}`,
      cleanedComment: comment.slice(pMatch[0].length).trim(),
    };
  }
  const iMatch = comment.match(/^\*\*(?:Insight|Key|Takeaway):\*\*\s*/i);
  if (iMatch) {
    return { tone: "insight", badge: "Key Insight", cleanedComment: comment.slice(iMatch[0].length).trim() };
  }

  if (/critique|red|warning|danger|bug/.test(tag)) {
    return { tone: "critique", badge: "Critique", cleanedComment: comment };
  }
  if (/project|green|idea|tip/.test(tag)) {
    return { tone: "project", badge: "Project Idea", cleanedComment: comment };
  }
  if (/question|purple|violet|ask/.test(tag) || (comment.endsWith("?") && comment.length <= 220)) {
    return { tone: "question", badge: "Question", cleanedComment: comment };
  }
  if (/important|yellow|amber|gold|orange|key/.test(tag)) {
    return { tone: "insight", badge: "Key Insight", cleanedComment: comment };
  }
  return { tone: "note", badge: "Note", cleanedComment: comment };
}

function parseQuoteCardBlock(block: string): ParsedQuoteCard | null {
  const trimmed = block.trim();
  if (!trimmed.startsWith(">")) return null;
  const lines = trimmed.split("\n");
  if (!lines.every((l) => l.trim() === "" || l.trimStart().startsWith(">"))) return null;

  // 1. Obsidian PDF++ callout: > [!PDF|important] [[file.pdf#page=4...|..., p.4]]
  const pdfHeader = lines[0].match(/^>\s*\[!PDF(?:\|([^\]]*))?\][+-]?\s*(.*)$/i);
  if (pdfHeader) {
    const rawTag = pdfHeader[1] || "";
    const rest = pdfHeader[2] || "";
    const pageMatch = rest.match(/#page=(\d+)/i) || rest.match(/,\s*p\.?\s*(\d+)/i);
    const page = pageMatch ? Number(pageMatch[1]) : undefined;

    const quoteLines: string[] = [];
    const commentLines: string[] = [];
    for (let i = 1; i < lines.length; i++) {
      const stripped = lines[i].replace(/^>\s?/, "");
      if (/^>\s?/.test(stripped)) {
        const inner = stripped.replace(/^>\s?/, "").trim();
        if (inner) quoteLines.push(inner);
      } else {
        const c = stripped.trim();
        if (c) commentLines.push(c);
      }
    }
    const quote = quoteLines.join(" ").trim();
    const rawComment = commentLines.join("\n").trim();
    if (!quote && !rawComment) return null;
    const { tone, badge, cleanedComment } = classifyQuoteTone(rawTag, rawComment);
    return { tone, badge, page, comment: cleanedComment, quote };
  }

  // 2a-html. Interactive HTML widget embed: > ![[widget.html]] — *p. 6*
  const strippedLines = lines.map((l) => l.replace(/^>\s?/, ""));
  const firstLine = strippedLines[0]?.trim() || "";
  const studioHtmlMatch = firstLine.match(
    /^!\[\[([^\]|#]+?\.html)(?:\|[^\]]*)?\]\]\s*(?:(?:—|--|-)\s*\*?p\.?\s*(\d+)\*?)?\s*$/i,
  );
  if (studioHtmlMatch) {
    const htmlAsset = studioHtmlMatch[1].trim();
    const page = studioHtmlMatch[2] ? Number(studioHtmlMatch[2]) : undefined;
    const rawComment = strippedLines
      .slice(1)
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n");
    const { tone, badge, cleanedComment } = classifyQuoteTone("", rawComment);
    return { tone, badge, page, comment: cleanedComment, quote: "", htmlAsset };
  }

  // 2a. Socratic Studio Figure Quote -> Note: > ![[slug_p4_abcd1234.jpg]] — *p. 4*
  const studioFigureMatch = firstLine.match(
    /^!\[\[([^\]|#]+?\.(?:jpg|jpeg|png|webp|gif))(?:\|[^\]]*)?\]\]\s*(?:(?:—|--|-)\s*\*?p\.?\s*(\d+)\*?)?\s*$/i,
  );
  if (studioFigureMatch) {
    const imageAsset = studioFigureMatch[1].trim();
    const page = studioFigureMatch[2] ? Number(studioFigureMatch[2]) : undefined;
    const rawComment = strippedLines
      .slice(1)
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n");
    const { tone, badge, cleanedComment } = classifyQuoteTone("", rawComment);
    return { tone, badge, page, comment: cleanedComment, quote: "", imageAsset };
  }

  // 2b. Socratic Studio Quote -> Note: > "verbatim quote" — *p. 4*
  const studioQuoteMatch = firstLine.match(/^"([\s\S]+?)"\s*(?:—|--|-)\s*\*?p\.?\s*(\d+)\*?\s*$/);
  if (studioQuoteMatch) {
    const quote = studioQuoteMatch[1].trim();
    const page = Number(studioQuoteMatch[2]);
    const rawComment = strippedLines
      .slice(1)
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n");
    const { tone, badge, cleanedComment } = classifyQuoteTone("", rawComment);
    return { tone, badge, page, comment: cleanedComment, quote };
  }

  // 3. Generic Obsidian callout: > [!note] Background
  const calloutHeader = lines[0].match(/^>\s*\[!([a-zA-Z0-9_-]+)(?:\|[^\]]*)?\][+-]?\s*(.*)$/);
  if (calloutHeader) {
    const kind = calloutHeader[1].toLowerCase();
    const title = (calloutHeader[2] || kind).trim();
    const bodyText = strippedLines
      .slice(1)
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n");
    if (!bodyText) return null;
    let tone: NoteCardTone = "callout";
    let badge = "Note";
    if (kind === "question") {
      tone = "question";
      badge = "Question";
    } else if (kind === "warning" || kind === "caution" || kind === "danger") {
      tone = "critique";
      badge = "Critique";
    } else if (kind === "tip" || kind === "success") {
      tone = "project";
      badge = "Project Idea";
    } else if (kind === "important") {
      tone = "insight";
      badge = "Key Insight";
    }
    return {
      tone,
      badge,
      comment: bodyText,
      quote: "",
      calloutTitle: title.charAt(0).toUpperCase() + title.slice(1),
    };
  }

  return null;
}

function CollapsibleQuoteCard({
  card,
  compact,
  onNavigateWikilink,
  onJumpToPage,
  onRequestEdit,
}: {
  card: ParsedQuoteCard;
  compact: boolean;
  onNavigateWikilink?: (target: string) => void;
  onJumpToPage?: (page: number) => void;
  onRequestEdit: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const style = TONE_STYLES[card.tone];
  const Icon = style.Icon;
  const hasQuote = Boolean(card.quote);
  const hasImage = Boolean(card.imageAsset);
  const hasHtml = Boolean(card.htmlAsset);
  const isCallout = Boolean(card.calloutTitle);
  const isLongComment = !isCallout && (card.comment.length > 160 || card.comment.includes("\n"));
  const isCollapsible = hasQuote || hasImage || hasHtml || isCallout || isLongComment;

  return (
    <div
      role={isCollapsible ? "button" : undefined}
      tabIndex={isCollapsible ? 0 : undefined}
      onClick={(e) => {
        const el = e.target as HTMLElement | null;
        if (el?.closest("a, button")) return;
        if (isCollapsible) {
          setExpanded((prev) => !prev);
        } else {
          onRequestEdit();
        }
      }}
      onKeyDown={(e) => {
        if (!isCollapsible) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setExpanded((prev) => !prev);
        }
      }}
      className={`rounded-xl border border-l-[3.5px] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all ${style.card} ${
        compact ? "px-3 py-2" : "px-3.5 py-2.5"
      } ${isCollapsible ? "cursor-pointer select-none" : "cursor-text"}`}
    >
      <div className={`${isCallout && !expanded ? "" : "mb-1"} flex items-center justify-between gap-2`}>
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide ${style.badge}`}
          >
            <Icon className="h-2.5 w-2.5 shrink-0" />
            <span>{card.badge}</span>
          </span>
          {isCallout && card.calloutTitle && (
            <span className="truncate text-[12.5px] font-semibold text-[#0F172A]">
              {card.calloutTitle}
            </span>
          )}
          {card.page !== undefined && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onJumpToPage?.(card.page!);
              }}
              title={onJumpToPage ? `Jump PDF to page ${card.page}` : `Page ${card.page}`}
              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium transition ${style.pageChip} ${
                onJumpToPage ? "cursor-pointer" : "cursor-default"
              }`}
            >
              p. {card.page}
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {isCollapsible && (
            <span className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium text-[#64748B]">
              <span>
                {isCallout
                  ? expanded
                    ? "Hide"
                    : "Details"
                  : hasHtml
                    ? expanded
                      ? "Hide interactive"
                      : "Interactive"
                    : hasImage
                      ? expanded
                        ? "Hide figure"
                        : "Figure"
                      : isLongComment
                        ? expanded
                          ? "Less"
                          : "Details"
                        : expanded
                          ? "Hide quote"
                          : "Quote"}
              </span>
              <ChevronDown
                className={`h-3 w-3 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
              />
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRequestEdit();
            }}
            title="Edit raw Markdown"
            aria-label="Edit raw Markdown"
            className="rounded-md p-1 text-[#94A3B8] opacity-0 transition hover:bg-white/80 hover:text-[#334155] group-hover:opacity-100 focus:opacity-100"
          >
            <Pencil className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Callout cards hide details until clicked; quote/figure cards show concise comment (clamped if long) */}
      {isCallout ? (
        expanded && card.comment ? (
          <div
            className={`mt-2 rounded-lg border px-2.5 py-2 select-text ${style.quoteBox} ${
              compact ? "text-[12px] leading-snug text-[#0F172A]" : "text-[13px] leading-relaxed text-[#0F172A]"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <MarkdownViewer
              content={card.comment}
              compact={compact}
              onNavigateWikilink={onNavigateWikilink}
            />
          </div>
        ) : null
      ) : (
        <div
          className={`${
            compact ? "text-[12.5px] leading-snug text-[#0F172A]" : "text-[13.5px] leading-relaxed text-[#0F172A]"
          } ${isLongComment && !expanded ? "line-clamp-2" : ""}`}
        >
          {card.comment ? (
            <MarkdownViewer
              content={card.comment}
              compact={compact}
              onNavigateWikilink={onNavigateWikilink}
            />
          ) : hasImage ? (
            <p className="italic text-[#64748B]">
              Cropped figure{card.page !== undefined ? ` (p. ${card.page})` : ""} — click to view
            </p>
          ) : (
            <p className="line-clamp-2 italic text-[#64748B]">“{card.quote}”</p>
          )}
        </div>
      )}

      {hasHtml && expanded && card.htmlAsset && (
        <div
          className={`mt-2 overflow-hidden rounded-lg border bg-white ${style.quoteBox}`}
          onClick={(e) => e.stopPropagation()}
        >
          <iframe
            src={`/api/studio/papers/assets/${encodeURIComponent(card.htmlAsset)}`}
            title={card.comment || `Interactive visual from page ${card.page ?? ""}`}
            sandbox="allow-scripts"
            className="h-[430px] w-full border-0 bg-white"
          />
        </div>
      )}

      {hasImage && expanded && card.imageAsset && (
        <div
          className={`mt-2 overflow-hidden rounded-lg border p-1.5 ${style.quoteBox}`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/studio/papers/assets/${encodeURIComponent(card.imageAsset)}`}
            alt={card.comment || `Figure from page ${card.page ?? ""}`}
            className="max-h-[420px] w-full rounded-md bg-white object-contain"
          />
        </div>
      )}

      {hasQuote && expanded && (
        <div
          className={`mt-2 rounded-lg border px-2.5 py-2 text-[11.5px] italic leading-relaxed select-text ${style.quoteBox}`}
          onClick={(e) => e.stopPropagation()}
        >
          “{card.quote}”
        </div>
      )}
    </div>
  );
}

export function LiveMarkdownEditor({
  value,
  onChange,
  compact = false,
  onNavigateWikilink,
  onJumpToPage,
  showFrontmatter = true,
  placeholder = "Click to write Markdown, LaTeX ($...$), or [[wikilinks]]…",
}: {
  value: string;
  onChange: (nextMarkdown: string) => void;
  compact?: boolean;
  onNavigateWikilink?: (target: string) => void;
  onJumpToPage?: (page: number) => void;
  showFrontmatter?: boolean;
  placeholder?: string;
}) {
  const parsed = useMemo(() => splitDocument(value), [value]);
  const parsedBlocks = useMemo(() => splitMarkdownBlocks(parsed.body), [parsed.body]);

  const [blocks, setBlocks] = useState<string[]>(parsedBlocks);
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editingCursorPos, setEditingCursorPos] = useState<number | null>(null);
  const [editingKind, setEditingKind] = useState<"markdown" | "latex" | "link">("markdown");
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
      setEditingCursorPos(null);
      const currentVal = blocks[idx];
      const trimmed = (currentVal ?? "").trim();
      const isEmptyTemplate =
        !trimmed ||
        trimmed === "$$\n$$" ||
        trimmed === "$$" ||
        trimmed === "[[]]" ||
        trimmed === "[](https://)";
      if (currentVal !== undefined && isEmptyTemplate) {
        const next = blocks.filter((_, i) => i !== idx);
        commitBlocks(next);
      }
    },
    [blocks, commitBlocks],
  );

  const handleAppendBlock = useCallback(
    (kind: "markdown" | "latex" | "link" = "markdown") => {
      setSelectedIdxs(new Set());
      const template = kind === "latex" ? "$$\n\n$$" : kind === "link" ? "[[]]" : "";
      const cursor = kind === "latex" ? 3 : kind === "link" ? 2 : 0;
      const next = [...blocks, template];
      setBlocks(next);
      setEditingKind(kind);
      setEditingCursorPos(cursor);
      setEditingIdx(next.length - 1);
    },
    [blocks],
  );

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
      <div className={compact ? "space-y-1.5" : "space-y-2"}>
        {blocks.map((block, idx) => {
          const isEditing = editingIdx === idx;
          const isSelected = selectedIdxs.has(idx);
          const quoteCard = !isEditing ? parseQuoteCardBlock(block) : null;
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
                    initialCursorPos={editingCursorPos}
                    placeholder={
                      editingKind === "latex"
                        ? "Type LaTeX equation (⌘+Enter to render)…"
                        : editingKind === "link"
                          ? "Type [[Concept or Paper]] or [label](https://…)…"
                          : "Write Markdown text, bullets, or headings…"
                    }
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
                  className={`relative flex items-start gap-1.5 rounded-xl px-1 py-0.5 transition ${
                    isSelected
                      ? "bg-[#FEF2F2]/80 ring-1 ring-[#FCA5A5]"
                      : quoteCard
                        ? ""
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
                    className={`mt-1.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                      isSelected
                        ? "border-[#DC2626] bg-[#DC2626] text-white opacity-100"
                        : selectedIdxs.size > 0
                          ? "border-[#CBD5E1] bg-white text-transparent opacity-100 hover:border-[#94A3B8]"
                          : "border-[#CBD5E1] bg-white text-transparent opacity-0 group-hover:opacity-100 hover:border-[#94A3B8]"
                    }`}
                  >
                    <Check className="h-2.5 w-2.5" />
                  </button>

                  {quoteCard ? (
                    <div className="min-w-0 flex-1 pr-6">
                      <CollapsibleQuoteCard
                        card={quoteCard}
                        compact={compact}
                        onNavigateWikilink={onNavigateWikilink}
                        onJumpToPage={onJumpToPage}
                        onRequestEdit={() => setEditingIdx(idx)}
                      />
                    </div>
                  ) : (
                    /* Rendered Markdown block — click to edit inline */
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
                  )}

                  {/* 1-click delete button on hover */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteBlock(idx);
                    }}
                    title="Remove item"
                    aria-label="Remove item"
                    className="absolute right-1 top-1.5 rounded-md p-1 text-[#94A3B8] opacity-0 transition hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 focus:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Separate quick-insert bar for Markdown, LaTeX, and Links */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pt-1">
        <button
          type="button"
          onClick={() => handleAppendBlock("markdown")}
          className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-1 text-[11px] font-medium text-[#475569] transition hover:border-[#CBD5E1] hover:bg-white hover:text-[#0F172A]"
          title="Add Markdown text, heading, or bullet"
        >
          <FileText className="h-3 w-3 text-[#64748B]" />
          <span>Markdown</span>
        </button>
        <button
          type="button"
          onClick={() => handleAppendBlock("latex")}
          className="inline-flex items-center gap-1 rounded-full border border-[#DDD6FE] bg-[#F5F3FF]/80 px-2.5 py-1 text-[11px] font-medium text-[#6D28D9] transition hover:bg-[#EDE9FE]"
          title="Add a LaTeX equation block ($$…$$)"
        >
          <Sigma className="h-3 w-3" />
          <span>LaTeX</span>
        </button>
        <button
          type="button"
          onClick={() => handleAppendBlock("link")}
          className="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-[#F0FDFA]/85 px-2.5 py-1 text-[11px] font-medium text-[#0F766E] transition hover:bg-[#CCFBF1]"
          title="Add a [[wikilink]] to a paper/concept or a Markdown URL"
        >
          <Link2 className="h-3 w-3" />
          <span>Link</span>
        </button>
      </div>
      <div ref={bottomAnchorRef} />
    </div>
  );
}
