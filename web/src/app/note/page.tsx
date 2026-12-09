"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  Code2,
  FileText,
  Loader2,
  Sparkles,
} from "lucide-react";
import { LiveMarkdownEditor } from "@/components/LiveMarkdownEditor";
import {
  fetchGraph,
  fetchMarkdownNote,
  fetchNoteBacklinks,
  saveMarkdownNote,
  type BacklinkItem,
  type GraphNode,
  type NoteBacklinksResponse,
} from "@/lib/studioApi";

function kindDotColor(kind: string): string {
  if (kind === "thesis_hub") return "#D95F38";
  if (kind === "chapter") return "#C27803";
  if (kind === "project") return "#1E3A5F";
  if (kind === "paper") return "#0D9488";
  return "#64748B";
}

function kindShortLabel(kind: string): string {
  if (kind === "thesis_hub") return "Thesis";
  if (kind === "chapter") return "Chapter";
  if (kind === "project") return "Project";
  if (kind === "paper") return "Paper";
  return "Concept";
}

function itemHref(item: Pick<BacklinkItem, "id" | "kind" | "rel_path" | "slug">): string {
  if (item.kind === "paper" && item.slug) {
    return `/paper/${encodeURIComponent(item.slug)}`;
  }
  if (item.rel_path) {
    return `/note?path=${encodeURIComponent(item.rel_path)}`;
  }
  return `/graph?focus=${encodeURIComponent(item.id)}`;
}

function bodyStartsWithH1(markdown: string): boolean {
  const stripped = markdown
    .replace(/^\uFEFF/, "")
    .replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "")
    .trimStart();
  return /^#[ \t]+\S/.test(stripped);
}

function normalizeLookupKey(s: string): string {
  return s.toLowerCase().replace(/[\s_-]+/g, "");
}

function NotePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const relPath = (searchParams.get("path") || "").trim();

  const [title, setTitle] = useState<string>("");
  const [content, setContent] = useState<string>("");
  const [savedContent, setSavedContent] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState<"live" | "raw">("live");
  const [saving, setSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<boolean>(false);

  const [backlinksData, setBacklinksData] = useState<NoteBacklinksResponse | null>(null);
  const [graphNodes, setGraphNodes] = useState<GraphNode[]>([]);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastReloadRef = useRef(0);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, []);

  const loadNote = useCallback(async () => {
    if (!relPath) {
      setLoading(false);
      setError(null);
      setTitle("");
      setContent("");
      setSavedContent("");
      setBacklinksData(null);
      return;
    }

    setLoading(true);
    setError(null);
    setSaveError(null);

    const [noteRes, backlinksRes, graphRes] = await Promise.allSettled([
      fetchMarkdownNote(relPath),
      fetchNoteBacklinks(relPath),
      fetchGraph(),
    ]);

    if (noteRes.status === "fulfilled") {
      setTitle(noteRes.value.title);
      setContent(noteRes.value.content);
      setSavedContent(noteRes.value.content);
    } else {
      const msg =
        noteRes.reason instanceof Error
          ? noteRes.reason.message
          : "Failed to load Markdown note";
      setError(msg);
      setTitle("");
      setContent("");
      setSavedContent("");
    }

    if (backlinksRes.status === "fulfilled") {
      setBacklinksData(backlinksRes.value);
    } else {
      setBacklinksData(null);
    }

    if (graphRes.status === "fulfilled") {
      setGraphNodes(graphRes.value.nodes || []);
    }

    setLoading(false);
  }, [relPath]);

  useEffect(() => {
    setMode("live");
    loadNote();
    const onWorkspaceChanged = () => {
      const ts = Date.now();
      if (ts - lastReloadRef.current < 80) return;
      lastReloadRef.current = ts;
      setMode("live");
      loadNote();
    };
    window.addEventListener("home:workspace-changed", onWorkspaceChanged);
    window.addEventListener("socratic:workspace-changed", onWorkspaceChanged);
    return () => {
      window.removeEventListener("home:workspace-changed", onWorkspaceChanged);
      window.removeEventListener("socratic:workspace-changed", onWorkspaceChanged);
    };
  }, [loadNote]);

  useEffect(() => {
    if (mode === "raw") {
      const id = setTimeout(() => textareaRef.current?.focus(), 20);
      return () => clearTimeout(id);
    }
  }, [mode]);

  const isDirty = content !== savedContent;

  const handleSave = useCallback(async () => {
    if (!relPath || saving || content === savedContent) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setSaving(true);
    setSaveError(null);
    try {
      await saveMarkdownNote(relPath, content);
      setSavedContent(content);
      setSavedToast(true);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setSavedToast(false), 2000);

      // Refresh backlinks & graph links quietly after save
      const [blRes, grRes] = await Promise.allSettled([
        fetchNoteBacklinks(relPath),
        fetchGraph(),
      ]);
      if (blRes.status === "fulfilled") setBacklinksData(blRes.value);
      if (grRes.status === "fulfilled") setGraphNodes(grRes.value.nodes || []);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Failed to save note");
    } finally {
      setSaving(false);
    }
  }, [relPath, content, savedContent, saving]);

  // Debounced auto-save to .md file
  useEffect(() => {
    if (!relPath || !isDirty) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void handleSave();
    }, 650);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [handleSave, isDirty, relPath]);

  // Cmd+S / Ctrl+S shortcut
  useEffect(() => {
    if (!relPath) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [relPath, handleSave]);

  const currentNode = useMemo(() => {
    if (!relPath || graphNodes.length === 0) return null;
    const normPath = relPath.replace(/\\/g, "/").toLowerCase();
    return (
      graphNodes.find(
        (n) => n.rel_path && n.rel_path.replace(/\\/g, "/").toLowerCase() === normPath,
      ) ||
      (backlinksData?.node_id
        ? graphNodes.find((n) => n.id === backlinksData.node_id) || null
        : null)
    );
  }, [relPath, graphNodes, backlinksData?.node_id]);

  const handleNavigateWikilink = useCallback(
    (rawTarget: string) => {
      const target = rawTarget.split("|")[0]?.split("#")[0]?.trim() || rawTarget.trim();
      if (!target) return;
      const lower = target.toLowerCase();
      const norm = normalizeLookupKey(target);

      const candidates: Array<{
        id: string;
        label: string;
        kind: string;
        rel_path?: string;
        slug?: string;
      }> = [
        ...(backlinksData?.outlinks || []),
        ...(backlinksData?.backlinks || []),
        ...graphNodes,
      ];

      const matchExact = candidates.find((c) => {
        if (c.id.toLowerCase() === lower) return true;
        if (c.slug && c.slug.toLowerCase() === lower) return true;
        if (c.label.toLowerCase() === lower) return true;
        if (c.rel_path) {
          const rp = c.rel_path.replace(/\\/g, "/");
          const base = rp.split("/").pop()?.replace(/\.md$/i, "") || "";
          if (rp.toLowerCase() === lower || base.toLowerCase() === lower) return true;
        }
        return false;
      });

      const match =
        matchExact ||
        candidates.find((c) => {
          if (normalizeLookupKey(c.label) === norm) return true;
          if (c.slug && normalizeLookupKey(c.slug) === norm) return true;
          if (c.rel_path) {
            const base = c.rel_path.split("/").pop()?.replace(/\.md$/i, "") || "";
            if (normalizeLookupKey(base) === norm) return true;
          }
          return false;
        });

      if (match) {
        router.push(itemHref(match));
      } else {
        router.push(`/graph?focus=${encodeURIComponent(target)}`);
      }
    },
    [backlinksData, graphNodes, router],
  );

  const handleBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push("/graph");
    }
  };

  const graphFocusTarget =
    backlinksData?.node_id || currentNode?.id || title || relPath;
  const showFallbackTitle =
    Boolean(title) && mode === "live" && !bodyStartsWithH1(content);

  const backlinks = backlinksData?.backlinks ?? [];
  const outlinks = backlinksData?.outlinks ?? [];

  return (
    <div className="min-h-[calc(100vh-3.1rem)] bg-[#FAFAF8] px-3 py-5 sm:px-6 sm:py-7">
      <div className="mx-auto max-w-[760px] space-y-5">
        {/* Top Action Bar */}
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-[#334155] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-[#CBD5E1] hover:text-[#0F172A]"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-[#64748B]" />
              <span>Back</span>
            </button>

            {relPath && (
              <span
                title={relPath}
                className="font-mono-code inline-flex max-w-[200px] items-center truncate rounded-full border border-[#E2E8F0] bg-white/80 px-2.5 py-1 text-[11px] text-[#64748B] sm:max-w-[300px]"
              >
                {relPath}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {saving || isDirty ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-medium text-[#64748B]">
                <Loader2 className="h-3 w-3 animate-spin text-[#0D9488]" />
                Saving…
              </span>
            ) : savedToast ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2.5 py-1 text-[11px] font-medium text-[#0D9488]">
                <Check className="h-3 w-3" />
                Saved
              </span>
            ) : null}

            {relPath && !error && (
              <div
                role="tablist"
                aria-label="Note view mode"
                className="flex items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/80 p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "live"}
                  onClick={() => setMode("live")}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    mode === "live"
                      ? "bg-white text-[#0F172A] shadow-sm"
                      : "text-[#64748B] hover:text-[#0F172A]"
                  }`}
                >
                  <Sparkles className="h-3 w-3 text-[#0D9488]" />
                  Live
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "raw"}
                  onClick={() => setMode("raw")}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    mode === "raw"
                      ? "bg-white text-[#0F172A] shadow-sm"
                      : "text-[#64748B] hover:text-[#0F172A]"
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  Raw
                </button>
              </div>
            )}

            {currentNode?.kind === "paper" && currentNode.slug && (
              <Link
                href={`/paper/${encodeURIComponent(currentNode.slug)}`}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-[#1E3A5F] px-3 text-xs font-medium text-white transition hover:bg-[#162C47]"
              >
                <Sparkles className="h-3 w-3 text-[#99F6E4]" />
                Reader
              </Link>
            )}

            <Link
              href={
                graphFocusTarget
                  ? `/graph?focus=${encodeURIComponent(graphFocusTarget)}`
                  : "/graph"
              }
              className="inline-flex h-8 items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-3 text-xs font-medium text-[#1E3A5F] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-[#CBD5E1] hover:text-[#0F172A]"
            >
              <span>Graph</span>
              <ArrowRight className="h-3.5 w-3.5 text-[#64748B]" />
            </Link>
          </div>
        </header>

        {/* Main Editorial Card */}
        {!relPath ? (
          <section className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-2xl border border-[#E2E8F0] bg-[#FAFAF8] text-[#64748B]">
              <FileText className="h-5 w-5" />
            </div>
            <h1 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
              No note selected
            </h1>
            <p className="mt-1 text-xs text-[#64748B]">
              Open a note from the Knowledge Graph, Reads, or Command Palette.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <Link
                href="/graph"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#162C47]"
              >
                Open Knowledge Graph
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#475569] transition hover:text-[#0F172A]"
              >
                Back to Home
              </Link>
            </div>
          </section>
        ) : loading ? (
          <section className="space-y-4 rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-8">
            <div className="h-7 w-2/3 animate-pulse rounded-lg bg-[#F1F5F9]" />
            <div className="flex gap-2">
              <div className="h-5 w-16 animate-pulse rounded-full bg-[#F1F5F9]" />
              <div className="h-5 w-24 animate-pulse rounded-full bg-[#F1F5F9]" />
            </div>
            <div className="space-y-2.5 pt-2">
              <div className="h-4 w-full animate-pulse rounded bg-[#F1F5F9]" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-[#F1F5F9]" />
              <div className="h-4 w-4/6 animate-pulse rounded bg-[#F1F5F9]" />
            </div>
          </section>
        ) : error ? (
          <section className="rounded-2xl border border-red-200 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-8">
            <h1 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
              Unable to open note
            </h1>
            <p className="mt-1.5 text-xs text-red-700">{error}</p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadNote()}
                className="rounded-full bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-[#162C47]"
              >
                Retry
              </button>
              <Link
                href="/graph"
                className="rounded-full border border-[#E2E8F0] bg-white px-3.5 py-1.5 text-xs font-medium text-[#475569] transition hover:text-[#0F172A]"
              >
                Back to Graph
              </Link>
            </div>
          </section>
        ) : (
          <>
            <article className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-8">
              {saveError && (
                <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {saveError}
                </div>
              )}

              {showFallbackTitle && (
                <h1 className="font-serif-editorial mb-4 text-2xl font-semibold tracking-tight text-[#0F172A] sm:text-[26px]">
                  {title}
                </h1>
              )}

              {mode === "live" ? (
                <LiveMarkdownEditor
                  value={content}
                  onChange={setContent}
                  showFrontmatter
                  onNavigateWikilink={handleNavigateWikilink}
                />
              ) : (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
                    <span>
                      Editing <span className="font-medium text-[#0F172A]">{title || relPath}</span>
                      {isDirty && (
                        <span className="ml-2 inline-flex items-center gap-1 text-[#D95F38]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#D95F38]" />
                          Unsaved
                        </span>
                      )}
                    </span>
                    <span className="font-mono-code text-[10px] text-[#94A3B8]">
                      ⌘S to save · [[wikilinks]] &amp; $LaTeX$
                    </span>
                  </div>

                  <textarea
                    ref={textareaRef}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    spellCheck={false}
                    className="font-mono-code min-h-[480px] w-full resize-y rounded-xl border border-[#CBD5E1] bg-[#FAFAF8] p-4 text-xs leading-relaxed text-[#0F172A] outline-none transition focus:border-[#1E3A5F] focus:bg-white"
                  />
                </div>
              )}
            </article>

            {/* Backlinks & Outlinks Card */}
            <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-6">
              <div className="space-y-4">
                <div>
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#475569]">
                      <ArrowDownLeft className="h-3.5 w-3.5 text-[#0D9488]" />
                      Backlinks
                    </h2>
                    <span className="font-mono-code rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[10px] font-medium text-[#64748B]">
                      {backlinks.length}
                    </span>
                  </div>

                  {backlinks.length === 0 ? (
                    <p className="text-xs text-[#94A3B8]">
                      No other notes link to this note yet.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {backlinks.map((item) => (
                        <Link
                          key={item.id}
                          href={itemHref(item)}
                          className="group inline-flex max-w-full items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1.5 text-xs transition hover:border-[#0D9488]/50 hover:bg-white"
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: kindDotColor(item.kind) }}
                          />
                          <span className="truncate font-medium text-[#0F172A] group-hover:text-[#1E3A5F]">
                            {item.label}
                          </span>
                          <span className="font-mono-code shrink-0 text-[10px] text-[#94A3B8]">
                            {kindShortLabel(item.kind)}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {outlinks.length > 0 && (
                  <div className="border-t border-[#F1F5F9] pt-4">
                    <div className="mb-2.5 flex items-center justify-between gap-2">
                      <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#475569]">
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#1E3A5F]" />
                        Outlinks
                      </h2>
                      <span className="font-mono-code rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[10px] font-medium text-[#64748B]">
                        {outlinks.length}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {outlinks.map((item) => (
                        <Link
                          key={item.id}
                          href={itemHref(item)}
                          className="group inline-flex max-w-full items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1.5 text-xs transition hover:border-[#1E3A5F]/40 hover:bg-white"
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: kindDotColor(item.kind) }}
                          />
                          <span className="truncate font-medium text-[#0F172A] group-hover:text-[#1E3A5F]">
                            {item.label}
                          </span>
                          <span className="font-mono-code shrink-0 text-[10px] text-[#94A3B8]">
                            {kindShortLabel(item.kind)}
                          </span>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

export default function NotePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[calc(100vh-3.1rem)] w-full items-center justify-center bg-[#FAFAF8] text-xs text-[#64748B]">
          Loading note…
        </div>
      }
    >
      <NotePageContent />
    </Suspense>
  );
}
