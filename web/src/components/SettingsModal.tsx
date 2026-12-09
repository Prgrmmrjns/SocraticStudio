"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  FolderOpen,
  Loader2,
  RotateCcw,
  Settings2,
  X,
} from "lucide-react";
import {
  dispatchWorkspaceChanged,
  fetchSettings,
  saveSettings,
  type StudioSettings,
} from "@/lib/studioApi";

const LENSES = [
  { id: "methods_math", label: "Methods & Math" },
  { id: "assumptions_shortcuts", label: "Assumptions & Shortcuts" },
  { id: "clinical_translation", label: "Clinical Translation" },
  { id: "dissertation_fit", label: "Dissertation Fit" },
];

export function SettingsModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: (s: StudioSettings) => void;
}) {
  const [settings, setSettings] = useState<StudioSettings | null>(null);
  const [defaultRules, setDefaultRules] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMsg(null);
    setErr(null);

    fetchSettings()
      .then((res) => {
        setSettings(res.settings);
        setDefaultRules(res.default_rules);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await saveSettings(settings);
      setSettings(res.settings);
      onSaved?.(res.settings);
      dispatchWorkspaceChanged();
      setMsg("Saved.");
      setTimeout(() => onClose(), 260);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const toggleLens = (id: string) => {
    if (!settings) return;
    const exists = settings.focus_lenses.includes(id);
    setSettings({
      ...settings,
      focus_lenses: exists
        ? settings.focus_lenses.filter((l) => l !== id)
        : [...settings.focus_lenses, id],
    });
  };

  return (
    <div
      data-studio-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-5 backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] w-[94vw] max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-3.5">
          <div className="flex items-center gap-2">
            <Settings2 className="h-4 w-4 text-[#0D9488]" />
            <h2 className="font-serif-editorial text-base font-semibold text-[#0F172A]">
              Socratic Studio Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1 text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6 text-xs">
          {!settings ? (
            <div className="flex items-center justify-center gap-2 py-8 text-[#64748B]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading settings…
            </div>
          ) : (
            <>
              {/* Simple Workspace Folder */}
              <section className="space-y-1.5">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  <FolderOpen className="h-3.5 w-3.5 text-[#0D9488]" />
                  Workspace Folder
                </label>
                <input
                  type="text"
                  value={settings.vault_path}
                  onChange={(e) => setSettings({ ...settings, vault_path: e.target.value })}
                  className="font-mono-code w-full rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-2 text-xs text-[#0F172A] outline-none focus:border-[#0D9488] focus:bg-white"
                />
              </section>

              {/* Socratic Focus Lenses */}
              <section className="space-y-2">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  Socratic Focus Lenses
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {LENSES.map((lens) => {
                    const active = settings.focus_lenses.includes(lens.id);
                    return (
                      <button
                        key={lens.id}
                        type="button"
                        onClick={() => toggleLens(lens.id)}
                        className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                          active
                            ? "border-[#0D9488] bg-[#F0FDFA] text-[#0F766E]"
                            : "border-[#E2E8F0] bg-white text-[#64748B] hover:border-[#CBD5E1]"
                        }`}
                      >
                        {lens.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Wide Reading & Dialogue Rules */}
              <section className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                    Reading &amp; Dialogue Rules
                  </label>
                  {defaultRules && (
                    <button
                      type="button"
                      onClick={() => setSettings({ ...settings, custom_rules: defaultRules })}
                      className="inline-flex items-center gap-1 text-[10px] font-medium text-[#64748B] hover:text-[#0F172A]"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      Reset default
                    </button>
                  )}
                </div>
                <textarea
                  rows={10}
                  value={settings.custom_rules}
                  onChange={(e) => setSettings({ ...settings, custom_rules: e.target.value })}
                  className="w-full resize-y rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-3.5 text-xs leading-relaxed text-[#0F172A] outline-none focus:border-[#0D9488] focus:bg-white"
                />
              </section>

              {msg && (
                <div className="flex items-center gap-1.5 rounded-xl bg-[#F0FDFA] px-3 py-2 text-xs text-[#0F766E]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {msg}
                </div>
              )}
              {err && (
                <div className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">{err}</div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#E2E8F0] bg-[#FAFAF8] px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[#E2E8F0] bg-white px-4 py-1.5 text-xs font-medium text-[#475569] hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!settings || saving}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0D9488] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0F766E] disabled:opacity-50"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
