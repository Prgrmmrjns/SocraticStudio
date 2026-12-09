"use client";

import "katex/dist/katex.min.css";
import Link from "next/link";
import { useMemo } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import YAML from "yaml";

interface ParsedFrontmatter {
  status?: string;
  year?: string;
  venue?: string;
  projects: Array<{ label: string; target: string }>;
}

function cleanWikilinkLabel(raw: string): string {
  const trimmed = raw.trim();
  const inner =
    trimmed.startsWith("[[") && trimmed.endsWith("]]")
      ? trimmed.slice(2, -2).trim()
      : trimmed;
  const [target, alias] = inner.split("|");
  return (alias || target || "").trim();
}

function cleanWikilinkTarget(raw: string): string {
  const trimmed = raw.trim();
  const inner =
    trimmed.startsWith("[[") && trimmed.endsWith("]]")
      ? trimmed.slice(2, -2).trim()
      : trimmed;
  const base = inner.split("|")[0]?.split("#")[0]?.trim() || "";
  return base;
}

function flattenYamlStrings(val: unknown): string[] {
  if (val == null) return [];
  if (typeof val === "string" || typeof val === "number") {
    const s = String(val).trim();
    return s ? [s] : [];
  }
  if (Array.isArray(val)) {
    const out: string[] = [];
    for (const item of val) {
      out.push(...flattenYamlStrings(item));
    }
    return out;
  }
  return [];
}

function splitFrontmatter(raw: string): {
  frontmatter: ParsedFrontmatter | null;
  body: string;
} {
  const text = raw.replace(/^\uFEFF/, "");
  const match = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) {
    return { frontmatter: null, body: text };
  }

  const yamlBlock = match[1];
  const body = text.slice(match[0].length);

  try {
    const parsed = YAML.parse(yamlBlock);
    if (!parsed || typeof parsed !== "object") {
      return { frontmatter: null, body };
    }
    const obj = parsed as Record<string, unknown>;
    const statusRaw = obj.status;
    const yearRaw = obj.year;
    const venueRaw = obj.venue;
    const projectsRaw = obj.projects ?? obj.project;

    const status =
      typeof statusRaw === "string" && statusRaw.trim() ? statusRaw.trim() : undefined;
    const year =
      typeof yearRaw === "number" || (typeof yearRaw === "string" && yearRaw.trim())
        ? String(yearRaw).trim()
        : undefined;
    const venue =
      typeof venueRaw === "string" && venueRaw.trim() ? venueRaw.trim() : undefined;
    const seenProjects = new Set<string>();
    const projects: Array<{ label: string; target: string }> = [];
    for (const rawProj of flattenYamlStrings(projectsRaw)) {
      const label = cleanWikilinkLabel(rawProj);
      const target = cleanWikilinkTarget(rawProj) || label;
      if (!label) continue;
      const key = `${target.toLowerCase()}::${label.toLowerCase()}`;
      if (seenProjects.has(key)) continue;
      seenProjects.add(key);
      projects.push({ label, target });
    }

    if (!status && !year && !venue && projects.length === 0) {
      return { frontmatter: null, body };
    }
    return {
      frontmatter: { status, year, venue, projects },
      body,
    };
  } catch {
    return { frontmatter: null, body };
  }
}

function encodeWikilinkTarget(target: string): string {
  return encodeURIComponent(target).replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function escapeMarkdownLinkLabel(label: string): string {
  return label.replace(/([\\\[\]])/g, "\\$1");
}

/**
 * Strip `<!-- project-graph:start --> ... <!-- project-graph:end -->` blocks and
 * convert `[[Target]]` / `[[Target|Alias]]` into `[Alias](wikilink://Target)`
 * while preserving fenced code blocks, inline code, and LaTeX math (`$...$` / `$$...$$`).
 */
function preprocessMarkdown(rawBody: string): string {
  const lines = rawBody.split(/\r?\n/);
  const segments: Array<{ fenced: boolean; text: string }> = [];
  let buf: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  const flush = (fenced: boolean) => {
    if (buf.length > 0) {
      segments.push({ fenced, text: buf.join("\n") });
      buf = [];
    }
  };

  for (const line of lines) {
    if (!inFence) {
      const openMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})/);
      if (openMatch) {
        flush(false);
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        buf.push(line);
        continue;
      }
      buf.push(line);
    } else {
      buf.push(line);
      const closeMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/);
      if (
        closeMatch &&
        closeMatch[1][0] === fenceChar &&
        closeMatch[1].length >= fenceLen
      ) {
        flush(true);
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
    }
  }
  flush(inFence);

  return segments
    .map((seg) => (seg.fenced ? seg.text : transformInlineSegment(seg.text)))
    .join("\n");
}

/**
 * Clean Obsidian callout syntax (`> [!PDF|important] [[file.pdf#page=2...|..., p.2]]`,
 * `> [!note] Title`, `> [!tip]- ...`) into minimal, readable Markdown blockquotes
 * without exposing raw `[!...]` tags or verbose PDF selection URLs.
 */
function normalizeObsidianCallouts(input: string): string {
  const lines = input.split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Match Obsidian PDF callout header: > [!PDF|...] [[...]]
    const pdfCalloutMatch = line.match(/^>\s*\[!PDF(?:\|[^\]]*)?\][+-]?\s*(.*)$/i);
    if (pdfCalloutMatch) {
      const restHeader = pdfCalloutMatch[1] || "";
      const pageMatch =
        restHeader.match(/#page=(\d+)/i) || restHeader.match(/,\s*p\.?\s*(\d+)/i);
      const pageLabel = pageMatch ? `p. ${pageMatch[1]}` : "";

      const quoteLines: string[] = [];
      const commentLines: string[] = [];
      i++;
      while (i < lines.length && /^>/.test(lines[i])) {
        const stripped = lines[i].replace(/^>\s?/, "");
        if (/^>\s?/.test(stripped)) {
          const inner = stripped.replace(/^>\s?/, "").trim();
          if (inner) quoteLines.push(inner);
        } else {
          const trimmed = stripped.trim();
          if (trimmed) commentLines.push(trimmed);
        }
        i++;
      }

      if (quoteLines.length > 0) {
        const joinedQuote = quoteLines.join(" ");
        const suffix = pageLabel ? ` — *${pageLabel}*` : "";
        out.push(`> "${joinedQuote}"${suffix}`);
        if (commentLines.length > 0) {
          out.push(">");
          for (const cl of commentLines) {
            out.push(`> ${cl}`);
          }
        }
      } else if (commentLines.length > 0) {
        for (const cl of commentLines) {
          out.push(`> ${cl}`);
        }
      }
      continue;
    }

    // Match generic Obsidian callout header: > [!note|...] Title or > [!tip]- Text
    const genericCalloutMatch = line.match(/^>\s*\[!([a-zA-Z0-9_-]+)(?:\|[^\]]*)?\][+-]?\s*(.*)$/);
    if (genericCalloutMatch) {
      const title = (genericCalloutMatch[2] || "").trim();
      if (title) {
        out.push(`> **${title}**`);
      }
      i++;
      continue;
    }

    out.push(line);
    i++;
  }

  return out.join("\n");
}

/**
 * Format `<!-- science-graph:start --> ... <!-- science-graph:end -->` provenance blocks
 * into clean bulleted items with clickable paper wikilinks and escaped angle-bracket tokens
 * like `<MASK>` so they render crisply without raw HTML comments or swallowed tags.
 */
function normalizeScienceGraphBlocks(input: string): string {
  return input.replace(
    /<!--\s*science-graph:start\s*-->([\s\S]*?)<!--\s*science-graph:end\s*-->/gi,
    (_match, inner: string) => {
      const lines = inner
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) return "";

      const formatted = lines.map((rawLine) => {
        // Strip leading markdown bullet if already present
        const line = rawLine.replace(/^[-*]\s+/, "");
        // Escape uppercase/token angle brackets like <MASK>, <CLS>, <PAD> into inline code
        const safeLine = line.replace(/<([A-Z][A-Z0-9_/-]{1,20})>/g, "`<$1>`");

        // Match: slug (meta, p. N): description   OR   [[slug]] (meta): description
        const m = safeLine.match(
          /^(?:\[\[([^\]]+)\]\]|([a-z0-9][a-z0-9._-]{2,}))\s*(?:\(([^)]+)\))?\s*:\s*(.+)$/i,
        );
        if (m) {
          const target = (m[1] || m[2] || "").trim();
          const meta = (m[3] || "").trim();
          const bodyText = (m[4] || "").trim();
          const metaPart = meta ? ` *(${meta})*` : "";
          return `- [[${target}]]${metaPart} — ${bodyText}`;
        }
        return `- ${safeLine}`;
      });

      return `\n${formatted.join("\n")}\n`;
    },
  );
}

function transformInlineSegment(input: string): string {
  // Remove auto-generated project-graph comment blocks cleanly, format science-graph blocks,
  // and normalize Obsidian callouts
  const text = normalizeObsidianCallouts(
    normalizeScienceGraphBlocks(
      input.replace(
        /<!--\s*project-graph:start\s*-->[\s\S]*?<!--\s*project-graph:end\s*-->\s*/gi,
        "",
      ),
    ),
  );

  let out = "";
  let i = 0;
  const n = text.length;

  while (i < n) {
    const ch = text[i];

    // Escaped character
    if (ch === "\\" && i + 1 < n) {
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }

    // Inline code span (`...` or ``...``)
    if (ch === "`") {
      let ticks = 1;
      while (i + ticks < n && text[i + ticks] === "`") ticks++;
      const delim = "`".repeat(ticks);
      let closeIdx = text.indexOf(delim, i + ticks);
      // Ensure closing delimiter has exact same tick count
      while (closeIdx !== -1) {
        const beforeIsTick = closeIdx > 0 && text[closeIdx - 1] === "`";
        const afterIsTick =
          closeIdx + ticks < n && text[closeIdx + ticks] === "`";
        if (!beforeIsTick && !afterIsTick) break;
        closeIdx = text.indexOf(delim, closeIdx + 1);
      }
      if (closeIdx !== -1) {
        out += text.slice(i, closeIdx + ticks);
        i = closeIdx + ticks;
        continue;
      }
      out += delim;
      i += ticks;
      continue;
    }

    // Display math ($$...$$)
    if (ch === "$" && i + 1 < n && text[i + 1] === "$") {
      let j = i + 2;
      let found = -1;
      while (j < n - 1) {
        if (text[j] === "\\") {
          j += 2;
          continue;
        }
        if (text[j] === "$" && text[j + 1] === "$") {
          found = j;
          break;
        }
        j++;
      }
      if (found !== -1) {
        out += text.slice(i, found + 2);
        i = found + 2;
        continue;
      }
      out += "$$";
      i += 2;
      continue;
    }

    // Inline math ($...$) — single paragraph, not preceded by another $
    if (ch === "$" && i + 1 < n && text[i + 1] !== "$" && text[i + 1] !== "\n") {
      let j = i + 1;
      let found = -1;
      while (j < n) {
        if (text[j] === "\\") {
          j += 2;
          continue;
        }
        if (text[j] === "\n" && text[j + 1] === "\n") {
          break;
        }
        if (text[j] === "$" && text[j + 1] !== "$") {
          found = j;
          break;
        }
        j++;
      }
      if (found !== -1 && found > i + 1) {
        out += text.slice(i, found + 1);
        i = found + 1;
        continue;
      }
      out += "$";
      i += 1;
      continue;
    }

    // Wikilink [[Target]] or [[Target|Alias]]
    if (ch === "[" && i + 1 < n && text[i + 1] === "[") {
      const closeIdx = text.indexOf("]]", i + 2);
      const nlIdx = text.indexOf("\n", i + 2);
      if (closeIdx !== -1 && (nlIdx === -1 || closeIdx < nlIdx)) {
        const inner = text.slice(i + 2, closeIdx).trim();
        if (inner && !inner.includes("[")) {
          const pipeIdx = inner.indexOf("|");
          const rawTarget = (
            pipeIdx === -1 ? inner : inner.slice(0, pipeIdx)
          ).trim();
          const alias = (
            pipeIdx === -1 ? "" : inner.slice(pipeIdx + 1)
          ).trim();
          const target = rawTarget.split("#")[0].trim() || rawTarget;
          const display = alias || target || rawTarget;
          if (target) {
            out += `[${escapeMarkdownLinkLabel(display)}](wikilink://${encodeWikilinkTarget(target)})`;
            i = closeIdx + 2;
            continue;
          }
        }
      }
    }

    out += ch;
    i += 1;
  }

  return out;
}

function statusPillClasses(status: string): string {
  const s = status.toLowerCase();
  if (s === "done") return "border-[#99F6E4] bg-[#F0FDFA] text-[#0D9488]";
  if (s === "reading") return "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]";
  return "border-[#E2E8F0] bg-[#FAFAF8] text-[#64748B]";
}

export function MarkdownViewer({
  content,
  showFrontmatter = false,
  compact = false,
  onNavigateWikilink,
}: {
  content: string;
  showFrontmatter?: boolean;
  compact?: boolean;
  onNavigateWikilink?: (target: string) => void;
}) {
  const { frontmatter, processed } = useMemo(() => {
    const { frontmatter: fm, body } = splitFrontmatter(content || "");
    return {
      frontmatter: fm,
      processed: preprocessMarkdown(body),
    };
  }, [content]);

  const components = useMemo<Components>(
    () => ({
      a({ href, children, ...props }) {
        if (href && href.startsWith("wikilink://")) {
          const raw = href.slice("wikilink://".length);
          let decoded = raw;
          try {
            decoded = decodeURIComponent(raw);
          } catch {
            decoded = raw;
          }
          const pillClass =
            "socratic-wikilink mx-0.5 inline-flex max-w-full items-center rounded-md border border-[#99F6E4] bg-[#F0FDFA] px-1.5 py-0.5 align-baseline text-[0.88em] font-medium leading-tight text-[#0D9488] no-underline transition hover:bg-[#CCFBF1] hover:text-[#0F766E]";

          if (onNavigateWikilink) {
            return (
              <button
                type="button"
                onClick={() => onNavigateWikilink(decoded)}
                title={`Open ${decoded}`}
                className={pillClass}
              >
                {children}
              </button>
            );
          }

          return (
            <Link
              href={`/graph?focus=${encodeURIComponent(decoded)}`}
              title={`Inspect ${decoded} in Graph`}
              className={pillClass}
            >
              {children}
            </Link>
          );
        }

        const isExternal = Boolean(href && /^https?:\/\//i.test(href));
        return (
          <a
            href={href}
            target={isExternal ? "_blank" : undefined}
            rel={isExternal ? "noopener noreferrer" : undefined}
            {...props}
          >
            {children}
          </a>
        );
      },
      table({ children, ...props }) {
        return (
          <div className="my-3 w-full max-w-full overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white">
            <table {...props}>{children}</table>
          </div>
        );
      },
    }),
    [onNavigateWikilink],
  );

  const hasMeta =
    showFrontmatter &&
    frontmatter &&
    (frontmatter.status ||
      frontmatter.year ||
      frontmatter.venue ||
      frontmatter.projects.length > 0);

  return (
    <div className="min-w-0 max-w-full">
      {hasMeta && frontmatter && (
        <div className="mb-4 flex flex-wrap items-center gap-1.5 border-b border-[#F1F5F9] pb-3">
          {frontmatter.status && (
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusPillClasses(frontmatter.status)}`}
            >
              {frontmatter.status}
            </span>
          )}
          {frontmatter.year && (
            <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-0.5 font-mono-code text-[11px] text-[#475569]">
              {frontmatter.year}
            </span>
          )}
          {frontmatter.venue && (
            <span className="inline-flex max-w-full items-center truncate rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-0.5 text-[11px] text-[#475569]">
              {frontmatter.venue}
            </span>
          )}
          {frontmatter.projects.map((proj) =>
            onNavigateWikilink ? (
              <button
                key={`${proj.target}-${proj.label}`}
                type="button"
                onClick={() => onNavigateWikilink(proj.target)}
                className="inline-flex max-w-full items-center truncate rounded-full border border-[#E2E8F0] bg-[#EFF6FF]/70 px-2.5 py-0.5 text-[11px] font-medium text-[#1E3A5F] transition hover:border-[#1E3A5F]/40 hover:bg-[#EFF6FF]"
              >
                {proj.label}
              </button>
            ) : (
              <Link
                key={`${proj.target}-${proj.label}`}
                href={`/graph?focus=${encodeURIComponent(proj.target)}`}
                className="inline-flex max-w-full items-center truncate rounded-full border border-[#E2E8F0] bg-[#EFF6FF]/70 px-2.5 py-0.5 text-[11px] font-medium text-[#1E3A5F] transition hover:border-[#1E3A5F]/40 hover:bg-[#EFF6FF]"
              >
                {proj.label}
              </Link>
            ),
          )}
        </div>
      )}

      {processed.trim().length === 0 ? (
        <p className="text-xs italic text-[#94A3B8]">Empty note.</p>
      ) : (
        <div
          className={`socratic-prose ${compact ? "socratic-prose-compact" : ""}`}
        >
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}
            urlTransform={(url) =>
              url.startsWith("wikilink://") ? url : defaultUrlTransform(url)
            }
            components={components}
          >
            {processed}
          </ReactMarkdown>
        </div>
      )}
    </div>
  );
}
