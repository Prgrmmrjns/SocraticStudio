"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, GraduationCap, Network, Plus, RefreshCw, Search, Settings2 } from "lucide-react";
import {
  dispatchWorkspaceChanged,
  fetchSynapticPulse,
  type SynapticPulseResponse,
} from "@/lib/studioApi";
import { SettingsModal } from "./SettingsModal";
import { AddPaperModal } from "./AddPaperModal";
import { CommandPalette } from "./CommandPalette";

export function Navbar() {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [pulse, setPulse] = useState<SynapticPulseResponse | null>(null);
  const buildIdRef = useRef<string | null>(null);

  // Auto-reload ONLY the Socratic Studio iframe whenever a new Next.js build is deployed (no Cmd+R needed)
  useEffect(() => {
    let active = true;
    const checkBuild = async () => {
      if (!active || (typeof document !== "undefined" && document.visibilityState !== "visible")) {
        return;
      }
      try {
        const res = await fetch("/api/build-id", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { buildId?: string };
        const id = data?.buildId;
        if (!id || id === "dev") return;
        if (buildIdRef.current === null) {
          buildIdRef.current = id;
        } else if (buildIdRef.current !== id) {
          window.location.reload();
        }
      } catch {
        // Ignore transient restarts while server is bouncing
      }
    };
    void checkBuild();
    const timer = window.setInterval(() => {
      void checkBuild();
    }, 5000);
    const onFocus = () => {
      void checkBuild();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const loadPulse = useCallback(async () => {
    try {
      const data = await fetchSynapticPulse();
      setPulse(data);
    } catch {
      // Ignore transient offline errors
    }
  }, []);

  useEffect(() => {
    void loadPulse();
    const onChanged = () => {
      void loadPulse();
    };
    window.addEventListener("home:workspace-changed", onChanged);
    window.addEventListener("socratic:workspace-changed", onChanged);
    return () => {
      window.removeEventListener("home:workspace-changed", onChanged);
      window.removeEventListener("socratic:workspace-changed", onChanged);
    };
  }, [loadPulse]);

  const tabs = [
    {
      key: "reads",
      label: "Reads",
      href: "/",
      active:
        pathname === "/" ||
        pathname.startsWith("/reads") ||
        pathname.startsWith("/library") ||
        pathname.startsWith("/paper"),
      icon: BookOpen,
    },
    {
      key: "graph",
      label: "Graph",
      href: "/graph",
      active: pathname.startsWith("/graph") || pathname.startsWith("/note"),
      icon: Network,
    },
    {
      key: "quiz",
      label: "Quiz",
      href: "/quiz",
      active: pathname.startsWith("/quiz"),
      icon: GraduationCap,
    },
  ];

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-[#E2E8F0]/80 bg-[#FAFAF8]/90 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-[1600px] items-center justify-between gap-1.5 whitespace-nowrap px-2.5 sm:gap-2 sm:px-6">
          <Link href="/" className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Exact Knowledge Graph icon matching plugin logo.svg & icon.svg */}
            <img
              src="/icon.svg"
              alt="Socratic Studio"
              className="h-7 w-7 rounded-lg shadow-[0_1px_2px_rgba(30,58,95,0.18)]"
            />
            <span className="font-serif-editorial hidden text-sm font-semibold tracking-tight text-[#0F172A] min-[440px]:inline">
              Socratic Studio
            </span>
          </Link>

          <nav
            aria-label="Primary"
            className="flex min-w-0 shrink items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5"
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <Link
                  key={tab.key}
                  href={tab.href}
                  aria-current={tab.active ? "page" : undefined}
                  title={tab.key === "graph" && pulse ? pulse.headline : undefined}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition sm:px-3.5 sm:text-xs ${
                    tab.active
                      ? "bg-white text-[#0F172A] shadow-sm"
                      : "text-[#64748B] hover:text-[#0F172A]"
                  }`}
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  {tab.label}
                  {tab.key === "graph" && pulse && pulse.tone !== "slate" && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        pulse.tone === "teal" ? "bg-[#0D9488]" : "bg-[#D97706]"
                      }`}
                      aria-hidden="true"
                    />
                  )}
                  {tab.key === "quiz" && pulse && pulse.due_cards > 0 && (
                    <span className="rounded-full bg-[#FEF3C7] px-1.5 py-0.2 text-[9px] font-semibold tabular-nums text-[#B45309]">
                      {pulse.due_cards}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex h-7 w-7 items-center justify-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white text-[#475569] transition hover:border-[#CBD5E1] hover:bg-slate-50 hover:text-[#0F172A] sm:h-8 sm:w-auto sm:px-2.5"
              title="Search & commands (⌘K)"
              aria-label="Command palette"
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
              <kbd className="font-mono-code hidden rounded border border-[#E2E8F0] bg-[#FAFAF8] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[#64748B] sm:inline-block">
                ⌘K
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex h-7 w-7 items-center justify-center gap-1 rounded-full border border-[#E2E8F0] bg-white text-xs font-medium text-[#0F172A] transition hover:bg-slate-50 sm:h-8 sm:w-auto sm:px-2.5"
              title="Add Paper"
              aria-label="Add Paper"
            >
              <Plus className="h-3.5 w-3.5 text-[#0D9488]" />
              <span className="hidden sm:inline">Add</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#475569] transition hover:bg-slate-50 hover:text-[#0D9488] sm:h-8 sm:w-8"
              title="Reload Socratic Studio panel only"
              aria-label="Reload Socratic Studio panel"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#475569] transition hover:bg-slate-50 sm:h-8 sm:w-8"
              title="Socratic Studio Settings"
              aria-label="Socratic Studio Settings"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onToggle={() => {
          setSettingsOpen(false);
          setAddOpen(false);
          setPaletteOpen((prev) => !prev);
        }}
      />
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => {
          dispatchWorkspaceChanged();
          router.refresh();
        }}
      />
      <AddPaperModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onAdded={(slug) => router.push(`/paper/${slug}`)}
      />
    </>
  );
}
