<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { ArrowRight, FlaskConical, FolderOpen, Layers, Loader2, Maximize2, Search, Sparkles, X, ZoomIn, ZoomOut } from "lucide-vue-next";
import {
  fetchGraph,
  fetchMarkdownNote,
  revealVaultPath,
  runSynthesisMatrix,
  type GraphEdge,
  type GraphNode,
  type GraphResponse,
} from "@/lib/studioApi";
import { useAntigravityBridge } from "@/lib/antigravityBridge";
import MarkdownRender from "@/components/MarkdownRender.vue";

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

const graphData = ref<GraphResponse | null>(null);
const loading = ref(true);
const search = ref("");
const kindFilter = ref<"all" | "paper" | "concept" | "project">("all");
const selectedNode = ref<SimNode | null>(null);
const selectedNoteHtml = ref<string | null>(null);
const noteLoading = ref(false);
const multiSelectedSlugs = ref<string[]>([]);
const synthBusy = ref(false);
const toast = ref<string | null>(null);

const canvasRef = ref<HTMLCanvasElement | null>(null);
const { sendToChat } = useAntigravityBridge();

let simNodes: SimNode[] = [];
let simEdges: Array<{ s: SimNode; t: SimNode; raw: GraphEdge }> = [];
const simVersion = ref(0);
let resizeObserver: ResizeObserver | null = null;
let zoom = 0.85;
let panX = 0;
let panY = 0;
let draggingPan = false;
let lastMouse = { x: 0, y: 0 };
let hoveredNode: SimNode | null = null;
let rafId = 0;

function showToast(msg: string) {
  toast.value = msg;
  setTimeout(() => {
    if (toast.value === msg) toast.value = null;
  }, 2800);
}

function nodeRadius(n: SimNode): number {
  const deg = n.degree || 1;
  if (n.kind === "thesis_hub" || n.kind === "project" || n.kind === "chapter") return Math.min(14, 7 + Math.sqrt(deg) * 1.1);
  if (n.kind === "paper") return Math.min(11, 5 + Math.sqrt(deg) * 1.0);
  return Math.min(9, 3.8 + Math.sqrt(deg) * 0.75);
}

function nodeColor(n: SimNode): string {
  if (n.kind === "thesis_hub" || n.kind === "project" || n.kind === "chapter") return "#D97706";
  if (n.kind === "paper") {
    if (n.status === "done") return "#0D9488";
    if (n.status === "reading" || n.status === "socratic") return "#2563EB";
    return "#94A3B8";
  }
  return "#7C3AED";
}

function buildSimulation(data: GraphResponse) {
  const nodes: SimNode[] = data.nodes.map((n, i) => {
    const angle = (i / Math.max(1, data.nodes.length)) * Math.PI * 2;
    const isHub = n.kind === "thesis_hub" || n.kind === "project" || n.kind === "chapter";
    const r = isHub ? 110 + (i % 3) * 28 : n.kind === "paper" ? 260 + (i % 5) * 32 : 420 + (i % 7) * 28;
    return { ...n, x: Math.cos(angle) * r, y: Math.sin(angle) * r, vx: 0, vy: 0 };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = data.edges
    .map((e) => {
      const s = byId.get(e.source);
      const t = byId.get(e.target);
      return s && t ? { s, t, raw: e } : null;
    })
    .filter((x): x is { s: SimNode; t: SimNode; raw: GraphEdge } => x !== null);

  const degMap = new Map<string, number>();
  for (const e of edges) {
    degMap.set(e.s.id, (degMap.get(e.s.id) || 0) + 1);
    degMap.set(e.t.id, (degMap.get(e.t.id) || 0) + 1);
  }

  // Numerically stable degree-normalized force relaxation (zero Euler blow-up)
  for (let step = 0; step < 60; step++) {
    const alpha = 1 - step / 60;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      a.vx -= a.x * 0.004 * alpha;
      a.vy -= a.y * 0.004 * alpha;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy + 64;
        if (d2 > 45000) continue;
        const f = Math.min(8, (650 / d2) * alpha);
        a.vx -= dx * f * 0.06;
        a.vy -= dy * f * 0.06;
        b.vx += dx * f * 0.06;
        b.vy += dy * f * 0.06;
      }
    }
    for (const e of edges) {
      const dx = e.t.x - e.s.x;
      const dy = e.t.y - e.s.y;
      const dist = Math.hypot(dx, dy) || 1;
      const target = 115;
      const baseF = ((dist - target) / dist) * 0.18 * alpha;
      const ws = 1 / Math.max(1, degMap.get(e.s.id) || 1);
      const wt = 1 / Math.max(1, degMap.get(e.t.id) || 1);
      e.s.vx += dx * baseF * ws;
      e.s.vy += dy * baseF * ws;
      e.t.vx -= dx * baseF * wt;
      e.t.vy -= dy * baseF * wt;
    }
    for (const n of nodes) {
      n.vx = Math.max(-24, Math.min(24, n.vx * 0.8));
      n.vy = Math.max(-24, Math.min(24, n.vy * 0.8));
      n.x += n.vx;
      n.y += n.vy;
    }
  }

  // Center graph around origin
  if (nodes.length > 0) {
    let cx = 0;
    let cy = 0;
    for (const n of nodes) {
      cx += n.x;
      cy += n.y;
    }
    cx /= nodes.length;
    cy /= nodes.length;
    for (const n of nodes) {
      n.x -= cx;
      n.y -= cy;
    }
  }

  simNodes = nodes;
  simEdges = edges;
  simVersion.value++;
}

function fitToWindow() {
  const canvas = canvasRef.value;
  if (!canvas || simNodes.length === 0) return;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w < 40 || h < 40) return;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of simNodes) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }
  const spanX = Math.max(120, maxX - minX);
  const spanY = Math.max(120, maxY - minY);
  const pad = 72;
  zoom = Math.max(0.22, Math.min(1.4, Math.min((w - pad) / spanX, (h - pad) / spanY)));
  panX = -((minX + maxX) / 2) * zoom;
  panY = -((minY + maxY) / 2) * zoom;
  scheduleDraw();
}

const visibleSet = computed(() => {
  void simVersion.value;
  const q = search.value.trim().toLowerCase();
  const set = new Set<string>();
  for (const n of simNodes) {
    if (kindFilter.value === "project") {
      if (n.kind !== "thesis_hub" && n.kind !== "project" && n.kind !== "chapter") continue;
    } else if (kindFilter.value !== "all" && n.kind !== kindFilter.value) {
      continue;
    }
    if (q && !n.label.toLowerCase().includes(q) && !(n.slug || "").toLowerCase().includes(q)) continue;
    set.add(n.id);
  }
  return set;
});

function draw() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w === 0 || h === 0) return;
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#FAFAF8";
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w / 2 + panX, h / 2 + panY);
  ctx.scale(zoom, zoom);

  const vis = visibleSet.value;
  const focusId = selectedNode.value?.id || hoveredNode?.id || null;
  const focusNeighbors = new Set<string>();
  if (focusId) {
    focusNeighbors.add(focusId);
    for (const e of simEdges) {
      if (e.s.id === focusId) focusNeighbors.add(e.t.id);
      if (e.t.id === focusId) focusNeighbors.add(e.s.id);
    }
  }

  // Edges
  for (const e of simEdges) {
    if (!vis.has(e.s.id) || !vis.has(e.t.id)) continue;
    const isLit = !focusId || e.s.id === focusId || e.t.id === focusId;
    ctx.beginPath();
    ctx.moveTo(e.s.x, e.s.y);
    ctx.lineTo(e.t.x, e.t.y);
    ctx.strokeStyle = isLit && focusId ? "rgba(13,148,136,0.55)" : "rgba(148,163,184,0.28)";
    ctx.lineWidth = isLit && focusId ? 1.6 : 0.8;
    ctx.stroke();
  }

  // Nodes
  for (const n of simNodes) {
    if (!vis.has(n.id)) continue;
    const r = nodeRadius(n);
    const dimmed = Boolean(focusId && !focusNeighbors.has(n.id));
    const isMulti = Boolean(n.slug && multiSelectedSlugs.value.includes(n.slug));

    ctx.globalAlpha = dimmed ? 0.2 : 1;
    ctx.beginPath();
    ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
    ctx.fillStyle = nodeColor(n);
    ctx.fill();

    if (isMulti || n.id === selectedNode.value?.id) {
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = isMulti ? "#059669" : "#0F172A";
      ctx.stroke();
    }

    const isFocused = n.id === focusId;
    const isHub = n.kind === "thesis_hub" || n.kind === "project" || n.kind === "chapter" || (n.degree || 0) >= 18;
    const showLabel =
      isFocused ||
      isHub ||
      (zoom >= 1.15 && (n.kind === "paper" || (n.degree || 0) >= 8)) ||
      zoom >= 1.7;

    if (showLabel) {
      const fontSize = isFocused ? 11.5 : isHub ? 11 : 10;
      ctx.font = `${isFocused || isHub ? "600" : "500"} ${fontSize}px -apple-system, Inter, sans-serif`;
      const lbl = n.label.length > 26 ? `${n.label.slice(0, 25)}…` : n.label;
      const ly = n.y + r + 12;
      if (isFocused) {
        const tw = ctx.measureText(lbl).width;
        ctx.fillStyle = "rgba(255,255,255,0.92)";
        ctx.fillRect(n.x - tw / 2 - 4, ly - 10, tw + 8, 14);
      }
      ctx.fillStyle = isFocused ? "#0F172A" : "#334155";
      ctx.textAlign = "center";
      ctx.fillText(lbl, n.x, ly);
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function scheduleDraw() {
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(draw);
}

function screenToWorld(clientX: number, clientY: number) {
  const rect = canvasRef.value!.getBoundingClientRect();
  return {
    x: (clientX - rect.left - rect.width / 2 - panX) / zoom,
    y: (clientY - rect.top - rect.height / 2 - panY) / zoom,
  };
}

function hitTest(clientX: number, clientY: number): SimNode | null {
  const pt = screenToWorld(clientX, clientY);
  const vis = visibleSet.value;
  for (let i = simNodes.length - 1; i >= 0; i--) {
    const n = simNodes[i];
    if (!vis.has(n.id)) continue;
    const r = nodeRadius(n) + 4;
    if (Math.hypot(pt.x - n.x, pt.y - n.y) <= r) return n;
  }
  return null;
}

async function selectNode(node: SimNode | null) {
  selectedNode.value = node;
  selectedNoteHtml.value = null;
  scheduleDraw();
  if (node?.rel_path) {
    noteLoading.value = true;
    try {
      const res = await fetchMarkdownNote(node.rel_path);
      selectedNoteHtml.value = res.content ?? "";
    } catch {
      selectedNoteHtml.value = null;
    } finally {
      noteLoading.value = false;
    }
  }
}

function onPointerDown(e: PointerEvent) {
  const hit = hitTest(e.clientX, e.clientY);
  if (hit) {
    if (e.shiftKey && hit.kind === "paper" && hit.slug) {
      const cur = multiSelectedSlugs.value;
      multiSelectedSlugs.value = cur.includes(hit.slug)
        ? cur.filter((s) => s !== hit.slug)
        : [...cur, hit.slug];
      scheduleDraw();
      return;
    }
    void selectNode(hit);
    return;
  }
  draggingPan = true;
  lastMouse = { x: e.clientX, y: e.clientY };
}

function onPointerMove(e: PointerEvent) {
  if (draggingPan) {
    panX += e.clientX - lastMouse.x;
    panY += e.clientY - lastMouse.y;
    lastMouse = { x: e.clientX, y: e.clientY };
    scheduleDraw();
    return;
  }
  const hit = hitTest(e.clientX, e.clientY);
  if (hit !== hoveredNode) {
    hoveredNode = hit;
    scheduleDraw();
  }
}

function onPointerUp() {
  draggingPan = false;
}

async function handleOpenFolder(relPath?: string | null) {
  if (!relPath) return;
  try {
    await revealVaultPath(relPath);
    showToast(`Opened folder for ${relPath.split("/").pop()}`);
  } catch (e) {
    showToast(e instanceof Error ? e.message : "Could not open folder");
  }
}

function onDblClick(e: MouseEvent) {
  const hit = hitTest(e.clientX, e.clientY);
  if (hit?.rel_path) {
    void handleOpenFolder(hit.rel_path);
  }
}

function onWheel(e: WheelEvent) {
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.1 : 0.9;
  zoom = Math.max(0.28, Math.min(2.8, zoom * factor));
  scheduleDraw();
}

async function handleSynthesize() {
  if (multiSelectedSlugs.value.length < 2 || synthBusy.value) return;
  synthBusy.value = true;
  try {
    const res = await runSynthesisMatrix({ paper_slugs: multiSelectedSlugs.value });
    showToast(`Synthesized ${res.paper_count} papers → ${res.rel_path}`);
    multiSelectedSlugs.value = [];
  } catch (e) {
    showToast(e instanceof Error ? e.message : "Synthesis failed");
  } finally {
    synthBusy.value = false;
  }
}

async function handleCompareInChat() {
  if (multiSelectedSlugs.value.length < 2) return;
  const msg = `Compare and contrast these papers in my Socratic Studio graph: ${multiSelectedSlugs.value.join(", ")}`;
  const res = await sendToChat(msg);
  showToast(res === "sent" ? "Sent comparison to chat" : "Copied — paste in chat");
}

onMounted(async () => {
  if (canvasRef.value && typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => scheduleDraw());
    resizeObserver.observe(canvasRef.value);
  }
  loading.value = true;
  try {
    const data = await fetchGraph();
    graphData.value = data;
    buildSimulation(data);
  } finally {
    loading.value = false;
    await nextTick();
    fitToWindow();
  }
  window.addEventListener("resize", scheduleDraw);
});

onUnmounted(() => {
  cancelAnimationFrame(rafId);
  resizeObserver?.disconnect();
  window.removeEventListener("resize", scheduleDraw);
});

watch([search, kindFilter], scheduleDraw);
</script>

<template>
  <div class="relative flex h-[calc(100vh-3rem)] flex-col overflow-hidden">
    <!-- Top Controls -->
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-white px-4 py-2 text-xs">
      <div class="flex flex-wrap items-center gap-2">
        <div class="relative w-52">
          <Search class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
          <input
            v-model="search"
            type="text"
            placeholder="Search nodes…"
            class="w-full rounded-full border border-[#E2E8F0] bg-[#FAFAF8] py-1 pl-8 pr-3 text-xs focus:border-[#0D9488] focus:bg-white focus:outline-none"
          />
        </div>

        <div class="flex items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5">
          <button
            v-for="k in (['all', 'paper', 'concept', 'project'] as const)"
            :key="k"
            type="button"
            @click="kindFilter = k"
            :class="[
              'rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize transition',
              kindFilter === k ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B]',
            ]"
          >
            {{ k }}
          </button>
        </div>

        <span v-if="graphData" class="text-[11px] text-[#64748B]">
          {{ graphData.stats.total_nodes }} nodes · {{ graphData.stats.total_edges }} edges · Shift+click papers to synthesize
        </span>
      </div>

      <div class="flex items-center gap-1">
        <span v-if="toast" class="mr-2 rounded-full bg-[#F0FDFA] px-2.5 py-0.5 text-[11px] font-medium text-[#0F766E] ring-1 ring-[#99F6E4]">
          {{ toast }}
        </span>
        <button type="button" @click="fitToWindow" title="Fit graph to window" class="rounded-lg p-1.5 text-[#475569] hover:bg-slate-100">
          <Maximize2 class="h-3.5 w-3.5" />
        </button>
        <button type="button" @click="zoom = Math.max(0.22, zoom * 0.85); scheduleDraw()" class="rounded-lg p-1.5 text-[#475569] hover:bg-slate-100">
          <ZoomOut class="h-3.5 w-3.5" />
        </button>
        <button type="button" @click="zoom = Math.min(2.6, zoom * 1.15); scheduleDraw()" class="rounded-lg p-1.5 text-[#475569] hover:bg-slate-100">
          <ZoomIn class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Canvas + Inspector Drawer -->
    <div class="relative flex min-h-0 flex-1">
      <div v-if="loading" class="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-[#FAFAF8]/80 text-xs text-[#64748B]">
        <Loader2 class="h-4 w-4 animate-spin text-[#0D9488]" />
        Building Knowledge Graph…
      </div>

      <canvas
        ref="canvasRef"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @dblclick="onDblClick"
        @wheel="onWheel"
        class="h-full w-full flex-1 cursor-grab active:cursor-grabbing"
      />

      <!-- Node Inspector Drawer -->
      <aside
        v-if="selectedNode"
        class="flex w-full max-w-sm shrink-0 flex-col border-l border-[#E2E8F0] bg-white p-4 shadow-lg"
      >
        <div class="mb-2 flex items-start justify-between gap-2 border-b border-[#F1F5F9] pb-2">
          <div>
            <span class="rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[10px] font-semibold uppercase text-[#475569]">
              {{ selectedNode.kind }}
            </span>
            <h2 class="font-serif-editorial mt-1 text-base font-semibold text-[#0F172A]">
              {{ selectedNode.label }}
            </h2>
          </div>
          <button type="button" @click="selectedNode = null; scheduleDraw()" class="rounded-full p-1 text-[#64748B] hover:bg-slate-100">
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="mb-3 flex flex-wrap items-center gap-2">
          <RouterLink
            v-if="selectedNode.kind === 'paper' && selectedNode.slug"
            :to="`/paper/${encodeURIComponent(selectedNode.slug)}`"
            class="inline-flex items-center gap-1 rounded-full bg-[#0D9488] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0F766E]"
          >
            Open Paper
            <ArrowRight class="h-3.5 w-3.5" />
          </RouterLink>
          <RouterLink
            v-if="selectedNode.kind === 'paper' && selectedNode.slug && (selectedNode.lab_count || 0) > 0"
            :to="`/paper/${encodeURIComponent(selectedNode.slug)}?open=lab`"
            class="inline-flex items-center gap-1 rounded-full border border-[#DDD6FE] bg-[#F5F3FF] px-3 py-1.5 text-xs font-semibold text-[#6D28D9] transition hover:bg-[#EDE9FE]"
            title="Open Interactive Lab widgets for this paper"
          >
            <FlaskConical class="h-3.5 w-3.5" />
            Lab · {{ selectedNode.lab_count }}
          </RouterLink>
          <button
            v-if="selectedNode.rel_path"
            type="button"
            @click="handleOpenFolder(selectedNode.rel_path)"
            class="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-3 py-1.5 text-xs font-medium text-[#334155] transition hover:border-[#0D9488] hover:bg-[#F0FDFA] hover:text-[#0F766E]"
            :title="`Reveal ${selectedNode.rel_path} in Finder`"
          >
            <FolderOpen class="h-3.5 w-3.5" />
            Open Folder
          </button>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto">
          <div v-if="noteLoading" class="flex items-center gap-1.5 text-xs text-[#64748B]">
            <Loader2 class="h-3.5 w-3.5 animate-spin" /> Loading note…
          </div>
          <MarkdownRender v-else-if="selectedNoteHtml" :content="selectedNoteHtml" />
          <p v-else class="text-xs text-[#64748B]">No note body available for this node yet.</p>
        </div>
      </aside>
    </div>

    <!-- Floating Multi-Select Synthesis Bar -->
    <div
      v-if="multiSelectedSlugs.length >= 2"
      class="absolute bottom-5 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#0F172A]/10 bg-[#0F172A] px-4 py-2 text-xs text-white shadow-xl"
    >
      <span class="font-medium">{{ multiSelectedSlugs.length }} papers selected</span>
      <button
        type="button"
        :disabled="synthBusy"
        @click="handleSynthesize"
        class="inline-flex items-center gap-1 rounded-full bg-[#0D9488] px-3 py-1 font-semibold hover:bg-[#0F766E]"
      >
        <Layers class="h-3.5 w-3.5" />
        Synthesize Matrix
      </button>
      <button
        type="button"
        @click="handleCompareInChat"
        class="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 font-medium hover:bg-white/25"
      >
        <Sparkles class="h-3.5 w-3.5 text-[#2DD4BF]" />
        Compare in Chat
      </button>
      <button type="button" @click="multiSelectedSlugs = []; scheduleDraw()" class="p-1 text-white/70 hover:text-white">
        <X class="h-3.5 w-3.5" />
      </button>
    </div>
  </div>
</template>
