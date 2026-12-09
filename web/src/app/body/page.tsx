"use client";

import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BatteryCharging,
  Check,
  Clock,
  Footprints,
  Heart,
  Loader2,
  Moon,
  RefreshCw,
  Send,
  Smartphone,
  Wind,
} from "lucide-react";
import { useAntigravityBridge } from "@/lib/antigravityBridge";
import {
  fetchBodySummary,
  syncBodyGarmin,
  type BodyMetricPoint,
  type BodySummaryResponse,
} from "@/lib/studioApi";

// ---------------------------------------------------------------------------
// Formatting & Time Helpers
// ---------------------------------------------------------------------------

type RangeDays = 7 | 14 | 30;
type MetricKey = "sleep" | "hrv" | "rhr" | "body_battery" | "stress" | "steps";

function toLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function shouldShowXLabel(idx: number, total: number, stride: number): boolean {
  if (total <= 1) return true;
  const last = total - 1;
  if (idx === last) return true;
  if (stride <= 1) return true;
  const minGapFromLast = Math.max(2, Math.ceil(stride * 0.6));
  return idx % stride === 0 && last - idx >= minGapFromLast;
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1);
}

function formatShortDate(iso: string): string {
  const d = parseIsoDate(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatWeekdayDate(iso: string): string {
  const d = parseIsoDate(iso);
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function formatMinutes(mins: number | null | undefined): string {
  if (mins == null || !Number.isFinite(mins)) return "—";
  const rounded = Math.max(0, Math.round(mins));
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Convert a clock string ("22:48" or "01:15") to continuous evening hours
 * where 22:00 = 22.0, 23:00 = 23.0, 00:00 = 24.0, 02:30 = 26.5.
 */
function bedtimeToEveningHours(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = raw.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh > 23 || mm > 59) return null;
  if (hh < 12) return hh + 24 + mm / 60;
  if (hh < 18) return null; // ignore non-nighttime anomalies
  return hh + mm / 60;
}

function eveningHoursToClock(hours: number): string {
  const wrapped = ((hours % 24) + 24) % 24;
  let hh = Math.floor(wrapped);
  let mm = Math.round((wrapped - hh) * 60);
  if (mm === 60) {
    mm = 0;
    hh = (hh + 1) % 24;
  }
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function formatMetricValue(key: MetricKey, value: number): string {
  if (key === "sleep") return value.toFixed(1);
  if (key === "steps") return Math.round(value).toLocaleString("en-US");
  return String(Math.round(value));
}

function formatDeltaValue(key: MetricKey, delta: number): string {
  const sign = delta > 0 ? "+" : "−";
  const abs = Math.abs(delta);
  if (key === "sleep") return `${sign}${abs.toFixed(1)}h`;
  if (key === "steps") return `${sign}${Math.round(abs).toLocaleString("en-US")}`;
  if (key === "hrv") return `${sign}${Math.round(abs)}ms`;
  if (key === "rhr") return `${sign}${Math.round(abs)}`;
  return `${sign}${Math.round(abs)}`;
}

// ---------------------------------------------------------------------------
// Sparkline Metric Card
// ---------------------------------------------------------------------------

interface MetricCardConfig {
  key: MetricKey;
  label: string;
  unit: string;
  subtitle?: string;
  higherIsBetter: boolean;
  stroke: string;
  icon: ReactNode;
}

function MetricSparkCard({
  config,
  series,
  latestValue,
  latestDate,
  average,
  delta,
}: {
  config: MetricCardConfig;
  series: BodyMetricPoint[];
  latestValue: number | null | undefined;
  latestDate?: string | null;
  average: number | null | undefined;
  delta: number | null | undefined;
}) {
  const gradientId = useId();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const points = useMemo(
    () =>
      series.map((pt) => {
        const raw = pt[config.key];
        const value = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
        return { date: pt.date, value };
      }),
    [series, config.key],
  );

  const validPoints = useMemo(
    () =>
      points
        .map((p, idx) => ({ ...p, idx }))
        .filter((p): p is { date: string; value: number; idx: number } => p.value !== null),
    [points],
  );

  // Use latestValue when available; otherwise fall back to most recent recorded value in series
  const resolvedLatest = useMemo(() => {
    if (typeof latestValue === "number" && Number.isFinite(latestValue)) {
      return { value: latestValue, date: latestDate ?? null, isFallback: false };
    }
    const last = validPoints[validPoints.length - 1];
    if (last) {
      return { value: last.value, date: last.date, isFallback: true };
    }
    return { value: null, date: null, isFallback: false };
  }, [latestValue, latestDate, validPoints]);

  const hoveredPoint =
    hoveredIdx !== null && points[hoveredIdx]?.value != null ? points[hoveredIdx] : null;

  // Chart geometry
  const W = 240;
  const H = 68;
  const PAD_X = 6;
  const PAD_TOP = 8;
  const PAD_BOTTOM = 8;
  const innerW = W - PAD_X * 2;
  const innerH = H - PAD_TOP - PAD_BOTTOM;

  const { minVal, maxVal } = useMemo(() => {
    if (validPoints.length === 0) return { minVal: 0, maxVal: 1 };
    const vals = validPoints.map((p) => p.value);
    if (typeof average === "number" && Number.isFinite(average)) vals.push(average);
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    if (Math.abs(max - min) < 0.001) {
      const pad = Math.max(1, Math.abs(min) * 0.15);
      min -= pad;
      max += pad;
    } else {
      const pad = (max - min) * 0.14;
      min -= pad;
      max += pad;
    }
    return { minVal: min, maxVal: max };
  }, [validPoints, average]);

  const xAt = useCallback(
    (idx: number) => {
      if (points.length <= 1) return W / 2;
      return PAD_X + (idx / (points.length - 1)) * innerW;
    },
    [points.length, innerW],
  );

  const yAt = useCallback(
    (val: number) => {
      const t = (val - minVal) / (maxVal - minVal || 1);
      return PAD_TOP + innerH - t * innerH;
    },
    [minVal, maxVal, innerH],
  );

  const linePath = useMemo(() => {
    if (validPoints.length === 0) return "";
    return validPoints
      .map((p, i) => `${i === 0 ? "M" : "L"}${xAt(p.idx).toFixed(1)},${yAt(p.value).toFixed(1)}`)
      .join(" ");
  }, [validPoints, xAt, yAt]);

  const areaPath = useMemo(() => {
    if (validPoints.length < 2) return "";
    const first = validPoints[0];
    const last = validPoints[validPoints.length - 1];
    const baseY = H - PAD_BOTTOM;
    return `${linePath} L${xAt(last.idx).toFixed(1)},${baseY} L${xAt(first.idx).toFixed(1)},${baseY} Z`;
  }, [validPoints, linePath, xAt]);

  const hasMeaningfulDelta =
    typeof delta === "number" &&
    Number.isFinite(delta) &&
    Math.abs(delta) >= (config.key === "sleep" ? 0.05 : 0.5);

  const deltaImproved = hasMeaningfulDelta
    ? config.higherIsBetter
      ? (delta as number) > 0
      : (delta as number) < 0
    : null;

  const bandWidth = points.length > 0 ? W / points.length : W;

  return (
    <article className="flex min-w-0 flex-col rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-[#CBD5E1]">
      {/* Top Row: Label + Live Hover Readout OR Prior-Period Delta */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-[#64748B]">{config.icon}</span>
          <h3 className="truncate text-xs font-semibold tracking-wide text-[#475569]">
            {config.label}
          </h3>
        </div>

        {hoveredPoint ? (
          <span className="font-mono-code shrink-0 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[#0F172A]">
            {formatShortDate(hoveredPoint.date)} ·{" "}
            {formatMetricValue(config.key, hoveredPoint.value as number)}
            {config.unit ? ` ${config.unit}` : ""}
          </span>
        ) : hasMeaningfulDelta && deltaImproved !== null ? (
          <span
            title="Change vs. prior period"
            className={`font-mono-code inline-flex shrink-0 items-center gap-0.5 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
              deltaImproved
                ? "border-[#CCFBF1] bg-[#F0FDFA] text-[#0D9488]"
                : "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
            }`}
          >
            {(delta as number) > 0 ? (
              <ArrowUpRight className="h-3 w-3" />
            ) : (
              <ArrowDownRight className="h-3 w-3" />
            )}
            {formatDeltaValue(config.key, delta as number)}
          </span>
        ) : null}
      </div>

      {/* Primary Latest Number + Period Avg */}
      <div className="mt-2.5 flex items-baseline justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="font-mono-code text-2xl font-semibold tracking-tight tabular-nums text-[#0F172A]">
            {resolvedLatest.value !== null
              ? formatMetricValue(config.key, resolvedLatest.value)
              : "—"}
          </span>
          {config.unit && resolvedLatest.value !== null && (
            <span className="text-xs font-medium text-[#64748B]">{config.unit}</span>
          )}
          {resolvedLatest.isFallback && resolvedLatest.date && (
            <span className="text-[10px] text-[#94A3B8]">
              {formatShortDate(resolvedLatest.date)}
            </span>
          )}
        </div>

        <span className="font-mono-code shrink-0 text-[11px] tabular-nums text-[#64748B]">
          Avg{" "}
          {typeof average === "number" && Number.isFinite(average)
            ? `${formatMetricValue(config.key, average)}${config.unit ? ` ${config.unit}` : ""}`
            : "—"}
        </span>
      </div>

      {/* Custom SVG Sparkline / Area Chart */}
      <div className="mt-3">
        {validPoints.length > 0 ? (
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-[68px] w-full overflow-visible"
            role="img"
            aria-label={`${config.label} trend`}
            onMouseLeave={() => setHoveredIdx(null)}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={config.stroke} stopOpacity="0.18" />
                <stop offset="100%" stopColor={config.stroke} stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Average reference line */}
            {typeof average === "number" && Number.isFinite(average) && (
              <line
                x1={PAD_X}
                x2={W - PAD_X}
                y1={yAt(average)}
                y2={yAt(average)}
                stroke="#CBD5E1"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            )}

            {/* Area fill */}
            {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}

            {/* Main sparkline */}
            {validPoints.length > 1 && (
              <path
                d={linePath}
                fill="none"
                stroke={config.stroke}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {/* Subtle dots (or single point) */}
            {validPoints.map((pt) => {
              const isHovered = hoveredIdx === pt.idx;
              const showDot = isHovered || validPoints.length <= 14;
              if (!showDot) return null;
              return (
                <g key={pt.date}>
                  {isHovered && (
                    <>
                      <line
                        x1={xAt(pt.idx)}
                        x2={xAt(pt.idx)}
                        y1={PAD_TOP - 2}
                        y2={H - PAD_BOTTOM}
                        stroke="#CBD5E1"
                        strokeWidth="1"
                      />
                      <circle
                        cx={xAt(pt.idx)}
                        cy={yAt(pt.value)}
                        r="5.5"
                        fill={config.stroke}
                        fillOpacity="0.16"
                      />
                    </>
                  )}
                  <circle
                    cx={xAt(pt.idx)}
                    cy={yAt(pt.value)}
                    r={isHovered ? 3.2 : validPoints.length === 1 ? 3.5 : 2}
                    fill={isHovered ? "#FFFFFF" : config.stroke}
                    stroke={config.stroke}
                    strokeWidth={isHovered ? 2 : 0}
                  />
                </g>
              );
            })}

            {/* Full-height invisible hover targets */}
            {points.map((pt, idx) => (
              <rect
                key={`hit-${pt.date}`}
                x={Math.max(0, xAt(idx) - bandWidth / 2)}
                y={0}
                width={bandWidth}
                height={H}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoveredIdx(idx)}
                onClick={() => setHoveredIdx((prev) => (prev === idx ? null : idx))}
              />
            ))}
          </svg>
        ) : (
          <div className="flex h-[68px] items-center justify-center rounded-xl bg-[#FAFAF8] text-[11px] text-[#94A3B8]">
            No readings in this window
          </div>
        )}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Bedtime Consistency Strip Card
// ---------------------------------------------------------------------------

function BedtimeConsistencyCard({
  series,
  rangeDays,
}: {
  series: BodyMetricPoint[];
  rangeDays: RangeDays;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const items = useMemo(
    () =>
      series.map((pt) => {
        const eveningHours = bedtimeToEveningHours(pt.bedtime);
        const before23 =
          eveningHours !== null
            ? pt.slept_by_23 != null
              ? pt.slept_by_23
              : eveningHours < 23
            : null;
        return {
          date: pt.date,
          bedtime: pt.bedtime ?? null,
          eveningHours,
          before23,
        };
      }),
    [series],
  );

  const recorded = useMemo(
    () => items.filter((i) => i.eveningHours !== null),
    [items],
  );

  const before23Count = useMemo(
    () => recorded.filter((i) => i.before23 === true).length,
    [recorded],
  );

  const avgBedtime = useMemo(() => {
    if (recorded.length === 0) return null;
    const sum = recorded.reduce((acc, item) => acc + (item.eveningHours as number), 0);
    return eveningHoursToClock(sum / recorded.length);
  }, [recorded]);

  // SVG Layout
  const W = 680;
  const H = 152;
  const PAD_LEFT = 46;
  const PAD_RIGHT = 24;
  const PAD_TOP = 16;
  const PAD_BOTTOM = 26;
  const innerW = W - PAD_LEFT - PAD_RIGHT;
  const innerH = H - PAD_TOP - PAD_BOTTOM;

  const { minHour, maxHour, ticks } = useMemo(() => {
    const hours = recorded.map((r) => r.eveningHours as number);
    const minData = hours.length ? Math.min(...hours) : 22;
    const maxData = hours.length ? Math.max(...hours) : 25;
    const minH = Math.max(20, Math.min(22, Math.floor(minData - 0.35)));
    const maxH = Math.min(29, Math.max(25, Math.ceil(maxData + 0.35)));
    const tickList: number[] = [];
    for (let h = minH; h <= maxH; h++) {
      tickList.push(h);
    }
    return { minHour: minH, maxHour: maxH, ticks: tickList };
  }, [recorded]);

  const xAt = useCallback(
    (idx: number) => {
      if (items.length <= 1) return PAD_LEFT + innerW / 2;
      return PAD_LEFT + (idx / (items.length - 1)) * innerW;
    },
    [items.length, innerW],
  );

  const yAt = useCallback(
    (eveningHours: number) => {
      const clamped = Math.max(minHour, Math.min(maxHour, eveningHours));
      const t = (clamped - minHour) / (maxHour - minHour || 1);
      return PAD_TOP + t * innerH;
    },
    [minHour, maxHour, innerH],
  );

  const ref23Y = yAt(23);
  const labelStride = rangeDays === 7 ? 1 : rangeDays === 14 ? 2 : 5;
  const hovered = hoveredIdx !== null ? items[hoveredIdx] : null;
  const bandW = items.length > 0 ? innerW / items.length : innerW;

  return (
    <section className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-[#1E3A5F]" />
          <h2 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
            Bedtime Consistency
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {hovered && hovered.bedtime ? (
            <span className="font-mono-code rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-0.5 font-medium tabular-nums text-[#0F172A]">
              {formatWeekdayDate(hovered.date)} · {hovered.bedtime}
            </span>
          ) : (
            <>
              {recorded.length > 0 && (
                <span className="font-mono-code rounded-full border border-[#CCFBF1] bg-[#F0FDFA] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[#0D9488]">
                  {before23Count}/{recorded.length} before 23:00
                </span>
              )}
              {avgBedtime && (
                <span className="font-mono-code text-[11px] tabular-nums text-[#64748B]">
                  Avg {avgBedtime}
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {recorded.length > 0 ? (
        <div>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-[152px] w-full"
            role="img"
            aria-label="Daily bedtime chart"
            onMouseLeave={() => setHoveredIdx(null)}
          >
            {/* Horizontal hour guide lines */}
            {ticks.map((h) => {
              const y = yAt(h);
              const is23 = h === 23;
              return (
                <g key={h}>
                  <line
                    x1={PAD_LEFT}
                    x2={W - PAD_RIGHT}
                    y1={y}
                    y2={y}
                    stroke={is23 ? "#0D9488" : "#F1F5F9"}
                    strokeWidth={is23 ? 1.25 : 1}
                    strokeDasharray={is23 ? "4 4" : undefined}
                    strokeOpacity={is23 ? 0.7 : 1}
                  />
                  <text
                    x={PAD_LEFT - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize="10"
                    fill={is23 ? "#0D9488" : "#94A3B8"}
                    fontWeight={is23 ? 600 : 400}
                    className="font-mono-code"
                  >
                    {eveningHoursToClock(h)}
                  </text>
                </g>
              );
            })}

            {/* Data dots + subtle stem to 23:00 line */}
            {items.map((item, idx) => {
              const cx = xAt(idx);
              const isHovered = hoveredIdx === idx;
              const showXLabel = shouldShowXLabel(idx, items.length, labelStride);

              return (
                <g key={item.date}>
                  {item.eveningHours !== null ? (
                    <>
                      <line
                        x1={cx}
                        x2={cx}
                        y1={ref23Y}
                        y2={yAt(item.eveningHours)}
                        stroke={item.before23 ? "#0D9488" : "#D95F38"}
                        strokeWidth={isHovered ? 2 : 1.25}
                        strokeOpacity={isHovered ? 0.45 : 0.2}
                      />
                      {isHovered && (
                        <circle
                          cx={cx}
                          cy={yAt(item.eveningHours)}
                          r={rangeDays === 30 ? 8 : 9.5}
                          fill={item.before23 ? "#0D9488" : "#D95F38"}
                          fillOpacity="0.16"
                        />
                      )}
                      <circle
                        cx={cx}
                        cy={yAt(item.eveningHours)}
                        r={
                          isHovered
                            ? rangeDays === 30
                              ? 5
                              : 6
                            : rangeDays === 30
                              ? 3.8
                              : 5
                        }
                        fill={item.before23 ? "#0D9488" : "#D95F38"}
                        stroke="#FFFFFF"
                        strokeWidth="1.5"
                      />
                    </>
                  ) : (
                    <circle
                      cx={cx}
                      cy={H - PAD_BOTTOM - 4}
                      r="1.75"
                      fill="#CBD5E1"
                    />
                  )}

                  {showXLabel && (
                    <text
                      x={cx}
                      y={H - 7}
                      textAnchor="middle"
                      fontSize="10"
                      fill={isHovered ? "#0F172A" : "#94A3B8"}
                      fontWeight={isHovered ? 600 : 400}
                      className="font-mono-code"
                    >
                      {formatShortDate(item.date)}
                    </text>
                  )}

                  <rect
                    x={Math.max(PAD_LEFT, cx - bandW / 2)}
                    y={0}
                    width={Math.max(12, bandW)}
                    height={H}
                    fill="transparent"
                    className="cursor-crosshair"
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onClick={() => setHoveredIdx((prev) => (prev === idx ? null : idx))}
                  />
                </g>
              );
            })}
          </svg>

          <div className="mt-1.5 flex flex-wrap items-center justify-end gap-4 text-[11px] text-[#64748B]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#0D9488]" />
              Before 23:00
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#D95F38]" />
              After 23:00
            </span>
          </div>
        </div>
      ) : (
        <div className="flex h-[120px] items-center justify-center rounded-xl bg-[#FAFAF8] text-xs text-[#94A3B8]">
          No bedtime timestamps recorded for this window yet.
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Phone Screen Time Card
// ---------------------------------------------------------------------------

function ScreenTimeCard({
  screenTime,
  rangeDays,
}: {
  screenTime: BodySummaryResponse["screen_time"];
  rangeDays: RangeDays;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const daily = screenTime?.daily ?? [];
  const topApps = (screenTime?.top_apps ?? []).slice(0, 6);
  const maxAppMinutes = topApps.reduce((m, a) => Math.max(m, a.minutes), 1);

  const todayIso = useMemo(() => toLocalIsoDate(new Date()), []);
  const latestDay = daily[daily.length - 1];
  const displayToday = useMemo(() => {
    if (latestDay) {
      const isToday = latestDay.date === todayIso;
      const minutes =
        isToday && screenTime?.today_minutes != null
          ? screenTime.today_minutes
          : latestDay.minutes;
      return {
        minutes,
        label: isToday ? "Today" : formatShortDate(latestDay.date),
      };
    }
    if (screenTime?.today_minutes != null) {
      return { minutes: screenTime.today_minutes, label: "Latest" };
    }
    return { minutes: null, label: "Today" };
  }, [latestDay, todayIso, screenTime?.today_minutes]);

  // SVG Bar Chart Geometry
  const W = 420;
  const H = 132;
  const PAD_LEFT = 32;
  const PAD_RIGHT = 20;
  const PAD_TOP = 14;
  const PAD_BOTTOM = 24;
  const innerW = W - PAD_LEFT - PAD_RIGHT;
  const innerH = H - PAD_TOP - PAD_BOTTOM;

  const maxMinutes = useMemo(() => {
    const peak = daily.reduce((m, d) => Math.max(m, d.minutes), 0);
    return Math.max(210, Math.ceil((peak * 1.15) / 60) * 60);
  }, [daily]);

  const yForMinutes = (mins: number) =>
    PAD_TOP + innerH - (Math.min(mins, maxMinutes) / maxMinutes) * innerH;

  const ref3hY = yForMinutes(180);
  const labelStride = rangeDays === 7 ? 1 : rangeDays === 14 ? 3 : 6;
  const hovered = hoveredIdx !== null ? daily[hoveredIdx] : null;

  return (
    <section className="flex min-w-0 flex-col rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Smartphone className="h-4 w-4 text-[#1E3A5F]" />
          <h2 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
            Phone Screen Time
          </h2>
        </div>

        {hovered ? (
          <span className="font-mono-code rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[#0F172A]">
            {formatShortDate(hovered.date)} · {formatMinutes(hovered.minutes)}
          </span>
        ) : (
          <span className="font-mono-code text-[11px] tabular-nums text-[#64748B]">
            Avg {formatMinutes(screenTime?.avg_minutes)}/day
          </span>
        )}
      </div>

      {/* Headline totals */}
      <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <div className="flex items-baseline gap-1.5">
          <span className="font-mono-code text-2xl font-semibold tabular-nums text-[#0F172A]">
            {formatMinutes(displayToday.minutes)}
          </span>
          <span className="text-xs text-[#64748B]">{displayToday.label}</span>
        </div>
      </div>

      {daily.length > 0 ? (
        <>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-[132px] w-full"
            role="img"
            aria-label="Daily phone screen time bars"
            onMouseLeave={() => setHoveredIdx(null)}
          >
            {/* Baseline */}
            <line
              x1={PAD_LEFT}
              x2={W - PAD_RIGHT}
              y1={PAD_TOP + innerH}
              y2={PAD_TOP + innerH}
              stroke="#E2E8F0"
              strokeWidth="1"
            />

            {/* 3h (180 min) Reference Line */}
            <line
              x1={PAD_LEFT}
              x2={W - PAD_RIGHT}
              y1={ref3hY}
              y2={ref3hY}
              stroke="#D95F38"
              strokeWidth="1.2"
              strokeDasharray="4 4"
              strokeOpacity="0.65"
            />
            <text
              x={PAD_LEFT - 6}
              y={ref3hY + 3.5}
              textAnchor="end"
              fontSize="10"
              fill="#D95F38"
              fontWeight="600"
              className="font-mono-code"
            >
              3h
            </text>

            {/* Bars */}
            {daily.map((d, idx) => {
              const slotW = innerW / daily.length;
              const barW = Math.max(4, Math.min(22, slotW * 0.64));
              const x = PAD_LEFT + idx * slotW + (slotW - barW) / 2;
              const topY = yForMinutes(d.minutes);
              const barH = Math.max(2, PAD_TOP + innerH - topY);
              const over3h = d.minutes > 180;
              const isHovered = hoveredIdx === idx;
              const showXLabel = shouldShowXLabel(idx, daily.length, labelStride);

              return (
                <g key={d.date}>
                  <rect
                    x={x}
                    y={topY}
                    width={barW}
                    height={barH}
                    rx={Math.min(4, barW / 2)}
                    fill={over3h ? "#D95F38" : "#1E3A5F"}
                    fillOpacity={isHovered ? 0.95 : over3h ? 0.72 : 0.75}
                    className="transition-opacity"
                  />

                  {showXLabel && (
                    <text
                      x={x + barW / 2}
                      y={H - 6}
                      textAnchor="middle"
                      fontSize="9.5"
                      fill={isHovered ? "#0F172A" : "#94A3B8"}
                      fontWeight={isHovered ? 600 : 400}
                      className="font-mono-code"
                    >
                      {formatShortDate(d.date)}
                    </text>
                  )}

                  <rect
                    x={PAD_LEFT + idx * slotW}
                    y={0}
                    width={slotW}
                    height={H}
                    fill="transparent"
                    className="cursor-crosshair"
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onClick={() => setHoveredIdx((prev) => (prev === idx ? null : idx))}
                  />
                </g>
              );
            })}
          </svg>

          {/* Top Apps Horizontal Breakdown */}
          {topApps.length > 0 && (
            <div className="mt-4 border-t border-[#F1F5F9] pt-3.5">
              <div className="mb-2.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                <span>Top Apps</span>
                <span>Total ({rangeDays}d)</span>
              </div>
              <div className="space-y-2.5">
                {topApps.map((app) => {
                  const pct = Math.max(4, Math.round((app.minutes / maxAppMinutes) * 100));
                  return (
                    <div key={app.app} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-[#334155]">
                          {app.app}
                        </span>
                        <span className="font-mono-code shrink-0 text-[11px] tabular-nums text-[#64748B]">
                          {formatMinutes(app.minutes)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#F1F5F9]">
                        <div
                          className="h-full rounded-full bg-[#0D9488]/80"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center rounded-xl bg-[#FAFAF8] px-4 py-10 text-center text-xs text-[#94A3B8]">
          No phone screen time entries synced for this range yet.
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Main Body Page
// ---------------------------------------------------------------------------

export default function BodyPage() {
  const { canSendDirect, sendToChat } = useAntigravityBridge();

  const [rangeDays, setRangeDays] = useState<RangeDays>(14);
  const [summary, setSummary] = useState<BodySummaryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [syncingMode, setSyncingMode] = useState<"recent" | "backfill" | null>(null);
  const [syncStatus, setSyncStatus] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const [askingTrends, setAskingTrends] = useState<boolean>(false);
  const [trendsFeedback, setTrendsFeedback] = useState<"sent" | "copied" | null>(null);

  const loadSummary = useCallback(async (days: RangeDays) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchBodySummary(days);
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load body summary");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary(rangeDays);
  }, [rangeDays, loadSummary]);

  useEffect(() => {
    const onChanged = () => {
      void loadSummary(rangeDays);
    };
    window.addEventListener("home:workspace-changed", onChanged);
    window.addEventListener("socratic:workspace-changed", onChanged);
    return () => {
      window.removeEventListener("home:workspace-changed", onChanged);
      window.removeEventListener("socratic:workspace-changed", onChanged);
    };
  }, [rangeDays, loadSummary]);

  const handleSync = useCallback(
    async (days: 2 | 30) => {
      if (syncingMode) return;
      setSyncingMode(days === 30 ? "backfill" : "recent");
      setSyncStatus(null);
      try {
        const res = await syncBodyGarmin(days);
        if (res.summary && res.summary.days === rangeDays) {
          setSummary(res.summary);
        } else {
          await loadSummary(rangeDays);
        }
        setSyncStatus({
          tone: res.ok === false ? "error" : "ok",
          text:
            res.message ||
            (days === 30 ? "Backfilled 30 days of Garmin data." : "Garmin metrics synced."),
        });
      } catch (err) {
        setSyncStatus({
          tone: "error",
          text: err instanceof Error ? err.message : "Garmin sync failed.",
        });
      } finally {
        setSyncingMode(null);
      }
    },
    [syncingMode, rangeDays, loadSummary],
  );

  const handleAskAboutTrends = useCallback(async () => {
    if (!summary || askingTrends) return;
    setAskingTrends(true);
    try {
      const avg = summary.averages;
      const latest = summary.latest;
      const lines: string[] = [
        `Let's review my ${rangeDays}-day physiological trends and energy balance — just calm, practical takeaways.`,
        [
          avg.sleep != null ? `Sleep avg ${avg.sleep.toFixed(1)}h` : null,
          avg.hrv != null ? `HRV avg ${Math.round(avg.hrv)}ms` : null,
          avg.rhr != null ? `RHR avg ${Math.round(avg.rhr)} bpm` : null,
          avg.body_battery != null
            ? `Body Battery avg ${Math.round(avg.body_battery)}`
            : null,
          avg.stress != null ? `Stress avg ${Math.round(avg.stress)}` : null,
          avg.steps != null
            ? `Steps avg ${Math.round(avg.steps).toLocaleString("en-US")}/day`
            : null,
        ]
          .filter(Boolean)
          .join(" · "),
      ];

      if (latest.sleep != null || latest.hrv != null || latest.body_battery != null) {
        lines.push(
          `Latest (${summary.latest_date || "today"}): ${[
            latest.sleep != null ? `Sleep ${latest.sleep.toFixed(1)}h` : null,
            latest.bedtime ? `Bedtime ${latest.bedtime}` : null,
            latest.hrv != null ? `HRV ${Math.round(latest.hrv)}ms` : null,
            latest.body_battery != null
              ? `Body Battery ${Math.round(latest.body_battery)}`
              : null,
          ]
            .filter(Boolean)
            .join(", ")}.`,
        );
      }

      if (summary.screen_time?.avg_minutes != null) {
        lines.push(
          `Phone screen time avg: ${formatMinutes(summary.screen_time.avg_minutes)}/day.`,
        );
      }

      if (summary.recent_activities?.length > 0) {
        const recent = summary.recent_activities
          .slice(0, 5)
          .map((a) => `${a.date}: ${a.text}`)
          .join("; ");
        lines.push(`Recent activities: ${recent}.`);
      }

      lines.push(
        "What patterns stand out, and what one small habit tweak would best support my energy this week?",
      );

      const mode = await sendToChat(lines.filter(Boolean).join("\n"));
      if (mode === "sent" || mode === "copied") {
        setTrendsFeedback(mode);
        setTimeout(() => setTrendsFeedback(null), 2600);
      }
    } finally {
      setAskingTrends(false);
    }
  }, [summary, askingTrends, rangeDays, sendToChat]);

  const metricCards: MetricCardConfig[] = useMemo(
    () => [
      {
        key: "sleep",
        label: "Sleep",
        unit: "h",
        higherIsBetter: true,
        stroke: "#1E3A5F",
        icon: <Moon className="h-3.5 w-3.5" />,
      },
      {
        key: "hrv",
        label: "HRV",
        unit: "ms",
        higherIsBetter: true,
        stroke: "#0D9488",
        icon: <Activity className="h-3.5 w-3.5" />,
      },
      {
        key: "rhr",
        label: "Resting HR",
        unit: "bpm",
        higherIsBetter: false,
        stroke: "#D95F38",
        icon: <Heart className="h-3.5 w-3.5" />,
      },
      {
        key: "body_battery",
        label: "Body Battery",
        unit: "",
        higherIsBetter: true,
        stroke: "#0D9488",
        icon: <BatteryCharging className="h-3.5 w-3.5" />,
      },
      {
        key: "stress",
        label: "Stress",
        unit: "",
        higherIsBetter: false,
        stroke: "#64748B",
        icon: <Wind className="h-3.5 w-3.5" />,
      },
      {
        key: "steps",
        label: "Steps",
        unit: "",
        higherIsBetter: true,
        stroke: "#1E3A5F",
        icon: <Footprints className="h-3.5 w-3.5" />,
      },
    ],
    [],
  );

  const recentActivities = summary?.recent_activities ?? [];

  return (
    <div className="mx-auto max-w-[1160px] overflow-x-hidden px-3 py-5 sm:px-6 sm:py-7">
      {/* Header Row */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-serif-editorial text-2xl font-semibold tracking-tight text-[#0F172A] sm:text-[28px]">
            Body
          </h1>
          <p className="mt-0.5 text-xs text-[#64748B] sm:text-sm">
            {summary?.latest_date
              ? `Physiology & screen time · Latest data ${formatShortDate(summary.latest_date)}`
              : "Physiology, bedtime rhythm, and screen time."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 7d | 14d | 30d Segmented Control */}
          <div
            role="tablist"
            aria-label="Date range"
            className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5"
          >
            {([7, 14, 30] as RangeDays[]).map((d) => (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={rangeDays === d}
                onClick={() => setRangeDays(d)}
                className={`font-mono-code rounded-full px-3 py-1 text-xs font-medium transition ${
                  rangeDays === d
                    ? "bg-white text-[#0F172A] shadow-sm"
                    : "text-[#64748B] hover:text-[#0F172A]"
                }`}
              >
                {d}d
              </button>
            ))}
          </div>

          {/* Sync + Subtle Backfill 30d */}
          <button
            type="button"
            onClick={() => void handleSync(2)}
            disabled={syncingMode !== null}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A5F] px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-[#172E4C] disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${syncingMode === "recent" ? "animate-spin" : ""}`}
            />
            Sync
          </button>

          <button
            type="button"
            onClick={() => void handleSync(30)}
            disabled={syncingMode !== null}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#475569] transition hover:border-[#CBD5E1] hover:bg-[#FAFAF8] hover:text-[#0F172A] disabled:opacity-60"
          >
            {syncingMode === "backfill" && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9488]" />
            )}
            Backfill 30d
          </button>
        </div>
      </div>

      {/* Sync Status Banner */}
      {syncStatus && (
        <div
          className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs ${
            syncStatus.tone === "error"
              ? "border-[#FED7AA] bg-[#FFF7ED] text-[#9A3412]"
              : "border-[#CCFBF1] bg-[#F0FDFA] text-[#0F766E]"
          }`}
        >
          {syncStatus.text}
        </div>
      )}

      {error ? (
        <div className="rounded-2xl border border-[#FED7AA] bg-[#FFF7ED] p-4 text-sm text-[#9A3412]">
          {error}
        </div>
      ) : loading && !summary ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E2E8F0] bg-white py-16 text-sm text-[#64748B]">
          <Loader2 className="h-4 w-4 animate-spin text-[#0D9488]" />
          Loading physiological trends…
        </div>
      ) : summary ? (
        <div className="space-y-4">
          {/* 6 Physiological Metric Cards */}
          <section
            aria-label="Physiological metrics"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
          >
            {metricCards.map((cfg) => (
              <MetricSparkCard
                key={cfg.key}
                config={cfg}
                series={summary.series ?? []}
                latestValue={summary.latest?.[cfg.key]}
                latestDate={summary.latest_date}
                average={summary.averages?.[cfg.key]}
                delta={summary.deltas?.[cfg.key]}
              />
            ))}
          </section>

          {/* Bedtime Consistency Strip Card */}
          <BedtimeConsistencyCard series={summary.series ?? []} rangeDays={rangeDays} />

          {/* 2-Column Bottom Grid: Screen Time + Recent Activities */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <ScreenTimeCard screenTime={summary.screen_time} rangeDays={rangeDays} />

            {/* Recent Activities Card */}
            <section className="flex min-w-0 flex-col rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5">
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#0D9488]" />
                  <h2 className="font-serif-editorial text-lg font-semibold text-[#0F172A]">
                    Recent Activities
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => void handleAskAboutTrends()}
                  disabled={askingTrends}
                  title={
                    canSendDirect
                      ? "Send your recent sleep, HRV, and stress trends to chat"
                      : "Copy trend summary to paste in chat"
                  }
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1 text-xs font-medium text-[#1E3A5F] transition hover:border-[#CBD5E1] hover:bg-white disabled:opacity-60"
                >
                  {askingTrends ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : trendsFeedback ? (
                    <Check className="h-3 w-3 text-[#0D9488]" />
                  ) : (
                    <Send className="h-3 w-3 text-[#0D9488]" />
                  )}
                  {trendsFeedback === "sent"
                    ? "Sent to Chat"
                    : trendsFeedback === "copied"
                      ? "Copied"
                      : "Ask about trends"}
                </button>
              </div>

              {recentActivities.length > 0 ? (
                <ul className="divide-y divide-[#F1F5F9]">
                  {recentActivities.map((act, idx) => {
                    const parts = act.text.split("·").map((s) => s.trim());
                    const primary = parts[0] || act.text;
                    const rest = parts.slice(1).join(" · ");

                    return (
                      <li
                        key={`${act.date}-${act.text}-${idx}`}
                        className="flex items-center justify-between gap-3 py-2.5 first:pt-0.5 last:pb-0.5"
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#0D9488]" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-[#0F172A]">
                              {primary}
                            </p>
                            {rest && (
                              <p className="font-mono-code truncate text-xs tabular-nums text-[#64748B]">
                                {rest}
                              </p>
                            )}
                          </div>
                        </div>

                        <span className="font-mono-code shrink-0 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-0.5 text-[11px] tabular-nums text-[#475569]">
                          {formatShortDate(act.date)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center rounded-xl bg-[#FAFAF8] px-4 py-10 text-center">
                  <Activity className="mb-2 h-5 w-5 text-[#94A3B8]" />
                  <p className="text-xs font-medium text-[#475569]">
                    No recent activities logged yet
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                    Use Sync above to pull workouts from Garmin.
                  </p>
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </div>
  );
}
