<script setup lang="ts">
import { computed } from "vue";
import type { GraphEdge, GraphNode } from "@/lib/studioApi";

const props = defineProps<{
  slug: string;
  paperTitle: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}>();

const neighbors = computed(() => {
  const centerId = `paper:${props.slug}`;
  const nodeMap = new Map(props.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const out: Array<{ id: string; label: string; kind: string }> = [];
  for (const e of props.edges) {
    const otherId = e.source === centerId ? e.target : e.target === centerId ? e.source : null;
    if (!otherId || seen.has(otherId)) continue;
    const node = nodeMap.get(otherId);
    if (!node) continue;
    seen.add(otherId);
    out.push({ id: node.id, label: node.label, kind: node.kind });
  }
  return out.slice(0, 12);
});

const positioned = computed(() => {
  const cx = 220;
  const cy = 78;
  const rx = 148;
  const ry = 52;
  const n = neighbors.value.length || 1;
  return neighbors.value.map((item, i) => {
    const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
    return {
      ...item,
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * ry,
    };
  });
});

function nodeColor(kind: string) {
  if (kind === "project") return "#D97706";
  if (kind === "paper") return "#0284C7";
  return "#0D9488";
}
</script>

<template>
  <div class="rounded-2xl border border-[#E2E8F0] bg-white px-3 py-2">
    <div class="mb-1 flex items-center justify-between text-[11px] text-[#64748B]">
      <span class="font-semibold text-[#0F172A]">Local Graph</span>
      <span>{{ neighbors.length }} linked nodes</span>
    </div>
    <svg viewBox="0 0 440 156" class="h-[130px] w-full">
      <line
        v-for="nb in positioned"
        :key="`e-${nb.id}`"
        x1="220"
        y1="78"
        :x2="nb.x"
        :y2="nb.y"
        stroke="#CBD5E1"
        stroke-width="1.4"
      />
      <g v-for="nb in positioned" :key="nb.id">
        <circle :cx="nb.x" :cy="nb.y" r="5" :fill="nodeColor(nb.kind)" />
        <text
          :x="nb.x"
          :y="nb.y + (nb.y > 78 ? 14 : -9)"
          text-anchor="middle"
          font-size="9.5"
          fill="#334155"
        >
          {{ nb.label.length > 20 ? `${nb.label.slice(0, 19)}…` : nb.label }}
        </text>
      </g>
      <circle cx="220" cy="78" r="8" fill="#0F172A" />
      <text x="220" y="98" text-anchor="middle" font-size="10" font-weight="700" fill="#0F172A">
        {{ paperTitle.length > 28 ? `${paperTitle.slice(0, 27)}…` : paperTitle }}
      </text>
    </svg>
  </div>
</template>
