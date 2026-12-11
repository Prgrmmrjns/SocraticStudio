"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Activity,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Flame,
  GraduationCap,
  Network,
  Sparkles,
} from "lucide-react";
import type { SynapticPulseResponse } from "@/lib/studioApi";

export interface ReadingDaySlot {
  iso: string;
  weekdayLetter: string;
  fullLabel: string;
  isToday: boolean;
  count: number;
  titles: string[];
}

interface SynapticPulseCardProps {
  pulse: SynapticPulseResponse | null;
  weekSlots: ReadingDaySlot[];
  loading?: boolean;
}

function formatEventReason(reason: string): string {
  switch (reason) {
    case "fsrs_review":
      return "FSRS recall";
    case "quiz_result":
      return "Chat quiz";
    case "concept_link":
      return "Concept link";
    case "quote_link":
      return "Quote link";
    case "paper_done":
      return "Paper done";
    default:
      return "Synapse";
  }
}

export function SynapticPulseCard({
  pulse,
  weekSlots,
  loading = false,
}: SynapticPulseCardProps) {
  const [expanded, setExpanded] = useState(false);

  const tone = pulse?.tone ?? "slate";
  const borderBg =
    tone === "teal"
      ? "border-[#99F6E4]/80 bg-gradient-to-r from-[#F0FDFA]/75 via-white to-white"
      : tone === "amber"
        ? "border-[#FDE68A] bg-gradient-to-r from-[#FFFBEB]/85 via-white to-white"
        : "border-[#E2E8F0] bg-white";

  const dotClass =
    tone === "teal"
      ? "bg-[#0D9488]"
      : tone === "amber"
        ? "bg-[#D97706]"
        : "bg-[#64748B]";

  const ctaClass =
    tone === "amber"
      ? "bg-[#D97706] text-white hover:bg-[#B45309]"
      : "bg-[#0D9488] text-white hover:bg-[#0F766E]";

  const hasActivityDetails =
    Boolean(pulse?.hot_nodes?.length) ||
    Boolean(pulse?.fading_nodes?.length) ||
    Boolean(pulse?.recent_activity?.length);

  return (
    <section
      aria-label="Synaptic growth and reading pulse"
      className={`rounded-2xl border px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors ${borderBg}`}
    >
      {/* Top Row: Headline + Compact 7-Day Reading Dots */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
          <span className="relative mt-1 flex h-2.5 w-2.5 shrink-0 sm:mt-0">
            {tone !== "slate" && (
              <span
                className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-45 ${dotClass}`}
              />
            )}
            <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${dotClass}`} />
          </span>

          <p className="text-[13px] font-semibold leading-snug text-[#0F172A]">
            {loading && !pulse
              ? "Measuring synaptic graph vitality…"
              : pulse?.headline || "Synapses ready — open a paper or quiz to grow your graph"}
          </p>
        </div>

        {/* Serene 7-Day Reading Dots */}
        <div
          className="inline-flex w-fit shrink-0 items-center gap-2 rounded-xl border border-[#E2E8F0]/80 bg-white/85 px-2.5 py-1.5"
          aria-label="Last 7 days reading activity"
        >
          {weekSlots.length > 0
            ? weekSlots.map((slot) => {
                const hasRead = slot.count > 0;
                const tooltip = hasRead
                  ? `${slot.fullLabel} · ${slot.count} ${slot.count === 1 ? "paper" : "papers"} read${
                      slot.titles.length > 0 ? `: ${slot.titles.slice(0, 2).join(", ")}` : ""
                    }`
                  : `${slot.fullLabel} · No reads logged`;
                return (
                  <div
                    key={slot.iso}
                    title={tooltip}
                    className="flex flex-col items-center gap-1"
                  >
                    <span
                      className={`text-[9px] leading-none ${
                        slot.isToday ? "font-semibold text-[#0F172A]" : "text-[#94A3B8]"
                      }`}
                    >
                      {slot.weekdayLetter}
                    </span>
                    <span
                      className={`h-2 w-2 rounded-full transition-colors ${
                        hasRead
                          ? slot.isToday
                            ? "bg-[#0D9488] ring-2 ring-[#0D9488]/25"
                            : "bg-[#0D9488]"
                          : slot.isToday
                            ? "bg-[#E2E8F0] ring-1 ring-[#CBD5E1]"
                            : "bg-[#E2E8F0]"
                      }`}
                    />
                  </div>
                );
              })
            : [0, 1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="flex flex-col items-center gap-1">
                  <span className="h-2 w-2 rounded bg-[#F1F5F9]" />
                  <span className="h-2 w-2 rounded-full bg-[#E2E8F0]" />
                </div>
              ))}
        </div>
      </div>

      {/* Second Row: Subtext + Stat Chips + Primary CTA */}
      {pulse && (
        <div className="mt-2.5 flex flex-col gap-2.5 border-t border-[#E2E8F0]/60 pt-2.5 lg:flex-row lg:items-center lg:justify-between">
          <p className="text-xs leading-relaxed text-[#475569]">{pulse.subtext}</p>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[#334155]">
              <Sparkles className="h-3 w-3 text-[#0D9488]" />
              {pulse.reads_this_week} read{pulse.reads_this_week === 1 ? "" : "s"} · 7d
            </span>

            {pulse.edges_strengthened_7d > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[#0F766E]">
                <Activity className="h-3 w-3" />
                +{pulse.edges_strengthened_7d} synapses
                {pulse.net_strength_pct_7d > 0 ? ` (+${pulse.net_strength_pct_7d}%)` : ""}
              </span>
            ) : pulse.decaying_edges_count > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[#B45309]">
                <Flame className="h-3 w-3" />
                {pulse.decaying_edges_count} cooling (-{pulse.decay_loss_pct}%)
              </span>
            ) : null}

            <Link
              href="/graph"
              className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[#475569] transition hover:border-[#CBD5E1] hover:text-[#0F172A]"
            >
              <Network className="h-3 w-3 text-[#1E3A5F]" />
              {pulse.strong_synapses_count} strong
            </Link>

            {pulse.due_cards > 0 && (
              <Link
                href="/quiz"
                className="inline-flex items-center gap-1 rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[#B45309] transition hover:bg-[#FEF3C7]"
              >
                <GraduationCap className="h-3 w-3" />
                {pulse.due_cards} due
              </Link>
            )}

            <Link
              href={pulse.cta_href || "/graph"}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold shadow-sm transition ${ctaClass}`}
            >
              {pulse.cta_label}
              <ArrowRight className="h-3 w-3" />
            </Link>

            {hasActivityDetails && (
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="inline-flex items-center gap-0.5 rounded-full border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] font-medium text-[#64748B] transition hover:text-[#0F172A]"
                aria-expanded={expanded}
                title="Inspect hot, cooling, and recent synaptic activity"
              >
                {expanded ? (
                  <>
                    Hide <ChevronUp className="h-3 w-3" />
                  </>
                ) : (
                  <>
                    Details <ChevronDown className="h-3 w-3" />
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Optional Collapsible Synaptic Details */}
      {expanded && pulse && hasActivityDetails && (
        <div className="mt-2.5 grid gap-2.5 border-t border-[#E2E8F0]/60 pt-2.5 text-xs md:grid-cols-3">
          {pulse.hot_nodes.length > 0 && (
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#0F766E]">
                Strongest Nodes
              </p>
              <div className="flex flex-wrap gap-1">
                {pulse.hot_nodes.map((n) => (
                  <Link
                    key={n.id}
                    href={`/graph?focus=${encodeURIComponent(n.id)}`}
                    className="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2 py-0.5 text-[11px] font-medium text-[#0F766E] hover:bg-[#CCFBF1]"
                  >
                    <span className="max-w-[140px] truncate">{n.label}</span>
                    <span className="font-mono-code text-[10px] opacity-75">
                      {Math.round(n.avg_strength * 100)}%
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {pulse.fading_nodes.length > 0 && (
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#B45309]">
                Cooling / Due for Recall
              </p>
              <div className="flex flex-wrap gap-1">
                {pulse.fading_nodes.map((n) => (
                  <Link
                    key={n.id}
                    href={`/graph?focus=${encodeURIComponent(n.id)}`}
                    className="inline-flex items-center gap-1 rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-medium text-[#B45309] hover:bg-[#FEF3C7]"
                  >
                    <span className="max-w-[140px] truncate">{n.label}</span>
                    {n.reason && (
                      <span className="text-[10px] opacity-80">· {n.reason}</span>
                    )}
                  </Link>
                ))}
              </div>
            </div>
          )}

          {pulse.recent_activity.length > 0 && (
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                Recent Plasticity
              </p>
              <ul className="space-y-0.5 text-[11px] text-[#475569]">
                {pulse.recent_activity.slice(0, 3).map((ev, idx) => (
                  <li key={`${ev.ts}-${idx}`} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      <span className="font-medium text-[#0F172A]">
                        {formatEventReason(ev.reason)}
                      </span>
                      {ev.label ? ` · ${ev.label}` : ""}
                    </span>
                    <span
                      className={`font-mono-code shrink-0 text-[10px] font-medium ${
                        ev.delta >= 0 ? "text-[#0D9488]" : "text-[#D97706]"
                      }`}
                    >
                      {ev.delta >= 0 ? `+${ev.edges_touched}` : `${ev.delta}`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
