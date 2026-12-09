"use client";

import { useState } from "react";
import { FileUp, Link2, Loader2, X } from "lucide-react";
import { ingestPaperForm } from "@/lib/studioApi";

const TARGET_PROJECTS = [
  "Dissertation",
  "DOCAS",
  "SublimeX",
  "MEAL-JEPA",
  "CleverHansBiomedicalBench",
  "Paper Club",
  "LLM Review",
];

export function AddPaperModal({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: (slug: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState("");
  const [title, setTitle] = useState("");
  const [why, setWhy] = useState("");
  const [selectedProjects, setSelectedProjects] = useState<string[]>(["Dissertation"]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!open) return null;

  const toggleProject = (p: string) => {
    setSelectedProjects((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file && !source.trim()) {
      setErr("Drop a PDF file or enter a DOI / arXiv / PDF URL.");
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      const fd = new FormData();
      if (file) fd.append("file", file);
      if (source.trim()) fd.append("source", source.trim());
      if (title.trim()) fd.append("title", title.trim());
      if (why.trim()) fd.append("why", why.trim());
      fd.append("projects", selectedProjects.join(","));
      const res = await ingestPaperForm(fd);
      onAdded(res.slug);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to import paper");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4">
          <h2 className="font-serif-editorial text-xl font-semibold text-[#0F172A]">
            Add Paper
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-6 py-5 text-sm">
          {err && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {err}
            </div>
          )}

          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#CBD5E1] bg-[#FAFAF8] px-4 py-6 text-center hover:border-[#1E3A5F]">
            <FileUp className="h-7 w-7 text-[#1E3A5F]" />
            <span className="mt-2 text-xs font-semibold text-[#0F172A]">
              {file ? file.name : "Drop or click to choose a PDF"}
            </span>
            <span className="mt-0.5 text-[11px] text-[#64748B]">
              Saved cleanly into your local workspace + indexed immediately
            </span>
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
            />
          </label>

          <div>
            <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[#475569]">
              <Link2 className="h-3.5 w-3.5" />
              Or paste DOI / arXiv / Open-Access PDF URL
            </label>
            <input
              type="text"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="e.g. 10.1038/s41586-026-10644-y or https://arxiv.org/abs/..."
              className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs outline-none focus:border-[#1E3A5F]"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#475569]">
              Title Override (optional)
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Auto-detected from DOI or PDF metadata if blank"
              className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs outline-none focus:border-[#1E3A5F]"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#475569]">
              Why read this? (1 line hook)
            </label>
            <input
              type="text"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              placeholder="e.g. Contrasts with DOCAS on counterfactual dose alignment"
              className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs outline-none focus:border-[#1E3A5F]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#475569]">
              Link to Projects
            </label>
            <div className="flex flex-wrap gap-1.5">
              {TARGET_PROJECTS.map((p) => {
                const active = selectedProjects.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => toggleProject(p)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                      active
                        ? "border-[#1E3A5F] bg-[#1E3A5F] text-white"
                        : "border-[#E2E8F0] bg-white text-[#475569]"
                    }`}
                  >
                    {p}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-[#E2E8F0] bg-[#FAFAF8] px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[#E2E8F0] bg-white px-4 py-1.5 text-xs font-medium text-[#475569] hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A5F] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#162C47] disabled:opacity-50"
          >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Import &amp; Open Reader
          </button>
        </div>
      </form>
    </div>
  );
}
