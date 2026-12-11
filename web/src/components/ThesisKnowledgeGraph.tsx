"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type ForceCollide,
  type ForceLink,
  type ForceManyBody,
  type ForceX,
  type ForceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import {
  Activity,
  ArrowRight,
  Check,
  Edit3,
  FileText,
  Focus,
  Layers,
  Maximize2,
  MessageSquare,
  Plus,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import {
  createMarkdownNote,
  fetchGraph,
  fetchMarkdownNote,
  runSynthesisMatrix,
  saveMarkdownNote,
  type GraphNode,
  type GraphResponse,
} from "@/lib/studioApi";
import { useAntigravityBridge } from "@/lib/antigravityBridge";
import { MarkdownViewer } from "@/components/MarkdownViewer";

type GraphMode = "global" | "local";
type LocalDepth = 1 | 2;

interface GraphSettings {
  showPapers: boolean;
  showConcepts: boolean;
  showProjectsAndChapters: boolean;
  showOrphans: boolean;
  showArrows: boolean;
  textFadeThreshold: number;
  nodeSize: number;
  linkThickness: number;
  centerForce: number;
  repelForce: number;
  linkForce: number;
  linkDistance: number;
}

const DEFAULT_SETTINGS: GraphSettings = {
  showPapers: true,
  showConcepts: true,
  showProjectsAndChapters: true,
  showOrphans: true,
  showArrows: false,
  textFadeThreshold: 0.65,
  nodeSize: 1.0,
  linkThickness: 0.9,
  centerForce: 0.08,
  repelForce: 220,
  linkForce: 0.45,
  linkDistance: 85,
};

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

interface SimNode extends GraphNode, SimulationNodeDatum {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx?: number | null;
  fy?: number | null;
  visDegree: number;
  baseR: number;
  r: number;
  color: string;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  source: SimNode | string;
  target: SimNode | string;
  rel: string;
}

interface RenderEdge {
  s: SimNode;
  t: SimNode;
  rel: string;
  hasReverse: boolean;
  strength: number;
  reinforcements: number;
}

interface CameraState {
  x: number;
  y: number;
  k: number;
}

function nodeColor(n: GraphNode): string {
  if (n.kind === "thesis_hub") return "#D95F38";
  if (n.kind === "chapter") return "#C27803";
  if (n.kind === "project") return "#1E3A5F";
  if (n.kind === "paper") {
    if (n.status === "done") return "#0D9488";
    if (n.status === "reading") return "#2563EB";
    return "#94A3B8";
  }
  return "#64748B";
}

function baseNodeRadius(n: GraphNode, visDegree: number): number {
  const deg = Math.max(0, visDegree);
  const scaled = 3.0 + Math.log2(deg + 1) * 1.15;
  if (n.kind === "thesis_hub") return scaled + 2.0;
  if (n.kind === "chapter" || n.kind === "project") return scaled + 0.8;
  return scaled;
}

function kindSortRank(kind: GraphNode["kind"]): number {
  if (kind === "thesis_hub") return 0;
  if (kind === "chapter") return 1;
  if (kind === "project") return 2;
  if (kind === "paper") return 3;
  return 4;
}

function kindDisplayLabel(n: GraphNode): string {
  if (n.kind === "thesis_hub") return "Thesis Hub";
  if (n.kind === "chapter") return "Chapter";
  if (n.kind === "project") return "Project";
  if (n.kind === "paper") {
    if (n.status === "done") return "Paper · Done";
    if (n.status === "reading") return "Paper · Reading";
    return "Paper · To-Read";
  }
  return "Concept";
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(0.001, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function resolveFocusNodeId(nodes: GraphNode[], focus: string | null | undefined): string | null {
  if (!focus) return null;
  const trimmed = focus.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  const candidates = [trimmed, `proj:${trimmed}`, `paper:${trimmed}`, `concept:${trimmed}`];
  for (const id of candidates) {
    const exact = nodes.find((n) => n.id === id);
    if (exact) return exact.id;
  }
  const bySlugOrLabel = nodes.find(
    (n) =>
      (n.slug && n.slug.toLowerCase() === lower) ||
      n.label.toLowerCase() === lower ||
      n.id.toLowerCase() === lower,
  );
  return bySlugOrLabel ? bySlugOrLabel.id : null;
}

function pickDefaultHubId(nodes: GraphNode[]): string | null {
  const diss = nodes.find((n) => n.id === "proj:Dissertation");
  if (diss) return diss.id;
  const hub = nodes.find((n) => n.kind === "thesis_hub");
  if (hub) return hub.id;
  if (nodes.length === 0) return null;
  let best = nodes[0];
  for (const n of nodes) {
    if ((n.degree || 0) > (best.degree || 0)) best = n;
  }
  return best.id;
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between py-1 text-left text-[11px] text-[#334155] transition hover:text-[#0F172A]"
    >
      <span>{label}</span>
      <span
        className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
          checked ? "bg-[#1E3A5F]" : "bg-[#CBD5E1]"
        }`}
      >
        <span
          className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-sm transition-transform ${
            checked ? "translate-x-3.5" : "translate-x-0.5"
          }`}
        />
      </span>
    </button>
  );
}

function SliderRow({
  label,
  value,
  displayValue,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  displayValue: string;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
}) {
  return (
    <label className="block py-1">
      <div className="mb-1 flex items-center justify-between text-[11px]">
        <span className="text-[#334155]">{label}</span>
        <span className="font-mono-code text-[10px] text-[#64748B]">{displayValue}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1 w-full cursor-pointer appearance-none rounded-full bg-[#E2E8F0] accent-[#1E3A5F]"
      />
    </label>
  );
}

export function ThesisKnowledgeGraph({
  graph,
  initialFocus,
  onGraphRefresh,
}: {
  graph: GraphResponse;
  initialFocus?: string | null;
  onGraphRefresh?: (nextGraph: GraphResponse) => void;
}) {
  const router = useRouter();
  const [activeGraph, setActiveGraph] = useState<GraphResponse>(graph);
  const [mode, setMode] = useState<GraphMode>("global");
  const [localDepth, setLocalDepth] = useState<LocalDepth>(1);
  const [settings, setSettings] = useState<GraphSettings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(false);

  const initialFocusId = useMemo(
    () => resolveFocusNodeId(graph.nodes, initialFocus),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [selectedId, setSelectedId] = useState<string | null>(initialFocusId);
  const [localAnchorId, setLocalAnchorId] = useState<string | null>(
    () => initialFocusId || pickDefaultHubId(graph.nodes),
  );
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(Boolean(initialFocusId));
  const [inspectorTab, setInspectorTab] = useState<"links" | "note">("note");

  const [search, setSearch] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);

  const [noteContent, setNoteContent] = useState<string>("");
  const [noteLoading, setNoteLoading] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [showNewNote, setShowNewNote] = useState(false);
  const [newNoteFolder, setNewNoteFolder] = useState<"Concepts" | "Projects">("Concepts");
  const [newNoteTitle, setNewNoteTitle] = useState("");
  const [creatingNote, setCreatingNote] = useState(false);
  const [newNoteError, setNewNoteError] = useState<string | null>(null);

  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const [synthesizing, setSynthesizing] = useState(false);
  const [synapseSpotlight, setSynapseSpotlight] = useState(false);
  const [vitalityOpen, setVitalityOpen] = useState(false);
  const [synthesisBanner, setSynthesisBanner] = useState<{
    message: string;
    notePath?: string;
    error?: boolean;
  } | null>(null);
  const { sendToChat } = useAntigravityBridge();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const newNoteInputRef = useRef<HTMLInputElement | null>(null);

  const simRef = useRef<{
    simulation: Simulation<SimNode, SimLink> | null;
    nodes: SimNode[];
    nodeMap: Map<string, SimNode>;
    renderEdges: RenderEdge[];
    neighbors: Map<string, Set<string>>;
    mode: GraphMode;
    filterSignature: string;
    localCenterKey: string;
  }>({
    simulation: null,
    nodes: [],
    nodeMap: new Map(),
    renderEdges: [],
    neighbors: new Map(),
    mode: "global",
    filterSignature: "",
    localCenterKey: "",
  });

  const viewRef = useRef<CameraState>({ x: 0, y: 0, k: 0.7 });
  const targetCamRef = useRef<CameraState | null>(null);
  const hasFittedInitialRef = useRef<boolean>(false);
  const pendingFocusNodeIdRef = useRef<string | null>(initialFocusId);
  const autoEditNextNodeRef = useRef<string | null>(null);

  const rafIdRef = useRef<number>(0);
  const drawFrameRef = useRef<(() => void) | null>(null);

  const hoverAnimRef = useRef<{
    activeId: string | null;
    progress: number;
  }>({
    activeId: null,
    progress: 0,
  });

  const interactionRef = useRef<{
    hoveredId: string | null;
    dragNode: SimNode | null;
    dragReheated: boolean;
    panning: boolean;
    downX: number;
    downY: number;
    lastX: number;
    lastY: number;
    dragDist: number;
  }>({
    hoveredId: null,
    dragNode: null,
    dragReheated: false,
    panning: false,
    downX: 0,
    downY: 0,
    lastX: 0,
    lastY: 0,
    dragDist: 0,
  });

  // Live refs for zero-overhead canvas rendering
  const settingsRef = useRef<GraphSettings>(settings);
  const selectedIdRef = useRef<string | null>(selectedId);
  const inspectorOpenRef = useRef<boolean>(inspectorOpen);
  const searchMatchSetRef = useRef<Set<string> | null>(null);
  const multiSelectedSetRef = useRef<Set<string>>(new Set());
  const synapseSpotlightRef = useRef<boolean>(false);

  settingsRef.current = settings;
  selectedIdRef.current = selectedId;
  inspectorOpenRef.current = inspectorOpen;
  multiSelectedSetRef.current = new Set(multiSelectedIds);
  synapseSpotlightRef.current = synapseSpotlight;

  const wakeRenderLoop = useCallback(() => {
    if (rafIdRef.current === 0 && drawFrameRef.current) {
      rafIdRef.current = requestAnimationFrame(drawFrameRef.current);
    }
  }, []);

  useEffect(() => {
    setActiveGraph(graph);
  }, [graph]);

  useEffect(() => {
    if (!initialFocus) return;
    const resolved = resolveFocusNodeId(activeGraph.nodes, initialFocus);
    if (resolved) {
      const resolvedNode = activeGraph.nodes.find((n) => n.id === resolved);
      setSelectedId(resolved);
      setLocalAnchorId(resolved);
      setInspectorTab(resolvedNode?.rel_path ? "note" : "links");
      setInspectorOpen(true);
      pendingFocusNodeIdRef.current = resolved;
      const sn = simRef.current.nodeMap.get(resolved);
      if (sn && Number.isFinite(sn.x) && Number.isFinite(sn.y)) {
        const w = containerRef.current?.clientWidth || 1200;
        const k = Math.min(1.8, Math.max(viewRef.current.k, 1.15));
        const shiftX = w >= 768 ? -172 : 0;
        targetCamRef.current = { x: -sn.x * k + shiftX, y: -sn.y * k, k };
        pendingFocusNodeIdRef.current = null;
        wakeRenderLoop();
      }
    }
  }, [initialFocus, activeGraph.nodes, wakeRenderLoop]);

  useEffect(() => {
    if (showNewNote) {
      const id = setTimeout(() => newNoteInputRef.current?.focus(), 20);
      return () => clearTimeout(id);
    }
  }, [showNewNote]);

  // Close search dropdown on outside click & clear multi-select on Escape
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && multiSelectedSetRef.current.size > 0) {
        setMultiSelectedIds([]);
        wakeRenderLoop();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [wakeRenderLoop]);

  // Full graph adjacency & quick lookups
  const { fullNodeMap, fullAdj, defaultHubId } = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const n of activeGraph.nodes) map.set(n.id, n);

    const adj = new Map<string, Set<string>>();
    for (const e of activeGraph.edges) {
      if (!map.has(e.source) || !map.has(e.target) || e.source === e.target) continue;
      let sa = adj.get(e.source);
      if (!sa) {
        sa = new Set<string>();
        adj.set(e.source, sa);
      }
      sa.add(e.target);

      let ta = adj.get(e.target);
      if (!ta) {
        ta = new Set<string>();
        adj.set(e.target, ta);
      }
      ta.add(e.source);
    }

    return {
      fullNodeMap: map,
      fullAdj: adj,
      defaultHubId: pickDefaultHubId(activeGraph.nodes),
    };
  }, [activeGraph]);

  const activeLocalCenterId = useMemo(() => {
    if (selectedId && fullNodeMap.has(selectedId)) return selectedId;
    if (localAnchorId && fullNodeMap.has(localAnchorId)) return localAnchorId;
    return defaultHubId;
  }, [selectedId, localAnchorId, fullNodeMap, defaultHubId]);

  // Build visible nodes & edges from mode + filter settings (search spotlights without rebuilding physics)
  const { visibleNodes, visibleEdges, visibleAdj, visibleUniqueEdgeCount } = useMemo(() => {
    let localSet: Set<string> | null = null;
    if (mode === "local" && activeLocalCenterId && fullNodeMap.has(activeLocalCenterId)) {
      localSet = new Set<string>([activeLocalCenterId]);
      const hop1 = fullAdj.get(activeLocalCenterId);
      if (hop1) {
        for (const id of hop1) localSet.add(id);
        if (localDepth === 2) {
          for (const id1 of hop1) {
            const hop2 = fullAdj.get(id1);
            if (hop2) {
              for (const id2 of hop2) localSet.add(id2);
            }
          }
        }
      }
    }

    const passesKind = (n: GraphNode): boolean => {
      if (mode === "local" && n.id === activeLocalCenterId) return true;
      if (n.kind === "paper") return settings.showPapers;
      if (n.kind === "concept") return settings.showConcepts;
      return settings.showProjectsAndChapters;
    };

    const candidateSet = new Set<string>();
    for (const n of activeGraph.nodes) {
      if (localSet && !localSet.has(n.id)) continue;
      if (!passesKind(n)) continue;
      candidateSet.add(n.id);
    }

    const candidateEdges = activeGraph.edges.filter(
      (e) => e.source !== e.target && candidateSet.has(e.source) && candidateSet.has(e.target),
    );

    const adj = new Map<string, Set<string>>();
    const seenUndir = new Set<string>();
    for (const e of candidateEdges) {
      let sa = adj.get(e.source);
      if (!sa) {
        sa = new Set<string>();
        adj.set(e.source, sa);
      }
      sa.add(e.target);

      let ta = adj.get(e.target);
      if (!ta) {
        ta = new Set<string>();
        adj.set(e.target, ta);
      }
      ta.add(e.source);

      const uKey = e.source < e.target ? `${e.source}\0${e.target}` : `${e.target}\0${e.source}`;
      seenUndir.add(uKey);
    }

    const finalSet = new Set<string>();
    for (const n of activeGraph.nodes) {
      if (!candidateSet.has(n.id)) continue;
      const deg = adj.get(n.id)?.size || 0;
      if (!settings.showOrphans && deg === 0 && !(mode === "local" && n.id === activeLocalCenterId)) {
        continue;
      }
      finalSet.add(n.id);
    }

    const vNodes = activeGraph.nodes.filter((n) => finalSet.has(n.id));
    const vEdges = candidateEdges.filter((e) => finalSet.has(e.source) && finalSet.has(e.target));

    return {
      visibleNodes: vNodes,
      visibleEdges: vEdges,
      visibleAdj: adj,
      visibleUniqueEdgeCount: seenUndir.size,
    };
  }, [
    activeGraph,
    fullNodeMap,
    fullAdj,
    mode,
    localDepth,
    activeLocalCenterId,
    settings.showPapers,
    settings.showConcepts,
    settings.showProjectsAndChapters,
    settings.showOrphans,
  ]);

  // Search matching (instant spotlight + dropdown, zero physics jitter)
  const searchMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return activeGraph.nodes
      .filter(
        (n) =>
          n.label.toLowerCase().includes(q) ||
          n.id.toLowerCase().includes(q) ||
          (n.slug && n.slug.toLowerCase().includes(q)) ||
          (n.firstAuthor && n.firstAuthor.toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        const aStarts = a.label.toLowerCase().startsWith(q) ? 0 : 1;
        const bStarts = b.label.toLowerCase().startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        const kDiff = kindSortRank(a.kind) - kindSortRank(b.kind);
        if (kDiff !== 0) return kDiff;
        return (b.degree || 0) - (a.degree || 0);
      });
  }, [activeGraph.nodes, search]);

  useEffect(() => {
    if (search.trim().length > 0) {
      searchMatchSetRef.current = new Set(searchMatches.map((m) => m.id));
    } else {
      searchMatchSetRef.current = null;
    }
    wakeRenderLoop();
  }, [search, searchMatches, wakeRenderLoop]);

  const computeFitCamera = useCallback((nodesToFit: SimNode[], includeInspectorInset = false): CameraState => {
    const container = containerRef.current;
    if (!container || nodesToFit.length === 0) {
      return { x: 0, y: 0, k: 0.75 };
    }
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w < 10 || h < 10) {
      return { x: 0, y: 0, k: 0.75 };
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodesToFit) {
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
      if (n.x - n.r < minX) minX = n.x - n.r;
      if (n.x + n.r > maxX) maxX = n.x + n.r;
      if (n.y - n.r < minY) minY = n.y - n.r;
      if (n.y + n.r > maxY) maxY = n.y + n.r;
    }
    if (!Number.isFinite(minX)) {
      return { x: 0, y: 0, k: 0.75 };
    }

    const topInset = 52;
    const bottomInset = w < 640 ? 56 : 44;
    const leftInset = 14;
    const rightInset = includeInspectorInset && inspectorOpenRef.current && w >= 768 ? 416 : 14;

    const usableW = Math.max(160, w - leftInset - rightInset);
    const usableH = Math.max(160, h - topInset - bottomInset);
    const bw = Math.max(100, maxX - minX + 24);
    const bh = Math.max(100, maxY - minY + 24);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    // Fill the viewport cleanly with minimal 4% breathing room
    const fitScale = Math.min(usableW / bw, usableH / bh) * 0.96;
    const k = Math.max(0.18, Math.min(1.85, fitScale));
    const offsetX = (leftInset - rightInset) / 2;
    const offsetY = (topInset - bottomInset) / 2;

    return {
      x: -cx * k + offsetX,
      y: -cy * k + offsetY,
      k,
    };
  }, []);

  const fitViewToNodes = useCallback(
    (nodesToFit: SimNode[], animate = false) => {
      const cam = computeFitCamera(nodesToFit, true);
      if (animate) {
        targetCamRef.current = cam;
      } else {
        targetCamRef.current = null;
        viewRef.current = cam;
      }
      wakeRenderLoop();
    },
    [computeFitCamera, wakeRenderLoop],
  );

  const glideToSimNode = useCallback(
    (sn: SimNode, minZoom = 1.15) => {
      if (!Number.isFinite(sn.x) || !Number.isFinite(sn.y)) return;
      const w = containerRef.current?.clientWidth || 1200;
      const k = Math.min(2.2, Math.max(viewRef.current.k, minZoom));
      const shiftX = inspectorOpenRef.current && w >= 768 ? -172 : 0;
      targetCamRef.current = { x: -sn.x * k + shiftX, y: -sn.y * k, k };
      wakeRenderLoop();
    },
    [wakeRenderLoop],
  );

  const filterSignature = `${settings.showPapers ? 1 : 0}${settings.showConcepts ? 1 : 0}${settings.showProjectsAndChapters ? 1 : 0}${settings.showOrphans ? 1 : 0}`;
  const localCenterKey = mode === "local" ? `${activeLocalCenterId || ""}:${localDepth}` : "";

  // Build / pre-warm d3-force Barnes-Hut simulation whenever visible topology or mode changes
  useEffect(() => {
    const prev = simRef.current;
    prev.simulation?.stop();

    const curSettings = settingsRef.current;
    const pendingFocusId = pendingFocusNodeIdRef.current;

    // Deduplicate undirected links for physics; keep directed edges for optional arrowheads
    const dirSet = new Set<string>();
    for (const e of visibleEdges) {
      dirSet.add(`${e.source}\0${e.target}`);
    }

    const visDegMap = new Map<string, number>();
    const seenUndir = new Set<string>();
    const physLinkPairs: Array<{ source: string; target: string; rel: string }> = [];

    for (const e of visibleEdges) {
      const uKey = e.source < e.target ? `${e.source}\0${e.target}` : `${e.target}\0${e.source}`;
      if (seenUndir.has(uKey)) continue;
      seenUndir.add(uKey);
      visDegMap.set(e.source, (visDegMap.get(e.source) || 0) + 1);
      visDegMap.set(e.target, (visDegMap.get(e.target) || 0) + 1);
      physLinkPairs.push({ source: e.source, target: e.target, rel: e.rel });
    }

    // Determine whether this is an incremental note save/create refresh vs a full layout rebuild
    const sameContext =
      prev.nodes.length > 0 &&
      prev.mode === mode &&
      prev.filterSignature === filterSignature &&
      prev.localCenterKey === localCenterKey;

    let overlapCount = 0;
    if (sameContext) {
      for (const n of visibleNodes) {
        if (prev.nodeMap.has(n.id)) overlapCount++;
      }
    }
    const isIncremental =
      sameContext &&
      visibleNodes.length > 0 &&
      overlapCount / Math.max(visibleNodes.length, prev.nodes.length) >= 0.85;

    // Deterministic ordering for clean golden-angle phyllotaxis initial seed
    const orderedNodes = [...visibleNodes].sort((a, b) => {
      if (mode === "local") {
        if (a.id === activeLocalCenterId) return -1;
        if (b.id === activeLocalCenterId) return 1;
      }
      const kDiff = kindSortRank(a.kind) - kindSortRank(b.kind);
      if (kDiff !== 0) return kDiff;
      const dDiff = (visDegMap.get(b.id) || 0) - (visDegMap.get(a.id) || 0);
      if (dDiff !== 0) return dDiff;
      return a.id.localeCompare(b.id);
    });

    const seedSpacing = mode === "local" ? 30 : 25;

    const simNodes: SimNode[] = orderedNodes.map((n, i) => {
      const visDegree = visDegMap.get(n.id) || 0;
      const baseR = baseNodeRadius(n, visDegree);
      const r = baseR * curSettings.nodeSize;
      const old = isIncremental ? prev.nodeMap.get(n.id) : undefined;

      let x = 0;
      let y = 0;
      let vx = 0;
      let vy = 0;

      if (old && Number.isFinite(old.x) && Number.isFinite(old.y)) {
        x = old.x;
        y = old.y;
        vx = Number.isFinite(old.vx) ? old.vx * 0.5 : 0;
        vy = Number.isFinite(old.vy) ? old.vy * 0.5 : 0;
      } else if (isIncremental) {
        const nbs = visibleAdj.get(n.id);
        let placedNearNb = false;
        if (nbs) {
          for (const nbId of nbs) {
            const nbOld = prev.nodeMap.get(nbId);
            if (nbOld && Number.isFinite(nbOld.x) && Number.isFinite(nbOld.y)) {
              const angle = i * GOLDEN_ANGLE;
              x = nbOld.x + 42 * Math.cos(angle);
              y = nbOld.y + 42 * Math.sin(angle);
              placedNearNb = true;
              break;
            }
          }
        }
        if (!placedNearNb) {
          const angle = i * GOLDEN_ANGLE;
          x = 34 * Math.cos(angle);
          y = 34 * Math.sin(angle);
        }
      } else if (i === 0) {
        x = 0;
        y = 0;
      } else {
        const radius = seedSpacing * Math.sqrt(i + 0.5);
        const theta = i * GOLDEN_ANGLE;
        x = radius * Math.cos(theta);
        y = radius * Math.sin(theta);
      }

      return {
        ...n,
        x,
        y,
        vx,
        vy,
        fx: null,
        fy: null,
        visDegree,
        baseR,
        r,
        color: nodeColor(n),
      };
    });

    const nodeMap = new Map<string, SimNode>();
    for (const n of simNodes) nodeMap.set(n.id, n);

    const simLinks: SimLink[] = physLinkPairs.map((e) => ({
      source: e.source,
      target: e.target,
      rel: e.rel,
    }));

    const renderEdges: RenderEdge[] = [];
    const seenDir = new Set<string>();
    for (const e of visibleEdges) {
      const dKey = `${e.source}\0${e.target}`;
      if (seenDir.has(dKey)) continue;
      seenDir.add(dKey);
      const s = nodeMap.get(e.source);
      const t = nodeMap.get(e.target);
      if (s && t) {
        renderEdges.push({
          s,
          t,
          rel: e.rel,
          hasReverse: dirSet.has(`${e.target}\0${e.source}`),
          strength: typeof e.strength === "number" ? e.strength : 0.3,
          reinforcements: typeof e.reinforcements === "number" ? e.reinforcements : 0,
        });
      }
    }

    const linkStrengthFn = (l: SimLink) => {
      const sNode = typeof l.source === "string" ? nodeMap.get(l.source) : l.source;
      const tNode = typeof l.target === "string" ? nodeMap.get(l.target) : l.target;
      const degA = sNode?.visDegree || 1;
      const degB = tNode?.visDegree || 1;
      return (
        settingsRef.current.linkForce /
        Math.sqrt(Math.max(1, Math.min(degA, degB) + 0.15 * Math.max(degA, degB)))
      );
    };

    const cEl = containerRef.current;
    const aspect =
      cEl && cEl.clientHeight > 10
        ? Math.max(0.75, Math.min(2.2, cEl.clientWidth / cEl.clientHeight))
        : 1.5;
    const xCenterStrength = curSettings.centerForce / Math.max(1, aspect * 0.95);
    const yCenterStrength = curSettings.centerForce * Math.min(1.8, Math.max(1, aspect * 0.78));

    const simulation = forceSimulation<SimNode, SimLink>(simNodes)
      .stop()
      .alphaMin(0.004)
      .velocityDecay(0.42)
      .force(
        "link",
        forceLink<SimNode, SimLink>(simLinks)
          .id((d) => d.id)
          .distance(curSettings.linkDistance)
          .strength(linkStrengthFn),
      )
      .force(
        "charge",
        forceManyBody<SimNode>()
          .strength(-curSettings.repelForce)
          .theta(0.85)
          .distanceMax(1100),
      )
      .force("x", forceX<SimNode>(0).strength(xCenterStrength))
      .force("y", forceY<SimNode>(0).strength(yCenterStrength))
      .force(
        "collide",
        forceCollide<SimNode>((d) => d.r + 7).iterations(2),
      );

    if (isIncremental) {
      simulation.alpha(0.35);
    } else {
      // Pre-warm synchronously BEFORE first frame so the constellation opens calm & balanced
      simulation.tick(180);
    }

    simRef.current = {
      simulation,
      nodes: simNodes,
      nodeMap,
      renderEdges,
      neighbors: visibleAdj,
      mode,
      filterSignature,
      localCenterKey,
    };

    const container = containerRef.current;
    const hasDimensions = Boolean(container && container.clientWidth > 10 && container.clientHeight > 10);

    if (pendingFocusId && nodeMap.has(pendingFocusId) && mode === "global") {
      pendingFocusNodeIdRef.current = null;
      if (!hasFittedInitialRef.current && hasDimensions) {
        viewRef.current = computeFitCamera(simNodes, false);
        hasFittedInitialRef.current = true;
      }
      const targetNode = nodeMap.get(pendingFocusId)!;
      glideToSimNode(targetNode, 1.15);
    } else if (!isIncremental) {
      if (pendingFocusId && mode === "local") {
        pendingFocusNodeIdRef.current = null;
      }
      if (hasDimensions) {
        const shouldAnimate = hasFittedInitialRef.current;
        hasFittedInitialRef.current = true;
        fitViewToNodes(simNodes, shouldAnimate);
      }
    }

    wakeRenderLoop();
  }, [
    visibleNodes,
    visibleEdges,
    visibleAdj,
    mode,
    filterSignature,
    localCenterKey,
    activeLocalCenterId,
    computeFitCamera,
    fitViewToNodes,
    glideToSimNode,
    wakeRenderLoop,
  ]);

  // Live force & nodeSize slider updates without rebuilding the simulation
  const didInitForcesRef = useRef(false);
  useEffect(() => {
    if (!didInitForcesRef.current) {
      didInitForcesRef.current = true;
      return;
    }
    const simState = simRef.current;
    const simulation = simState.simulation;
    if (!simulation) return;

    for (const n of simState.nodes) {
      n.r = n.baseR * settings.nodeSize;
    }

    const charge = simulation.force<ForceManyBody<SimNode>>("charge");
    if (charge) {
      charge.strength(-settings.repelForce).theta(0.85).distanceMax(900);
    }

    const link = simulation.force<ForceLink<SimNode, SimLink>>("link");
    if (link) {
      link
        .distance(settings.linkDistance)
        .strength((l) => {
          const sNode = typeof l.source === "string" ? simState.nodeMap.get(l.source) : l.source;
          const tNode = typeof l.target === "string" ? simState.nodeMap.get(l.target) : l.target;
          const degA = sNode?.visDegree || 1;
          const degB = tNode?.visDegree || 1;
          return (
            settings.linkForce /
            Math.sqrt(Math.max(1, Math.min(degA, degB) + 0.15 * Math.max(degA, degB)))
          );
        });
    }

    const fx = simulation.force<ForceX<SimNode>>("x");
    if (fx) fx.strength(settings.centerForce);

    const fy = simulation.force<ForceY<SimNode>>("y");
    if (fy) fy.strength(settings.centerForce);

    const collide = simulation.force<ForceCollide<SimNode>>("collide");
    if (collide) collide.radius((d) => d.r + 7).iterations(2);

    simulation.alpha(Math.max(simulation.alpha(), 0.42));
    wakeRenderLoop();
  }, [
    settings.centerForce,
    settings.repelForce,
    settings.linkForce,
    settings.linkDistance,
    settings.nodeSize,
    wakeRenderLoop,
  ]);

  // Repaint immediately when purely visual display settings or selection change
  useEffect(() => {
    wakeRenderLoop();
  }, [
    settings.showArrows,
    settings.textFadeThreshold,
    settings.linkThickness,
    selectedId,
    inspectorOpen,
    wakeRenderLoop,
  ]);

  // Load Markdown note when Note tab or selectedId changes
  const selectedNode = useMemo(
    () => (selectedId ? fullNodeMap.get(selectedId) || null : null),
    [fullNodeMap, selectedId],
  );

  useEffect(() => {
    const shouldAutoEdit = Boolean(
      selectedNode && autoEditNextNodeRef.current === selectedNode.id,
    );
    if (shouldAutoEdit) {
      autoEditNextNodeRef.current = null;
      setEditingNote(true);
    } else {
      setEditingNote(false);
    }
    if (!inspectorOpen || inspectorTab !== "note" || !selectedNode?.rel_path) return;
    let cancelled = false;
    setNoteLoading(true);
    fetchMarkdownNote(selectedNode.rel_path)
      .then((res) => {
        if (!cancelled) setNoteContent(res.content);
      })
      .catch(() => {
        if (!cancelled) setNoteContent("(Unable to load note)");
      })
      .finally(() => {
        if (!cancelled) setNoteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [inspectorOpen, inspectorTab, selectedNode?.id, selectedNode?.rel_path]);

  // Escape closes popovers / inspector cleanly when not editing text
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (showNewNote) {
        setShowNewNote(false);
        setNewNoteError(null);
      } else if (showSettings) {
        setShowSettings(false);
      } else if (inspectorOpen && !editingNote) {
        setInspectorOpen(false);
        if (mode === "global") setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showNewNote, showSettings, inspectorOpen, editingNote, mode]);

  // Main Canvas Render & Physics RAF Loop (sleeps at 0% CPU when settled!)
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w < 2 || h < 2) return;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      if (!hasFittedInitialRef.current && simRef.current.nodes.length > 0) {
        hasFittedInitialRef.current = true;
        viewRef.current = computeFitCamera(simRef.current.nodes, false);
      }
      wakeRenderLoop();
    };

    const drawFrame = () => {
      rafIdRef.current = 0;

      const simState = simRef.current;
      const simulation = simState.simulation;
      const nodes = simState.nodes;
      const renderEdges = simState.renderEdges;
      const nCount = nodes.length;
      const curSettings = settingsRef.current;
      const curSelectedId = selectedIdRef.current;
      const curInspectorOpen = inspectorOpenRef.current;
      const searchMatchSet = searchMatchSetRef.current;

      const it = interactionRef.current;
      const isDragging = it.dragNode !== null;

      // 1. Step d3-force only while warm or actively dragging
      const physicsActive = Boolean(
        simulation && (simulation.alpha() > 0.005 || simulation.alphaTarget() > 0 || isDragging),
      );
      if (simulation && physicsActive) {
        simulation.tick(1);
      }

      // 2. Smooth ease-out camera glide
      const targetCam = targetCamRef.current;
      let camAnimating = false;
      if (targetCam) {
        const ease = 0.15;
        const dx = targetCam.x - viewRef.current.x;
        const dy = targetCam.y - viewRef.current.y;
        const dk = targetCam.k - viewRef.current.k;
        if (Math.abs(dx) < 0.3 && Math.abs(dy) < 0.3 && Math.abs(dk) < 0.0015) {
          viewRef.current = { ...targetCam };
          targetCamRef.current = null;
        } else {
          viewRef.current.x += dx * ease;
          viewRef.current.y += dy * ease;
          viewRef.current.k += dk * ease;
          camAnimating = true;
        }
      }

      // 3. Smooth hover spotlight alpha transition
      const hAnim = hoverAnimRef.current;
      const rawHovered = it.hoveredId;
      let hoverAnimating = false;
      if (rawHovered) {
        hAnim.activeId = rawHovered;
        if (hAnim.progress < 0.999) {
          hAnim.progress += (1 - hAnim.progress) * 0.24;
          if (1 - hAnim.progress < 0.004) {
            hAnim.progress = 1;
          } else {
            hoverAnimating = true;
          }
        }
      } else if (hAnim.progress > 0.001) {
        hAnim.progress += (0 - hAnim.progress) * 0.18;
        if (hAnim.progress < 0.004) {
          hAnim.progress = 0;
          hAnim.activeId = null;
        } else {
          hoverAnimating = true;
        }
      }

      // 4. Render Canvas
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.width / dpr;
        const h = canvas.height / dpr;
        const { x: vx, y: vy, k: vk } = viewRef.current;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        ctx.save();
        ctx.translate(w / 2 + vx, h / 2 + vy);
        ctx.scale(vk, vk);

        const hoverT = hAnim.progress;
        const hoverId = hoverT > 0.004 ? hAnim.activeId : null;
        const hoverNeighbors = hoverId ? simState.neighbors.get(hoverId) || null : null;
        const hasSearch = Boolean(searchMatchSet && searchMatchSet.size > 0);
        const showArrows = curSettings.showArrows;
        const baseLinkW = curSettings.linkThickness;

        // --- EDGES (Batched into 2 stroke calls for silky 60+ FPS) ---
        ctx.lineCap = "round";

        const isEdgeHoverLit = (sId: string, tId: string) =>
          Boolean(hoverId && (sId === hoverId || tId === hoverId));

        const isEdgeAccent = (sId: string, tId: string) => {
          if (hoverId) return isEdgeHoverLit(sId, tId);
          if (hasSearch && searchMatchSet) {
            return searchMatchSet.has(sId) && searchMatchSet.has(tId);
          }
          if (curSelectedId) return sId === curSelectedId || tId === curSelectedId;
          return false;
        };

        // Pass A: Synaptic-weighted base edges (3 tiers: nascent <0.42, growing 0.42-0.69, strong >=0.70)
        const dimFactor = hoverId ? 1 - 0.88 * hoverT : hasSearch ? 0.32 : 1;
        const spotlightOn = synapseSpotlightRef.current;

        // Tier 1: Nascent / baseline synapses
        ctx.beginPath();
        for (let i = 0; i < renderEdges.length; i++) {
          const e = renderEdges[i];
          if (e.hasReverse && e.s.id > e.t.id) continue;
          if (isEdgeAccent(e.s.id, e.t.id)) continue;
          if (e.strength >= 0.42) continue;
          ctx.moveTo(e.s.x, e.s.y);
          ctx.lineTo(e.t.x, e.t.y);
        }
        ctx.strokeStyle = `rgba(15, 23, 42, ${((spotlightOn ? 0.035 : 0.11) * dimFactor).toFixed(4)})`;
        ctx.lineWidth = (baseLinkW * (spotlightOn ? 0.6 : 0.9)) / vk;
        ctx.stroke();

        // Tier 2: Growing / reinforced synapses (0.42..0.69)
        ctx.beginPath();
        for (let i = 0; i < renderEdges.length; i++) {
          const e = renderEdges[i];
          if (e.hasReverse && e.s.id > e.t.id) continue;
          if (isEdgeAccent(e.s.id, e.t.id)) continue;
          if (e.strength < 0.42 || e.strength >= 0.7) continue;
          ctx.moveTo(e.s.x, e.s.y);
          ctx.lineTo(e.t.x, e.t.y);
        }
        ctx.strokeStyle = `rgba(13, 148, 136, ${((spotlightOn ? 0.74 : 0.46) * dimFactor).toFixed(4)})`;
        ctx.lineWidth = Math.max(spotlightOn ? 1.8 : 1.5, baseLinkW * (spotlightOn ? 2.2 : 1.9)) / vk;
        ctx.stroke();

        // Tier 3: Strong myelinated synapses (>=0.70)
        ctx.beginPath();
        for (let i = 0; i < renderEdges.length; i++) {
          const e = renderEdges[i];
          if (e.hasReverse && e.s.id > e.t.id) continue;
          if (isEdgeAccent(e.s.id, e.t.id)) continue;
          if (e.strength < 0.7) continue;
          ctx.moveTo(e.s.x, e.s.y);
          ctx.lineTo(e.t.x, e.t.y);
        }
        ctx.strokeStyle = `rgba(13, 148, 136, ${((spotlightOn ? 0.95 : 0.82) * dimFactor).toFixed(4)})`;
        ctx.lineWidth = Math.max(spotlightOn ? 2.8 : 2.4, baseLinkW * (spotlightOn ? 3.5 : 3.0)) / vk;
        ctx.stroke();

        // Pass B: Highlighted / 1-hop edges (scaled by synaptic strength)
        if (hoverId || hasSearch || curSelectedId) {
          for (let i = 0; i < renderEdges.length; i++) {
            const e = renderEdges[i];
            if (e.hasReverse && e.s.id > e.t.id) continue;
            if (!isEdgeAccent(e.s.id, e.t.id)) continue;
            const sNorm = Math.max(0.18, Math.min(1, e.strength));
            const widthMul = 1.0 + sNorm * 2.4;
            ctx.beginPath();
            ctx.moveTo(e.s.x, e.s.y);
            ctx.lineTo(e.t.x, e.t.y);
            if (e.strength >= 0.42) {
              const a = hoverId ? 0.35 + 0.55 * hoverT : 0.72;
              ctx.strokeStyle = `rgba(13, 148, 136, ${a.toFixed(4)})`;
            } else if (hoverId) {
              const hiAlpha = 0.14 + 0.44 * hoverT;
              ctx.strokeStyle = `rgba(30, 58, 95, ${hiAlpha.toFixed(4)})`;
            } else if (hasSearch) {
              ctx.strokeStyle = "rgba(13, 148, 136, 0.45)";
            } else {
              ctx.strokeStyle = "rgba(30, 58, 95, 0.34)";
            }
            ctx.lineWidth = Math.max(1.2, baseLinkW * widthMul) / vk;
            ctx.stroke();
          }
        }

        // Pass C: Optional crisp tiny arrowheads
        if (showArrows) {
          const arrowLen = Math.max(4.5, 5.5 + baseLinkW * 1.1) / Math.pow(vk, 0.85);
          const arrowHalfW = arrowLen * 0.44;
          const padTip = 2.2 / vk;

          const drawArrowBatch = (onlyHighlighted: boolean) => {
            ctx.beginPath();
            for (let i = 0; i < renderEdges.length; i++) {
              const e = renderEdges[i];
              const lit = isEdgeAccent(e.s.id, e.t.id);
              if (lit !== onlyHighlighted) continue;
              const dx = e.t.x - e.s.x;
              const dy = e.t.y - e.s.y;
              const dist = Math.hypot(dx, dy);
              if (dist < e.s.r + e.t.r + arrowLen + padTip) continue;
              const ux = dx / dist;
              const uy = dy / dist;
              const tipX = e.t.x - ux * (e.t.r + padTip);
              const tipY = e.t.y - uy * (e.t.r + padTip);
              const baseX = tipX - ux * arrowLen;
              const baseY = tipY - uy * arrowLen;
              const px = -uy * arrowHalfW;
              const py = ux * arrowHalfW;
              ctx.moveTo(tipX, tipY);
              ctx.lineTo(baseX + px, baseY + py);
              ctx.lineTo(baseX - px, baseY - py);
              ctx.closePath();
            }
            ctx.fill();
          };

          const baseArrowAlpha = hoverId
            ? 0.24 * (1 - 0.88 * hoverT)
            : hasSearch
              ? 0.06
              : 0.24;
          ctx.fillStyle = `rgba(15, 23, 42, ${baseArrowAlpha.toFixed(4)})`;
          drawArrowBatch(false);

          if (hoverId || hasSearch || curSelectedId) {
            ctx.fillStyle = hoverId
              ? `rgba(30, 58, 95, ${(0.24 + 0.52 * hoverT).toFixed(4)})`
              : hasSearch
                ? "rgba(13, 148, 136, 0.60)"
                : "rgba(30, 58, 95, 0.48)";
            drawArrowBatch(true);
          }
        }

        // --- NODES (Dimmed pass -> Lit pass -> Active focus pass) ---
        interface LabelCandidate {
          node: SimNode;
          sx: number;
          sy: number;
          alpha: number;
          priority: number;
          isHovered: boolean;
          isSelected: boolean;
          isHoverNeighbor: boolean;
          distToHoverSq: number;
        }
        const labelCandidates: LabelCandidate[] = [];
        const hoveredSimNode = hoverId ? simState.nodeMap.get(hoverId) || null : null;

        const drawNodeCircle = (n: SimNode, alpha: number) => {
          const isHovered = n.id === hoverId;
          const isSelected = n.id === curSelectedId;
          const isSearchMatch = Boolean(hasSearch && searchMatchSet?.has(n.id));

          ctx.globalAlpha = alpha;

          // Subtle soft halo behind hovered or selected node
          if (isHovered && hoverT > 0.02) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r + (5.5 / vk) * hoverT, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(30, 58, 95, ${(0.13 * hoverT).toFixed(4)})`;
            ctx.fill();
          } else if (isSelected) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r + 4.5 / vk, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(30, 58, 95, 0.10)";
            ctx.fill();
          }

          // Main dot
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
          ctx.fillStyle = n.color;
          ctx.fill();

          // Crisp hairline rim so nodes read cleanly against edges & neighbors
          ctx.lineWidth = 1.0 / vk;
          ctx.strokeStyle = "#FAFAF8";
          ctx.stroke();

          // Subtle warm amber retrieval halo for nodes with FSRS cards due
          if ((n.due_cards_count ?? 0) > 0 && !isHovered && !isSelected) {
            ctx.save();
            ctx.beginPath();
            ctx.setLineDash([2.5 / vk, 2.2 / vk]);
            ctx.arc(n.x, n.y, n.r + 2.4 / vk, 0, Math.PI * 2);
            ctx.lineWidth = 1.4 / vk;
            ctx.strokeStyle = "rgba(217, 119, 6, 0.85)";
            ctx.stroke();
            ctx.restore();
          }

          // Crisp outer focus ring
          const isMultiSelected = multiSelectedSetRef.current.has(n.id);
          if (isMultiSelected) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r + 2.2 / vk, 0, Math.PI * 2);
            ctx.lineWidth = 2.0 / vk;
            ctx.strokeStyle = "#0D9488";
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r + 4.4 / vk, 0, Math.PI * 2);
            ctx.lineWidth = 1.0 / vk;
            ctx.strokeStyle = "rgba(13, 148, 136, 0.45)";
            ctx.stroke();
          } else if (isHovered && hoverT > 0.02) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r + 1.4 / vk, 0, Math.PI * 2);
            ctx.lineWidth = 1.8 / vk;
            ctx.strokeStyle = `rgba(30, 58, 95, ${(0.88 * hoverT).toFixed(4)})`;
            ctx.stroke();
          } else if (isSelected) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r + 1.4 / vk, 0, Math.PI * 2);
            ctx.lineWidth = 1.7 / vk;
            ctx.strokeStyle = "#1E3A5F";
            ctx.stroke();
          } else if (isSearchMatch) {
            ctx.beginPath();
            ctx.arc(n.x, n.y, n.r + 1.6 / vk, 0, Math.PI * 2);
            ctx.lineWidth = 1.5 / vk;
            ctx.strokeStyle = "#0D9488";
            ctx.stroke();
          }
        };

        const litNodes: SimNode[] = [];
        const focusNodes: SimNode[] = [];
        const threshold = curSettings.textFadeThreshold;

        for (let i = 0; i < nCount; i++) {
          const n = nodes[i];
          const isHovered = n.id === hoverId;
          const isSelected = n.id === curSelectedId;
          const isMultiSelected = multiSelectedSetRef.current.has(n.id);
          const isHoverNeighbor = Boolean(hoverId && hoverNeighbors?.has(n.id));
          const isSearchMatch = Boolean(hasSearch && searchMatchSet?.has(n.id));

          let nodeAlpha = 1;
          let isDimmed = false;

          if (hoverId) {
            if (!isHovered && !isHoverNeighbor && !isMultiSelected) {
              nodeAlpha = 1 - 0.9 * hoverT;
              isDimmed = true;
            }
          } else if (hasSearch) {
            if (!isSearchMatch && !isSelected && !isMultiSelected) {
              nodeAlpha = 0.14;
              isDimmed = true;
            }
          }

          if (isHovered || isSelected || isMultiSelected) {
            focusNodes.push(n);
          } else if (isDimmed) {
            drawNodeCircle(n, nodeAlpha);
          } else {
            litNodes.push(n);
          }

          // Compute progressive zoom-faded label opacity
          let labelAlpha = 0;
          if (isHovered) {
            labelAlpha = 1;
          } else if (isSelected) {
            labelAlpha = hoverId && !isHoverNeighbor ? 1 - 0.85 * hoverT : 1;
          } else if (isHoverNeighbor) {
            const zoomBase =
              n.kind === "thesis_hub"
                ? 0.95
                : n.kind === "chapter" || n.kind === "project"
                  ? smoothstep(threshold * 0.45, threshold * 0.85, vk)
                  : n.kind === "paper"
                    ? smoothstep(threshold * 0.9, threshold * 1.45, vk)
                    : smoothstep(threshold * 1.2, threshold * 1.85, vk);
            labelAlpha = Math.max(zoomBase, hoverT * 0.96);
          } else if (isSearchMatch) {
            labelAlpha = 0.95;
          } else if (n.kind === "thesis_hub") {
            labelAlpha = Math.max(0.85, smoothstep(threshold * 0.15, threshold * 0.45, vk));
          } else if (n.kind === "chapter" || n.kind === "project") {
            labelAlpha = smoothstep(threshold * 0.45, threshold * 0.85, vk);
          } else if (n.kind === "paper") {
            labelAlpha = smoothstep(threshold * 0.9, threshold * 1.45, vk);
          } else {
            labelAlpha = smoothstep(threshold * 1.2, threshold * 1.85, vk);
          }

          if (isDimmed) {
            labelAlpha *= hoverId ? 1 - 0.92 * hoverT : 0.12;
          }

          if (labelAlpha >= 0.05) {
            const sx = w / 2 + vx + n.x * vk;
            const sy = h / 2 + vy + n.y * vk;
            if (sx >= -120 && sx <= w + 120 && sy >= -40 && sy <= h + 40) {
              let priority = 500;
              if (isHovered) priority = 7000;
              else if (isSelected) priority = 6000;
              else if (n.kind === "thesis_hub") priority = 5000;
              else if (n.kind === "chapter") priority = 4200;
              else if (n.kind === "project") priority = 4000;
              else if (isHoverNeighbor) priority = 3000;
              else if (isSearchMatch) priority = 2500;
              else if (n.kind === "paper") priority = 1200;

              let distToHoverSq = 0;
              if (hoveredSimNode && isHoverNeighbor) {
                const dx = n.x - hoveredSimNode.x;
                const dy = n.y - hoveredSimNode.y;
                distToHoverSq = dx * dx + dy * dy;
              }

              labelCandidates.push({
                node: n,
                sx,
                sy,
                alpha: labelAlpha,
                priority,
                isHovered,
                isSelected,
                isHoverNeighbor,
                distToHoverSq,
              });
            }
          }
        }

        for (let i = 0; i < litNodes.length; i++) {
          drawNodeCircle(litNodes[i], 1);
        }
        for (let i = 0; i < focusNodes.length; i++) {
          drawNodeCircle(focusNodes[i], 1);
        }

        ctx.globalAlpha = 1;
        ctx.restore();

        // --- SCREEN-SPACE COLLISION-FREE LABELS ---
        // Reserve floating UI pill bounds so labels never hide behind chrome
        const placedRects: Array<{ x1: number; y1: number; x2: number; y2: number }> = [
          // Top-left pill bar
          { x1: 4, y1: 4, x2: Math.min(w - 80, 440), y2: 52 },
          // Top-right action buttons
          {
            x1: Math.max(0, w - (curInspectorOpen && w >= 768 ? 446 : 98)),
            y1: 4,
            x2: w,
            y2: 52,
          },
          // Bottom-left stats & legend pill
          { x1: 4, y1: h - (w < 640 ? 64 : 44), x2: Math.min(w - 8, 560), y2: h },
        ];
        if (curInspectorOpen && w >= 768) {
          placedRects.push({ x1: w - 356, y1: 0, x2: w, y2: h });
        }

        const overlapsPlaced = (box: { x1: number; y1: number; x2: number; y2: number }) =>
          placedRects.some(
            (p) => !(box.x2 < p.x1 || box.x1 > p.x2 || box.y2 < p.y1 || box.y1 > p.y2),
          );

        labelCandidates.sort((a, b) => {
          if (b.priority !== a.priority) return b.priority - a.priority;
          // For 1-hop hover neighbors, prefer closest & highest-connected nodes
          if (a.isHoverNeighbor && b.isHoverNeighbor && a.distToHoverSq !== b.distToHoverSq) {
            return a.distToHoverSq - b.distToHoverSq;
          }
          const dDiff = b.node.visDegree - a.node.visDegree;
          if (dDiff !== 0) return dDiff;
          return a.node.id.localeCompare(b.node.id);
        });

        const maxHoverNeighborLabels = vk >= 1.35 ? 24 : 12;
        let placedHoverNeighbors = 0;

        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        ctx.lineJoin = "round";

        for (let i = 0; i < labelCandidates.length; i++) {
          const item = labelCandidates[i];
          const n = item.node;

          const isPlainHoverNb =
            item.isHoverNeighbor &&
            !item.isHovered &&
            !item.isSelected &&
            n.kind !== "thesis_hub" &&
            n.kind !== "chapter" &&
            n.kind !== "project";
          if (isPlainHoverNb && placedHoverNeighbors >= maxHoverNeighborLabels) {
            continue;
          }

          const isHub =
            n.kind === "thesis_hub" || n.kind === "chapter" || n.kind === "project";
          const fontSize =
            item.isHovered || item.isSelected ? 11.5 : isHub ? 11 : 10;
          const weight =
            item.isHovered || item.isSelected || isHub ? "600" : "500";
          const maxLen = item.isHovered || item.isSelected ? 34 : 24;
          const label =
            n.label.length > maxLen ? `${n.label.slice(0, maxLen - 1)}…` : n.label;

          ctx.font = `${weight} ${fontSize}px -apple-system, BlinkMacSystemFont, "Inter", sans-serif`;
          const tw = ctx.measureText(label).width;
          const lx = item.sx;
          const ly = item.sy + n.r * vk + fontSize + 4;
          const padX = 5;
          const padY = 3;
          const box = {
            x1: lx - tw / 2 - padX,
            y1: ly - fontSize - padY,
            x2: lx + tw / 2 + padX,
            y2: ly + padY,
          };

          // Always draw the hovered node label even near edges; collide-check everything else
          if (!item.isHovered) {
            if (box.x1 < 6 || box.x2 > w - 6 || box.y1 < 6 || box.y2 > h - 6) continue;
            if (overlapsPlaced(box)) continue;
          }
          placedRects.push(box);
          if (isPlainHoverNb) placedHoverNeighbors++;

          ctx.globalAlpha = item.alpha;
          ctx.lineWidth = 3.2;
          ctx.strokeStyle = "rgba(250, 250, 248, 0.94)";
          ctx.strokeText(label, lx, ly);
          ctx.fillStyle =
            item.isHovered || item.isSelected || isHub ? "#0F172A" : "#334155";
          ctx.fillText(label, lx, ly);
        }

        ctx.globalAlpha = 1;
      }

      // 5. Continue RAF only while physics, camera glide, or hover spotlight is animating
      const shouldContinue =
        physicsActive ||
        camAnimating ||
        hoverAnimating ||
        Boolean(targetCamRef.current);

      if (shouldContinue) {
        rafIdRef.current = requestAnimationFrame(drawFrame);
      }
    };

    drawFrameRef.current = drawFrame;
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    // Non-passive native wheel listener for buttery cursor-centered trackpad & mouse zoom
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      targetCamRef.current = null;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left - rect.width / 2;
      const sy = e.clientY - rect.top - rect.height / 2;

      const sensitivity = e.ctrlKey ? 0.01 : 0.0022;
      const factor = Math.max(0.76, Math.min(1.32, Math.exp(-e.deltaY * sensitivity)));
      const oldK = viewRef.current.k;
      const newK = Math.max(0.15, Math.min(4.5, oldK * factor));
      if (newK === oldK) return;

      viewRef.current.x = sx - ((sx - viewRef.current.x) / oldK) * newK;
      viewRef.current.y = sy - ((sy - viewRef.current.y) / oldK) * newK;
      viewRef.current.k = newK;
      wakeRenderLoop();
    };

    canvas.addEventListener("wheel", onWheel, { passive: false });
    wakeRenderLoop();

    return () => {
      canvas.removeEventListener("wheel", onWheel);
      ro.disconnect();
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      drawFrameRef.current = null;
    };
  }, [computeFitCamera, wakeRenderLoop]);

  const screenToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { wx: 0, wy: 0 };
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { x: vx, y: vy, k: vk } = viewRef.current;
    return {
      wx: (sx - rect.width / 2 - vx) / vk,
      wy: (sy - rect.height / 2 - vy) / vk,
    };
  };

  const hitTest = (wx: number, wy: number): SimNode | null => {
    const nodes = simRef.current.nodes;
    const pad = Math.max(4, 9 / viewRef.current.k);
    let best: SimNode | null = null;
    let bestDistSq = Infinity;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const dx = wx - n.x;
      const dy = wy - n.y;
      const hitR = n.r + pad;
      const distSq = dx * dx + dy * dy;
      if (distSq <= hitR * hitR && distSq < bestDistSq) {
        best = n;
        bestDistSq = distSq;
      }
    }
    return best;
  };

  const showBriefToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 2200);
  };

  const handleSaveNote = async () => {
    if (!selectedNode?.rel_path) return;
    setSavingNote(true);
    try {
      await saveMarkdownNote(selectedNode.rel_path, noteContent);
      setEditingNote(false);
      showBriefToast("Saved");
      const savedId = selectedNode.id;
      fetchGraph()
        .then((nextGraph) => {
          if (nextGraph.nodes.some((n) => n.id === savedId)) {
            pendingFocusNodeIdRef.current = savedId;
            setActiveGraph(nextGraph);
            onGraphRefresh?.(nextGraph);
          }
        })
        .catch(() => {});
    } finally {
      setSavingNote(false);
    }
  };

  const handleCreateNote = async (e: FormEvent) => {
    e.preventDefault();
    const title = newNoteTitle.trim();
    if (!title || creatingNote) return;

    setCreatingNote(true);
    setNewNoteError(null);
    try {
      const created = await createMarkdownNote({
        folder: newNoteFolder,
        title,
      });

      let nextGraph = await fetchGraph();
      if (!nextGraph.nodes.some((n) => n.id === created.node_id)) {
        const isProject = newNoteFolder === "Projects";
        const fallbackNode: GraphNode = {
          id: created.node_id,
          label: created.title,
          kind: isProject ? "project" : "concept",
          tier: isProject ? 1 : 3,
          rel_path: created.rel_path,
          degree: 0,
          bridge_score: 0,
        };
        nextGraph = {
          ...nextGraph,
          nodes: [...nextGraph.nodes, fallbackNode],
          stats: {
            ...nextGraph.stats,
            total_nodes: nextGraph.stats.total_nodes + 1,
            projects_and_chapters: nextGraph.stats.projects_and_chapters + (isProject ? 1 : 0),
          },
        };
      }

      setShowNewNote(false);
      setNewNoteTitle("");
      setNewNoteError(null);

      // Ensure the newly created note is visible in the active graph
      setSettings((prev) => ({
        ...prev,
        showConcepts: newNoteFolder === "Concepts" ? true : prev.showConcepts,
        showProjectsAndChapters:
          newNoteFolder === "Projects" ? true : prev.showProjectsAndChapters,
        showOrphans: true,
      }));
      if (mode === "local") setMode("global");
      if (search) setSearch("");

      pendingFocusNodeIdRef.current = created.node_id;
      autoEditNextNodeRef.current = created.node_id;

      setActiveGraph(nextGraph);
      onGraphRefresh?.(nextGraph);
      setNoteContent(created.content);
      setInspectorTab("note");
      setEditingNote(true);
      setSelectedId(created.node_id);
      setLocalAnchorId(created.node_id);
      setInspectorOpen(true);
      showBriefToast("Created");
    } catch (err) {
      setNewNoteError(err instanceof Error ? err.message : "Failed to create note");
    } finally {
      setCreatingNote(false);
    }
  };

  const selectedNeighbors = useMemo(() => {
    if (!selectedId) return [];
    const nbs = fullAdj.get(selectedId);
    if (!nbs || nbs.size === 0) return [];
    return activeGraph.nodes
      .filter((n) => nbs.has(n.id))
      .sort((a, b) => {
        const kDiff = kindSortRank(a.kind) - kindSortRank(b.kind);
        if (kDiff !== 0) return kDiff;
        const dDiff = (b.degree || 0) - (a.degree || 0);
        if (dDiff !== 0) return dDiff;
        return a.label.localeCompare(b.label);
      });
  }, [selectedId, fullAdj, activeGraph.nodes]);

  const resolveWikilinkNode = (rawTarget: string): GraphNode | null => {
    const target = rawTarget.split("|")[0].trim();
    if (!target) return null;
    const lower = target.toLowerCase();
    const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
    const normTarget = norm(target);

    for (const n of activeGraph.nodes) {
      if (n.id === target || n.id.toLowerCase() === lower) return n;
      if (n.slug && n.slug.toLowerCase() === lower) return n;
      if (n.label.toLowerCase() === lower) return n;
      if (n.rel_path) {
        const base = n.rel_path.split("/").pop()?.replace(/\.md$/i, "") || "";
        if (base.toLowerCase() === lower) return n;
      }
    }
    for (const n of activeGraph.nodes) {
      if (norm(n.label) === normTarget || (n.slug && norm(n.slug) === normTarget)) {
        return n;
      }
    }
    return null;
  };

  const jumpToNode = (node: GraphNode, clearSearchFilter = false) => {
    const needsFilterChange =
      (node.kind === "paper" && !settings.showPapers) ||
      (node.kind === "concept" && !settings.showConcepts) ||
      ((node.kind === "thesis_hub" || node.kind === "chapter" || node.kind === "project") &&
        !settings.showProjectsAndChapters) ||
      ((node.degree || 0) === 0 && !settings.showOrphans);

    if (needsFilterChange) {
      setSettings((prev) => ({
        ...prev,
        showPapers: node.kind === "paper" ? true : prev.showPapers,
        showConcepts: node.kind === "concept" ? true : prev.showConcepts,
        showProjectsAndChapters:
          node.kind === "thesis_hub" || node.kind === "chapter" || node.kind === "project"
            ? true
            : prev.showProjectsAndChapters,
        showOrphans: (node.degree || 0) === 0 ? true : prev.showOrphans,
      }));
    }

    if (clearSearchFilter) {
      setSearch("");
      setSearchFocused(false);
    }

    inspectorOpenRef.current = true;
    setSelectedId(node.id);
    setLocalAnchorId(node.id);
    setInspectorTab(node.rel_path ? "note" : "links");
    setInspectorOpen(true);

    const willRebuild = needsFilterChange || mode === "local";
    const sn = simRef.current.nodeMap.get(node.id);
    if (willRebuild || !sn) {
      pendingFocusNodeIdRef.current = node.id;
    } else {
      pendingFocusNodeIdRef.current = null;
      glideToSimNode(sn, 1.15);
    }
  };

  const updateSetting = <K extends keyof GraphSettings>(key: K, value: GraphSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const handleResetDefaults = () => {
    setSettings(DEFAULT_SETTINGS);
    const sim = simRef.current.simulation;
    if (sim) {
      sim.alpha(0.65);
      wakeRenderLoop();
    }
  };

  const isFilteredView =
    mode === "local" ||
    visibleNodes.length !== activeGraph.nodes.length;

  const localCenterNode = activeLocalCenterId ? fullNodeMap.get(activeLocalCenterId) : null;

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-[#FAFAF8] select-none">
      {/* Full-Bleed Interactive Canvas */}
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          targetCamRef.current = null;
          const { wx, wy } = screenToWorld(e.clientX, e.clientY);
          const hit = hitTest(wx, wy);
          const it = interactionRef.current;
          it.downX = e.clientX;
          it.downY = e.clientY;
          it.lastX = e.clientX;
          it.lastY = e.clientY;
          it.dragDist = 0;
          it.dragReheated = false;

          if (hit) {
            it.dragNode = hit;
            it.panning = false;
            hit.fx = hit.x;
            hit.fy = hit.y;
            if (canvasRef.current) {
              canvasRef.current.style.cursor = "grabbing";
            }
          } else {
            it.dragNode = null;
            it.panning = true;
            if (canvasRef.current) {
              canvasRef.current.style.cursor = "grabbing";
            }
          }

          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Pointer capture may fail in synthetic events
          }
          wakeRenderLoop();
        }}
        onPointerMove={(e) => {
          const it = interactionRef.current;

          if (it.dragNode) {
            it.dragDist = Math.hypot(e.clientX - it.downX, e.clientY - it.downY);
            targetCamRef.current = null;
            const { wx, wy } = screenToWorld(e.clientX, e.clientY);
            it.dragNode.fx = wx;
            it.dragNode.fy = wy;
            it.hoveredId = it.dragNode.id;

            const sim = simRef.current.simulation;
            if (sim && !it.dragReheated && it.dragDist >= 2) {
              it.dragReheated = true;
              sim.alphaTarget(0.28);
              sim.alpha(Math.max(sim.alpha(), 0.3));
            }
            wakeRenderLoop();
            return;
          }

          if (it.panning) {
            it.dragDist = Math.hypot(e.clientX - it.downX, e.clientY - it.downY);
            targetCamRef.current = null;
            viewRef.current.x += e.clientX - it.lastX;
            viewRef.current.y += e.clientY - it.lastY;
            it.lastX = e.clientX;
            it.lastY = e.clientY;
            wakeRenderLoop();
            return;
          }

          if (e.pointerType === "touch") return;

          const { wx, wy } = screenToWorld(e.clientX, e.clientY);
          const hit = hitTest(wx, wy);
          const nextHover = hit ? hit.id : null;
          if (it.hoveredId !== nextHover) {
            it.hoveredId = nextHover;
            wakeRenderLoop();
          }
          if (canvasRef.current) {
            canvasRef.current.style.cursor = hit ? "pointer" : "grab";
          }
        }}
        onPointerUp={(e) => {
          const it = interactionRef.current;
          try {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          } catch {
            // Ignore
          }

          if (it.dragNode) {
            const clickedNode = it.dragNode;
            const isCleanClick = it.dragDist < 5;
            clickedNode.fx = null;
            clickedNode.fy = null;
            simRef.current.simulation?.alphaTarget(0);
            it.dragNode = null;
            it.dragReheated = false;

            if (isCleanClick) {
              if (e.shiftKey || e.metaKey) {
                setMultiSelectedIds((prev) =>
                  prev.includes(clickedNode.id)
                    ? prev.filter((id) => id !== clickedNode.id)
                    : [...prev, clickedNode.id].slice(-8),
                );
                setSynthesisBanner(null);
              } else {
                setSelectedId(clickedNode.id);
                setLocalAnchorId(clickedNode.id);
                setInspectorTab(clickedNode.rel_path ? "note" : "links");
                setInspectorOpen(true);
                setSearchFocused(false);
              }
            }
            if (canvasRef.current) {
              canvasRef.current.style.cursor = "pointer";
            }
            wakeRenderLoop();
            return;
          }

          if (it.panning) {
            const isCleanClick = it.dragDist < 5;
            it.panning = false;
            if (isCleanClick) {
              setSearchFocused(false);
            }
            if (canvasRef.current) {
              canvasRef.current.style.cursor = "grab";
            }
          }
        }}
        onPointerCancel={() => {
          const it = interactionRef.current;
          if (it.dragNode) {
            it.dragNode.fx = null;
            it.dragNode.fy = null;
            simRef.current.simulation?.alphaTarget(0);
            it.dragNode = null;
            it.dragReheated = false;
          }
          it.panning = false;
          it.hoveredId = null;
          wakeRenderLoop();
        }}
        onPointerLeave={() => {
          const it = interactionRef.current;
          if (!it.dragNode && !it.panning && it.hoveredId !== null) {
            it.hoveredId = null;
            wakeRenderLoop();
          }
        }}
        onDoubleClick={(e) => {
          const { wx, wy } = screenToWorld(e.clientX, e.clientY);
          const hit = hitTest(wx, wy);
          if (hit?.kind === "paper" && hit.slug) {
            router.push(`/paper/${encodeURIComponent(hit.slug)}`);
          }
        }}
      />

      {/* Top-Left Floating Frosted Controls */}
      <div className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[calc(100%-6.25rem)] flex-wrap items-center gap-1.5">
        {/* Global | Local Mode Pill (+ Depth 1 | 2 when Local) */}
        <div className="pointer-events-auto flex items-center rounded-full border border-[#E2E8F0] bg-white/90 p-0.5 shadow-sm backdrop-blur-md">
          <button
            type="button"
            onClick={() => setMode("global")}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              mode === "global"
                ? "bg-[#1E3A5F] text-white shadow-sm"
                : "text-[#64748B] hover:text-[#0F172A]"
            }`}
          >
            Global
          </button>
          <button
            type="button"
            onClick={() => {
              if (!selectedId && activeLocalCenterId) {
                setSelectedId(activeLocalCenterId);
              }
              setMode("local");
            }}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
              mode === "local"
                ? "bg-[#1E3A5F] text-white shadow-sm"
                : "text-[#64748B] hover:text-[#0F172A]"
            }`}
          >
            Local
          </button>

          {mode === "local" && (
            <>
              <span className="mx-1 h-3.5 w-px bg-[#E2E8F0]" aria-hidden="true" />
              <div className="flex items-center pr-0.5" title="Local neighborhood depth">
                {([1, 2] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setLocalDepth(d)}
                    className={`rounded-full px-2 py-0.5 font-mono-code text-[10px] font-medium transition ${
                      localDepth === d
                        ? "bg-[#F1F5F9] text-[#0F172A]"
                        : "text-[#94A3B8] hover:text-[#475569]"
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Compact Search Input + Instant Jump Dropdown */}
        <div ref={searchBoxRef} className="pointer-events-auto relative w-36 sm:w-48">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#94A3B8]" />
          <input
            type="text"
            value={search}
            onFocus={() => setSearchFocused(true)}
            onChange={(e) => {
              setSearch(e.target.value);
              setSearchFocused(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setSearchFocused(false);
                (e.currentTarget as HTMLInputElement).blur();
              } else if (e.key === "Enter" && searchMatches.length > 0) {
                e.preventDefault();
                jumpToNode(searchMatches[0], true);
              }
            }}
            placeholder="Filter nodes..."
            className="w-full rounded-full border border-[#E2E8F0] bg-white/90 py-1.5 pl-8 pr-7 text-[11px] text-[#0F172A] shadow-sm backdrop-blur-md outline-none transition placeholder:text-[#94A3B8] focus:border-[#1E3A5F] focus:bg-white"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setSearchFocused(false);
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1.5 rounded-full p-0.5 text-[#94A3B8] transition hover:text-[#475569]"
            >
              <X className="h-3 w-3" />
            </button>
          )}

          {searchFocused && search.trim().length > 0 && (
            <div className="absolute left-0 top-full z-30 mt-1.5 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white/95 py-1 shadow-xl backdrop-blur-md">
              {searchMatches.length === 0 ? (
                <div className="px-3 py-2.5 text-center text-[11px] text-[#94A3B8]">
                  No matching nodes
                </div>
              ) : (
                searchMatches.slice(0, 8).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => jumpToNode(m, true)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] transition hover:bg-[#FAFAF8]"
                  >
                    <span className="flex min-w-0 items-center gap-2 font-medium text-[#0F172A]">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: nodeColor(m) }}
                      />
                      <span className="truncate">{m.label}</span>
                    </span>
                    <span className="font-mono-code shrink-0 text-[9px] text-[#64748B]">
                      {m.kind.replace("_", " ")}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Compact + Note Pill Button */}
        <button
          type="button"
          onClick={() => {
            setNewNoteError(null);
            setShowNewNote((v) => !v);
          }}
          className={`pointer-events-auto inline-flex h-[30px] shrink-0 items-center gap-1 rounded-full border px-2.5 text-[11px] font-medium shadow-sm backdrop-blur-md transition ${
            showNewNote
              ? "border-[#0D9488] bg-[#0D9488] text-white"
              : "border-[#E2E8F0] bg-white/90 text-[#1E3A5F] hover:bg-white"
          }`}
          title="Create a new Markdown note"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Note</span>
        </button>

        {/* Synapses Spotlight Toggle */}
        <button
          type="button"
          onClick={() => {
            setSynapseSpotlight((v) => !v);
            wakeRenderLoop();
          }}
          className={`pointer-events-auto inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium shadow-sm backdrop-blur-md transition ${
            synapseSpotlight
              ? "border-[#0D9488] bg-[#0D9488] text-white"
              : "border-[#E2E8F0] bg-white/90 text-[#475569] hover:text-[#0F172A]"
          }`}
          title="Spotlight reinforced teal synapses and dim baseline links"
        >
          <Activity className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Synapses</span>
        </button>

        {/* Living Synaptic Vitality Pill + Popover */}
        {activeGraph.pulse && (
          <div className="pointer-events-auto relative">
            <button
              type="button"
              onClick={() => setVitalityOpen((v) => !v)}
              className={`inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium shadow-sm backdrop-blur-md transition ${
                activeGraph.pulse.tone === "teal"
                  ? "border-[#99F6E4] bg-[#F0FDFA]/95 text-[#0F766E] hover:bg-[#CCFBF1]"
                  : activeGraph.pulse.tone === "amber"
                    ? "border-[#FDE68A] bg-[#FFFBEB]/95 text-[#B45309] hover:bg-[#FEF3C7]"
                    : "border-[#E2E8F0] bg-white/90 text-[#475569] hover:text-[#0F172A]"
              }`}
              title={activeGraph.pulse.headline}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  activeGraph.pulse.tone === "teal"
                    ? "bg-[#0D9488]"
                    : activeGraph.pulse.tone === "amber"
                      ? "bg-[#D97706]"
                      : "bg-[#64748B]"
                }`}
              />
              <span className="tabular-nums">
                {activeGraph.pulse.edges_strengthened_7d > 0
                  ? `+${activeGraph.pulse.edges_strengthened_7d} synapses · 7d`
                  : activeGraph.pulse.decaying_edges_count > 0
                    ? `${activeGraph.pulse.decaying_edges_count} cooling`
                    : `${activeGraph.pulse.reads_this_week} reads · 7d`}
              </span>
            </button>

            {vitalityOpen && (
              <div className="absolute left-0 top-full z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#E2E8F0] bg-white/95 p-3.5 shadow-xl backdrop-blur-md">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-semibold leading-snug text-[#0F172A]">
                    {activeGraph.pulse.headline}
                  </p>
                  <button
                    type="button"
                    onClick={() => setVitalityOpen(false)}
                    className="rounded-full p-0.5 text-[#94A3B8] hover:text-[#0F172A]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#475569]">
                  {activeGraph.pulse.subtext}
                </p>

                {activeGraph.pulse.hot_nodes.length > 0 && (
                  <div className="mt-3">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#0F766E]">
                      Strongest Nodes
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {activeGraph.pulse.hot_nodes.map((hn) => {
                        const target = fullNodeMap.get(hn.id);
                        return (
                          <button
                            key={hn.id}
                            type="button"
                            onClick={() => {
                              if (target) jumpToNode(target, true);
                              setVitalityOpen(false);
                            }}
                            className="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2 py-0.5 text-[11px] font-medium text-[#0F766E] hover:bg-[#CCFBF1]"
                          >
                            <span className="max-w-[130px] truncate">{hn.label}</span>
                            <span className="font-mono-code text-[10px] opacity-75">
                              {Math.round(hn.avg_strength * 100)}%
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeGraph.pulse.fading_nodes.length > 0 && (
                  <div className="mt-2.5">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#B45309]">
                      Cooling / Needs Recall
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {activeGraph.pulse.fading_nodes.map((fn) => {
                        const target = fullNodeMap.get(fn.id);
                        return (
                          <button
                            key={fn.id}
                            type="button"
                            onClick={() => {
                              if (target) jumpToNode(target, true);
                              setVitalityOpen(false);
                            }}
                            className="inline-flex items-center gap-1 rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-medium text-[#B45309] hover:bg-[#FEF3C7]"
                          >
                            <span className="max-w-[130px] truncate">{fn.label}</span>
                            {fn.reason && (
                              <span className="text-[10px] opacity-80">· {fn.reason}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activeGraph.pulse.due_cards > 0 && (
                  <div className="mt-3 border-t border-[#F1F5F9] pt-2.5">
                    <Link
                      href="/quiz"
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#0D9488] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0F766E]"
                    >
                      Review {activeGraph.pulse.due_cards} due FSRS card
                      {activeGraph.pulse.due_cards === 1 ? "" : "s"}
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {mode === "local" && localCenterNode && !inspectorOpen && (
          <button
            type="button"
            onClick={() => {
              setSelectedId(localCenterNode.id);
              setInspectorOpen(true);
            }}
            className="pointer-events-auto hidden items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white/90 px-2.5 py-1 text-[11px] text-[#475569] shadow-sm backdrop-blur-md transition hover:text-[#0F172A] sm:inline-flex"
            title="Inspect centered node"
          >
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: nodeColor(localCenterNode) }}
            />
            <span className="max-w-[160px] truncate font-medium">{localCenterNode.label}</span>
          </button>
        )}
      </div>

      {/* Inline Floating + Note Popover */}
      {showNewNote && (
        <div
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setShowNewNote(false);
              setNewNoteError(null);
            }
          }}
          className="absolute left-3 top-14 z-30 w-[min(308px,calc(100%-1.5rem))] rounded-2xl border border-[#E2E8F0] bg-white/95 p-3.5 shadow-xl backdrop-blur-md"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="font-serif-editorial text-sm font-semibold text-[#0F172A]">
              New Note
            </span>
            <button
              type="button"
              onClick={() => {
                setShowNewNote(false);
                setNewNoteError(null);
              }}
              aria-label="Close new note popover"
              className="rounded-full p-1 text-[#64748B] transition hover:bg-slate-100 hover:text-[#0F172A]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <form onSubmit={handleCreateNote} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E2E8F0] bg-[#FAFAF8] p-0.5">
              {(
                [
                  { id: "Concepts", label: "Concept" },
                  { id: "Projects", label: "Project" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setNewNoteFolder(opt.id)}
                  className={`rounded-lg py-1 text-[11px] font-medium transition ${
                    newNoteFolder === opt.id
                      ? "bg-white text-[#0F172A] shadow-sm"
                      : "text-[#64748B] hover:text-[#0F172A]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <input
              ref={newNoteInputRef}
              type="text"
              value={newNoteTitle}
              onChange={(e) => setNewNoteTitle(e.target.value)}
              placeholder={
                newNoteFolder === "Concepts"
                  ? "Causal Graph Surgery"
                  : "Clinical Validation Study"
              }
              className="w-full rounded-xl border border-[#CBD5E1] bg-[#FAFAF8] px-3 py-1.5 text-xs text-[#0F172A] outline-none transition focus:border-[#1E3A5F] focus:bg-white"
            />

            {newNoteError && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
                {newNoteError}
              </p>
            )}

            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  setShowNewNote(false);
                  setNewNoteError(null);
                }}
                className="rounded-full border border-[#E2E8F0] bg-white px-3 py-1 text-[11px] font-medium text-[#64748B] transition hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingNote || !newNoteTitle.trim()}
                className="inline-flex items-center gap-1 rounded-full bg-[#1E3A5F] px-3.5 py-1 text-[11px] font-medium text-white transition hover:bg-[#162C47] disabled:opacity-45"
              >
                {creatingNote ? "Creating…" : "Create"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Top-Right Floating Controls (Fit View + Collapsible Graph Settings) */}
      <div
        className={`absolute top-3 z-20 flex items-center gap-1.5 transition-all duration-200 ${
          inspectorOpen ? "right-3 md:right-[364px]" : "right-3"
        }`}
      >
        <button
          type="button"
          onClick={() => fitViewToNodes(simRef.current.nodes, true)}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-white/90 text-[#475569] shadow-sm backdrop-blur-md transition hover:bg-white hover:text-[#0F172A]"
          title="Fit graph to view"
          aria-label="Fit graph to view"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setShowSettings((v) => !v)}
          className={`inline-flex h-8 w-8 items-center justify-center rounded-full border shadow-sm backdrop-blur-md transition ${
            showSettings
              ? "border-[#1E3A5F] bg-[#1E3A5F] text-white"
              : "border-[#E2E8F0] bg-white/90 text-[#475569] hover:bg-white hover:text-[#0F172A]"
          }`}
          title="Graph settings"
          aria-label="Graph settings"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Collapsible Floating Graph Settings Drawer (collapsed by default) */}
      {showSettings && (
        <div
          className={`absolute top-[3.25rem] z-30 max-h-[calc(100%-5rem)] w-[264px] overflow-y-auto rounded-2xl border border-[#E2E8F0] bg-white/95 p-3.5 shadow-xl backdrop-blur-md transition-all duration-200 ${
            inspectorOpen ? "right-3 md:right-[364px]" : "right-3"
          }`}
        >
          <div className="mb-2.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-wide text-[#0F172A]">
              Graph Settings
            </span>
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              aria-label="Close graph settings"
              className="rounded-full p-1 text-[#64748B] transition hover:bg-slate-100 hover:text-[#0F172A]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Filters */}
          <div className="border-t border-[#F1F5F9] pt-2.5">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Filters
            </div>
            <ToggleRow
              label="Papers"
              checked={settings.showPapers}
              onChange={(v) => updateSetting("showPapers", v)}
            />
            <ToggleRow
              label="Concepts"
              checked={settings.showConcepts}
              onChange={(v) => updateSetting("showConcepts", v)}
            />
            <ToggleRow
              label="Projects & Chapters"
              checked={settings.showProjectsAndChapters}
              onChange={(v) => updateSetting("showProjectsAndChapters", v)}
            />
            <ToggleRow
              label="Orphans"
              checked={settings.showOrphans}
              onChange={(v) => updateSetting("showOrphans", v)}
            />
          </div>

          {/* Display */}
          <div className="mt-2.5 border-t border-[#F1F5F9] pt-2.5">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Display
            </div>
            <ToggleRow
              label="Arrows"
              checked={settings.showArrows}
              onChange={(v) => updateSetting("showArrows", v)}
            />
            <SliderRow
              label="Text fade threshold"
              value={settings.textFadeThreshold}
              displayValue={settings.textFadeThreshold.toFixed(2)}
              min={0.15}
              max={2.0}
              step={0.05}
              onChange={(v) => updateSetting("textFadeThreshold", v)}
            />
            <SliderRow
              label="Node size"
              value={settings.nodeSize}
              displayValue={`${settings.nodeSize.toFixed(2)}×`}
              min={0.5}
              max={2.0}
              step={0.05}
              onChange={(v) => updateSetting("nodeSize", v)}
            />
            <SliderRow
              label="Link thickness"
              value={settings.linkThickness}
              displayValue={`${settings.linkThickness.toFixed(1)}px`}
              min={0.4}
              max={3.0}
              step={0.1}
              onChange={(v) => updateSetting("linkThickness", v)}
            />
          </div>

          {/* Forces */}
          <div className="mt-2.5 border-t border-[#F1F5F9] pt-2.5">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Forces
            </div>
            <SliderRow
              label="Center force"
              value={settings.centerForce}
              displayValue={settings.centerForce.toFixed(2)}
              min={0.0}
              max={0.35}
              step={0.01}
              onChange={(v) => updateSetting("centerForce", v)}
            />
            <SliderRow
              label="Repel force"
              value={settings.repelForce}
              displayValue={String(Math.round(settings.repelForce))}
              min={40}
              max={600}
              step={10}
              onChange={(v) => updateSetting("repelForce", v)}
            />
            <SliderRow
              label="Link force"
              value={settings.linkForce}
              displayValue={settings.linkForce.toFixed(2)}
              min={0.05}
              max={1.2}
              step={0.05}
              onChange={(v) => updateSetting("linkForce", v)}
            />
            <SliderRow
              label="Link distance"
              value={settings.linkDistance}
              displayValue={String(Math.round(settings.linkDistance))}
              min={30}
              max={220}
              step={5}
              onChange={(v) => updateSetting("linkDistance", v)}
            />
          </div>

          <div className="mt-3 border-t border-[#F1F5F9] pt-2.5">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="flex w-full items-center justify-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] py-1.5 text-[11px] font-medium text-[#475569] transition hover:bg-slate-100 hover:text-[#0F172A]"
            >
              <RotateCcw className="h-3 w-3" />
              Reset defaults
            </button>
          </div>
        </div>
      )}

      {/* Bottom-Left Compact Stats & Legend Pill */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-2.5 gap-y-1 rounded-2xl border border-[#E2E8F0] bg-white/90 px-3 py-1.5 text-[10px] text-[#475569] shadow-sm backdrop-blur-md sm:rounded-full">
        <span className="font-mono-code font-medium text-[#0F172A]">
          {isFilteredView
            ? `${visibleNodes.length}/${activeGraph.stats.total_nodes} nodes · ${visibleUniqueEdgeCount} edges`
            : `${activeGraph.stats.total_nodes} nodes · ${activeGraph.stats.total_edges} edges`}
        </span>
        <span className="hidden h-3 w-px bg-[#E2E8F0] sm:inline-block" aria-hidden="true" />
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#D95F38]" />
          Thesis
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#C27803]" />
          Chapter
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#1E3A5F]" />
          Project
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#0D9488]" />
          Done
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#2563EB]" />
          Reading
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#94A3B8]" />
          To-Read
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#64748B]" />
          Concept
        </span>
        <span className="hidden h-3 w-px bg-[#E2E8F0] sm:inline-block" aria-hidden="true" />
        <span
          className="flex items-center gap-1.5"
          title="Synaptic plasticity: quiz mastery & Socratic links thicken edges in teal"
        >
          <span className="inline-block h-[1px] w-3 bg-[#94A3B8]" />
          <span>→</span>
          <span className="inline-block h-[3px] w-4 rounded-full bg-[#0D9488]" />
          <span>Synapse</span>
        </span>
        <span className="hidden h-3 w-px bg-[#E2E8F0] md:inline-block" aria-hidden="true" />
        <span className="hidden text-[#64748B] md:inline">
          Shift+click to synthesize
        </span>
      </div>

      {/* Floating Multi-Select Synthesis & Compare Bar */}
      {(multiSelectedIds.length > 0 || synthesisBanner) && (
        <div className="pointer-events-auto absolute bottom-14 left-1/2 z-30 flex -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-[#CBD5E1] bg-white/95 px-3.5 py-2 shadow-xl backdrop-blur-md">
          {multiSelectedIds.length > 0 && (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F0FDFA] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F766E]">
                <Layers className="h-3.5 w-3.5" />
                {multiSelectedIds.length} selected
              </span>
              <span className="hidden max-w-[240px] truncate text-[11px] text-[#475569] sm:inline">
                {multiSelectedIds
                  .map((id) => fullNodeMap.get(id)?.label ?? id)
                  .join(" · ")}
              </span>
              <button
                type="button"
                disabled={synthesizing}
                onClick={async () => {
                  const selectedNodes = multiSelectedIds
                    .map((id) => fullNodeMap.get(id))
                    .filter((n): n is GraphNode => Boolean(n));
                  const paperSlugs = selectedNodes
                    .filter((n) => n.kind === "paper" && n.slug)
                    .map((n) => n.slug as string);
                  const anchorNode = selectedNodes.find(
                    (n) =>
                      n.kind === "project" ||
                      n.kind === "chapter" ||
                      n.kind === "thesis_hub" ||
                      n.kind === "concept",
                  );
                  const clusterName = anchorNode
                    ? anchorNode.label
                    : selectedNodes
                        .slice(0, 2)
                        .map((n) => n.label.split(" ").slice(0, 3).join(" "))
                        .join(" vs ");

                  setSynthesizing(true);
                  setSynthesisBanner(null);
                  try {
                    const res = await runSynthesisMatrix({
                      cluster: clusterName,
                      paper_slugs: paperSlugs.length >= 2 ? paperSlugs : undefined,
                    });
                    const refreshed = await fetchGraph();
                    setActiveGraph(refreshed);
                    setMultiSelectedIds([]);
                    setSynthesisBanner({
                      message: `Synthesized ${res.paper_count} papers into ${res.rel_path}`,
                      notePath: res.rel_path,
                    });
                  } catch (err) {
                    setSynthesisBanner({
                      message:
                        err instanceof Error
                          ? err.message
                          : "Could not synthesize selected nodes (select ≥2 papers or a cluster with papers).",
                      error: true,
                    });
                  } finally {
                    setSynthesizing(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0D9488] px-3 py-1 text-[11px] font-semibold text-white shadow-sm transition hover:bg-[#0F766E] disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {synthesizing ? "Synthesizing…" : "Synthesize Matrix"}
              </button>
              <button
                type="button"
                onClick={() => {
                  const selectedNodes = multiSelectedIds
                    .map((id) => fullNodeMap.get(id))
                    .filter((n): n is GraphNode => Boolean(n));
                  const list = selectedNodes
                    .map(
                      (n) =>
                        `- ${n.label} (${n.kind}${n.rel_path ? `, ${n.rel_path}` : ""})`,
                    )
                    .join("\n");
                  void sendToChat(
                    `Compare these ${selectedNodes.length} nodes from my Socratic Studio graph:\n${list}\n\nHighlight shared mechanisms, conflicting assumptions, datasets/limitations, and open thesis gaps — then refresh or save the Cross-Paper Synthesis Matrix with studio_run_synthesis.`,
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#CBD5E1] bg-white px-3 py-1 text-[11px] font-medium text-[#1E3A5F] transition hover:bg-slate-50"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Compare in Chat
              </button>
              <button
                type="button"
                onClick={() => {
                  setMultiSelectedIds([]);
                  setSynthesisBanner(null);
                  wakeRenderLoop();
                }}
                title="Clear selection (Esc)"
                className="rounded-full p-1 text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {synthesisBanner && (
            <div className="flex items-center gap-2 text-[11px]">
              <span
                className={
                  synthesisBanner.error
                    ? "font-medium text-rose-700"
                    : "font-medium text-[#0F766E]"
                }
              >
                {synthesisBanner.message}
              </span>
              {synthesisBanner.notePath && (
                <Link
                  href={`/note?path=${encodeURIComponent(synthesisBanner.notePath)}`}
                  className="inline-flex items-center gap-1 rounded-full bg-[#1E3A5F] px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-[#152C49]"
                >
                  Open Matrix
                  <ArrowRight className="h-3 w-3" />
                </Link>
              )}
              <button
                type="button"
                onClick={() => setSynthesisBanner(null)}
                className="rounded-full p-0.5 text-[#64748B] hover:bg-slate-100"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Slide-Over Note & Links Inspector Drawer (starts closed unless clicked or ?focus=) */}
      {inspectorOpen && selectedNode && (
        <aside className="absolute inset-x-2.5 bottom-2.5 z-30 flex h-[60%] max-h-[480px] flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white/95 p-4 shadow-2xl backdrop-blur-md md:inset-x-auto md:bottom-3 md:right-3 md:top-3 md:h-auto md:max-h-none md:w-[400px]">
          <div className="flex items-center justify-between gap-2">
            <span
              className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-semibold text-white"
              style={{ backgroundColor: nodeColor(selectedNode) }}
            >
              {kindDisplayLabel(selectedNode)}
            </span>

            <button
              type="button"
              onClick={() => {
                setInspectorOpen(false);
                setEditingNote(false);
                if (mode === "global") setSelectedId(null);
              }}
              aria-label="Close inspector"
              className="rounded-full p-1 text-[#64748B] transition hover:bg-slate-100 hover:text-[#0F172A]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <h2 className="font-serif-editorial mt-2.5 select-text text-base font-semibold leading-snug text-[#0F172A]">
            {selectedNode.label}
          </h2>

          {selectedNode.kind === "paper" &&
            (selectedNode.firstAuthor || selectedNode.year || selectedNode.venue) && (
              <p className="mt-1 truncate text-[11px] text-[#64748B]">
                {[selectedNode.firstAuthor, selectedNode.year, selectedNode.venue]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {selectedNode.kind === "paper" && selectedNode.slug && (
              <Link
                href={`/paper/${encodeURIComponent(selectedNode.slug)}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A5F] px-3 py-1 text-[11px] font-medium text-white transition hover:bg-[#162C47]"
              >
                <Sparkles className="h-3 w-3 text-[#99F6E4]" />
                Open in Reader
                <ArrowRight className="h-3 w-3" />
              </Link>
            )}

            <button
              type="button"
              onClick={() => {
                if (mode === "local" && activeLocalCenterId === selectedNode.id) {
                  setMode("global");
                } else {
                  setLocalAnchorId(selectedNode.id);
                  setMode("local");
                }
              }}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                mode === "local" && activeLocalCenterId === selectedNode.id
                  ? "border-[#0D9488] bg-[#F0FDFA] text-[#0F766E]"
                  : "border-[#E2E8F0] bg-[#FAFAF8] text-[#334155] hover:border-[#CBD5E1] hover:bg-white"
              }`}
            >
              <Focus className="h-3 w-3" />
              {mode === "local" && activeLocalCenterId === selectedNode.id
                ? "Exit Local"
                : "Local Graph"}
            </button>
          </div>

          {/* Note / Links Segmented Tabs (Note first & default) */}
          <div className="mt-3 flex rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/80 p-0.5">
            <button
              type="button"
              onClick={() => setInspectorTab("note")}
              disabled={!selectedNode.rel_path}
              className={`inline-flex flex-1 items-center justify-center gap-1 rounded-full py-1 text-[11px] font-medium transition disabled:opacity-40 ${
                inspectorTab === "note"
                  ? "bg-white text-[#0F172A] shadow-sm"
                  : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              <FileText className="h-3 w-3" />
              Note
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab("links")}
              className={`flex-1 rounded-full py-1 text-[11px] font-medium transition ${
                inspectorTab === "links"
                  ? "bg-white text-[#0F172A] shadow-sm"
                  : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              Links ({selectedNeighbors.length})
            </button>
          </div>

          {inspectorTab === "links" ? (
            <div className="mt-3 min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
              {selectedNeighbors.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#64748B]">
                  No connected links yet. Open the Note tab to add [[wikilinks]].
                </p>
              ) : (
                selectedNeighbors.map((nb) => (
                  <button
                    key={nb.id}
                    type="button"
                    onClick={() => jumpToNode(nb)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#E2E8F0]/90 bg-[#FAFAF8]/60 px-3 py-2 text-left text-xs transition hover:border-[#CBD5E1] hover:bg-white"
                  >
                    <span className="flex min-w-0 items-center gap-2 font-medium text-[#0F172A]">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: nodeColor(nb) }}
                      />
                      <span className="truncate">{nb.label}</span>
                    </span>
                    <span className="font-mono-code shrink-0 text-[10px] text-[#64748B]">
                      {nb.kind.replace("_", " ")}
                    </span>
                  </button>
                ))
              )}
            </div>
          ) : (
            <div className="mt-3 flex min-h-0 flex-1 flex-col">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="font-mono-code truncate text-[10px] text-[#64748B]">
                  {selectedNode.rel_path}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {toastMsg && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#0D9488]">
                      <Check className="h-3 w-3" /> {toastMsg}
                    </span>
                  )}
                  {editingNote ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditingNote(false)}
                        className="rounded-full border border-[#E2E8F0] px-2 py-0.5 text-[11px] font-medium text-[#64748B] hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveNote}
                        disabled={savingNote}
                        className="inline-flex items-center gap-1 rounded-full bg-[#0D9488] px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-[#0F766E] disabled:opacity-50"
                      >
                        <Save className="h-3 w-3" />
                        Save
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditingNote(true)}
                        className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] px-2.5 py-0.5 text-[11px] font-medium text-[#475569] hover:bg-slate-50"
                      >
                        <Edit3 className="h-3 w-3" />
                        Edit
                      </button>
                      {selectedNode.rel_path && (
                        <Link
                          href={`/note?path=${encodeURIComponent(selectedNode.rel_path)}`}
                          title="Open full note"
                          className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] font-medium text-[#475569] transition hover:bg-slate-50 hover:text-[#0F172A]"
                        >
                          <Maximize2 className="h-3 w-3" />
                          Expand
                        </Link>
                      )}
                    </>
                  )}
                </div>
              </div>

              {noteLoading ? (
                <div className="py-4 text-xs text-[#64748B]">Loading Markdown…</div>
              ) : editingNote ? (
                <textarea
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  className="font-mono-code min-h-0 flex-1 w-full select-text resize-none rounded-xl border border-[#CBD5E1] bg-[#FAFAF8] p-3 text-[11px] leading-relaxed text-[#0F172A] outline-none focus:border-[#1E3A5F] focus:bg-white"
                />
              ) : (
                <div className="min-h-0 flex-1 select-text overflow-y-auto rounded-xl border border-[#F1F5F9] bg-[#FAFAF8] p-3">
                  <MarkdownViewer
                    content={noteContent}
                    compact
                    onNavigateWikilink={(target) => {
                      const clean = target.split("#")[0].trim() || target;
                      const targetNode = resolveWikilinkNode(clean);
                      if (targetNode) {
                        jumpToNode(targetNode);
                      }
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
