"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowUpRight, Network, Plus, RefreshCw } from "lucide-react";
import type { GraphEdge, GraphNode } from "@/lib/studioApi";

interface PositionedNeighbor {
  node: GraphNode;
  x: number;
  y: number;
  strength: number;
  reinforcements: number;
  rel: string;
}

function nodeFill(kind: GraphNode["kind"]): string {
  if (kind === "thesis_hub") return "#D95F38";
  if (kind === "chapter") return "#C27803";
  if (kind === "project") return "#1E3A5F";
  if (kind === "paper") return "#2563EB";
  return "#0D9488";
}

function edgeColor(strength: number, isHovered: boolean): string {
  if (strength >= 0.7) return isHovered ? "#0F766E" : "#0D9488";
  if (strength >= 0.42) return isHovered ? "#0D9488" : "rgba(13, 148, 136, 0.62)";
  return isHovered ? "#475569" : "rgba(100, 116, 139, 0.35)";
}

export function LocalPaperGraph({
  slug,
  paperTitle,
  nodes,
  edges,
  loading = false,
  onSelectConceptNode,
  onQuickAddConcept,
  onRefresh,
}: {
  slug: string;
  paperTitle?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  loading?: boolean;
  onSelectConceptNode?: (node: GraphNode) => void;
  onQuickAddConcept?: (name: string) => Promise<void> | void;
  onRefresh?: () => void;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newConcept, setNewConcept] = useState("");

  const centerId = `paper:${slug}`;

  const { centerNode, neighbors, avgSynapsePct } = useMemo(() => {
    const byId = new Map<string, GraphNode>();
    for (const n of nodes) byId.set(n.id, n);

    const center = byId.get(centerId) || null;
    const neighborMap = new Map<
      string,
      { node: GraphNode; strength: number; reinforcements: number; rel: string }
    >();

    for (const e of edges) {
      let otherId: string | null = null;
      if (e.source === centerId) otherId = e.target;
      else if (e.target === centerId) otherId = e.source;
      if (!otherId || otherId === centerId) continue;

      const other = byId.get(otherId);
      if (!other) continue;
      const strength = typeof e.strength === "number" ? e.strength : 0.3;
      const reinforcements = typeof e.reinforcements === "number" ? e.reinforcements : 0;
      const prev = neighborMap.get(otherId);
      if (!prev || strength > prev.strength) {
        neighborMap.set(otherId, { node: other, strength, reinforcements, rel: e.rel });
      }
    }

    // Sort projects/chapters first, then concepts by strength, then related papers
    const kindRank = (k: GraphNode["kind"]) =>
      k === "thesis_hub" ? 0 : k === "project" || k === "chapter" ? 1 : k === "concept" ? 2 : 3;

    const list = Array.from(neighborMap.values()).sort(
      (a, b) =>
        kindRank(a.node.kind) - kindRank(b.node.kind) ||
        b.strength - a.strength ||
        a.node.label.localeCompare(b.node.label),
    );

    // Position radially in an elliptical widescreen layout (viewBox 520 x 210)
    const cx = 260;
    const cy = 105;
    const count = list.length;
    const positioned: PositionedNeighbor[] = list.map((item, idx) => {
      const ring = count > 10 && idx % 2 === 1 ? 1.16 : 0.92;
      const angle = (idx / Math.max(1, count)) * Math.PI * 2 - Math.PI / 2;
      const rx = Math.min(205, 130 + count * 6) * ring;
      const ry = Math.min(76, 56 + count * 2) * ring;
      return {
        ...item,
        x: cx + Math.cos(angle) * rx,
        y: cy + Math.sin(angle) * ry,
      };
    });

    const avg =
      positioned.length > 0
        ? Math.round(
            (positioned.reduce((acc, item) => acc + item.strength, 0) / positioned.length) * 100,
          )
        : 30;

    return {
      centerNode: center,
      neighbors: positioned,
      avgSynapsePct: avg,
    };
  }, [centerId, edges, nodes]);

  const hoveredItem = useMemo(
    () => neighbors.find((n) => n.node.id === hoveredId) ?? null,
    [hoveredId, neighbors],
  );

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newConcept.trim();
    if (!clean || !onQuickAddConcept) return;
    setNewConcept("");
    setAdding(false);
    await onQuickAddConcept(clean);
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white">
      {/* Compact Local Graph Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#F1F5F9] px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <Network className="h-3.5 w-3.5 shrink-0 text-[#0D9488]" />
          <span className="truncate text-[11px] font-semibold text-[#0F172A]">Local Graph</span>
          <span className="rounded-full bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-medium text-[#64748B]">
            {neighbors.length} link{neighbors.length === 1 ? "" : "s"}
          </span>
          {neighbors.length > 0 && (
            <span
              className="hidden sm:inline-flex items-center gap-1 rounded-full bg-[#F0FDFA] px-1.5 py-0.5 text-[10px] font-medium text-[#0F766E]"
              title="Average synaptic edge strength around this paper"
            >
              Synapse {avgSynapsePct}%
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onQuickAddConcept && (
            <button
              type="button"
              onClick={() => setAdding((v) => !v)}
              className="inline-flex items-center gap-0.5 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2 py-0.5 text-[10px] font-medium text-[#1E3A5F] transition hover:border-[#0D9488] hover:text-[#0D9488]"
              title="Link a new concept node directly to this paper"
            >
              <Plus className="h-2.5 w-2.5" />
              Node
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-full p-1 text-[#64748B] transition hover:bg-slate-100 hover:text-[#0F172A]"
              title="Refresh local graph"
              aria-label="Refresh local graph"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            </button>
          )}
          <Link
            href={`/graph?focus=${encodeURIComponent(centerId)}`}
            className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium text-[#64748B] transition hover:bg-slate-100 hover:text-[#0F172A]"
            title="Open full Knowledge Graph centered on this paper"
          >
            <span>Full</span>
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        </div>
      </div>

      {adding && (
        <form
          onSubmit={(e) => void handleQuickSubmit(e)}
          className="flex shrink-0 items-center gap-1.5 border-b border-[#F1F5F9] bg-[#FAFAF8] px-2.5 py-1.5"
        >
          <input
            type="text"
            autoFocus
            value={newConcept}
            onChange={(e) => setNewConcept(e.target.value)}
            placeholder="Add & link concept node (e.g. Amortized inference)…"
            className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] text-[#0F172A] outline-none focus:border-[#0D9488]"
          />
          <button
            type="submit"
            disabled={!newConcept.trim()}
            className="rounded-lg bg-[#0D9488] px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-[#0F766E] disabled:opacity-45"
          >
            Link
          </button>
        </form>
      )}

      {/* Interactive Local Constellation SVG */}
      <div className="relative min-h-0 flex-1 bg-[#FAFAF8]/60">
        {neighbors.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center text-[11px] text-[#94A3B8]">
            <p>
              No linked concepts yet. Type <code className="font-mono-code text-[#0F766E]">[[Concept]]</code> in Notes or confirm concepts during Socratic Dialogue to expand this graph live.
            </p>
          </div>
        ) : (
          <svg
            viewBox="0 0 520 210"
            preserveAspectRatio="xMidYMid meet"
            className="h-full w-full select-none"
          >
            {/* Synaptic Edges */}
            {neighbors.map((item) => {
              const isHover = hoveredId === item.node.id;
              const strokeW = 1.1 + item.strength * 3.2;
              return (
                <g key={`edge-${item.node.id}`}>
                  {item.strength >= 0.7 && (
                    <line
                      x1={260}
                      y1={105}
                      x2={item.x}
                      y2={item.y}
                      stroke="rgba(13, 148, 136, 0.22)"
                      strokeWidth={strokeW + 4}
                      strokeLinecap="round"
                    />
                  )}
                  <line
                    x1={260}
                    y1={105}
                    x2={item.x}
                    y2={item.y}
                    stroke={edgeColor(item.strength, isHover)}
                    strokeWidth={isHover ? strokeW + 0.9 : strokeW}
                    strokeLinecap="round"
                    className="transition-all duration-300"
                  />
                </g>
              );
            })}

            {/* Neighbor Nodes */}
            {neighbors.map((item) => {
              const isHover = hoveredId === item.node.id;
              const r = item.node.kind === "project" || item.node.kind === "chapter" ? 7.5 : 6.2;
              const label =
                item.node.label.length > 22
                  ? `${item.node.label.slice(0, 20).trimEnd()}…`
                  : item.node.label;
              const labelY = item.y < 105 ? item.y - r - 5 : item.y + r + 11;
              return (
                <g
                  key={item.node.id}
                  onMouseEnter={() => setHoveredId(item.node.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onSelectConceptNode?.(item.node)}
                  className="cursor-pointer"
                >
                  {item.node.quiz_grade && (
                    <circle
                      cx={item.x}
                      cy={item.y}
                      r={r + 3.2}
                      fill="none"
                      stroke="#0D9488"
                      strokeWidth={1.3}
                      strokeDasharray="2 2"
                    />
                  )}
                  <circle
                    cx={item.x}
                    cy={item.y}
                    r={isHover ? r + 1.8 : r}
                    fill={nodeFill(item.node.kind)}
                    stroke="#FFFFFF"
                    strokeWidth={1.8}
                    className="transition-all duration-200"
                  />
                  <text
                    x={item.x}
                    y={labelY}
                    textAnchor="middle"
                    className={`fill-[#334155] text-[9.5px] font-medium transition-opacity ${
                      isHover ? "fill-[#0F172A] font-semibold" : ""
                    }`}
                  >
                    {label}
                  </text>
                </g>
              );
            })}

            {/* Center Paper Node */}
            <g>
              <circle
                cx={260}
                cy={105}
                r={11.5}
                fill="rgba(30, 58, 95, 0.14)"
              />
              <circle
                cx={260}
                cy={105}
                r={8.5}
                fill="#1E3A5F"
                stroke="#FFFFFF"
                strokeWidth={2}
              />
              <text
                x={260}
                y={127}
                textAnchor="middle"
                className="fill-[#0F172A] text-[10px] font-semibold"
              >
                {(() => {
                  const t = centerNode?.label || paperTitle || slug;
                  return t.length > 26 ? `${t.slice(0, 24).trimEnd()}…` : t;
                })()}
              </text>
            </g>
          </svg>
        )}

        {/* Subtle Hover Tooltip showing exact synaptic strength */}
        {hoveredItem && (
          <div className="pointer-events-none absolute bottom-1.5 left-2 right-2 flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white/95 px-2.5 py-1 text-[10px] text-[#334155] shadow-sm backdrop-blur-sm">
            <span className="truncate font-semibold text-[#0F172A]">
              {hoveredItem.node.label}
            </span>
            <span className="shrink-0 font-mono-code text-[#0F766E]">
              Synapse {Math.round(hoveredItem.strength * 100)}%
              {hoveredItem.reinforcements > 0 ? ` · ${hoveredItem.reinforcements}×` : ""}
              {hoveredItem.node.quiz_grade ? ` · Quiz ${hoveredItem.node.quiz_grade}` : ""}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
