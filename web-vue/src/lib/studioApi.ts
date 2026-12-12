export interface PaperSummary {
  slug: string;
  title: string;
  description: string;
  status: "to-read" | "reading" | "done" | string;
  suggested: boolean;
  readDate?: string | null;
  year?: number | string | null;
  venue: string;
  doi: string;
  url: string;
  firstAuthor: string;
  authors: string[];
  tags?: string[];
  projects: string[];
  concepts: string[];
  related: string[];
  why: string;
  source_pdf: string;
  has_pdf: boolean;
  rel_path?: string;
  cover_url?: string | null;
  lab_count?: number;
  notes_markdown: string;
  socratic_summary: string;
}

export interface ProjectContext {
  id: string;
  title: string;
  rel_path: string;
  kind: "thesis_hub" | "chapter" | "project";
  chapter?: number | null;
  pillar: string;
  summary: string;
  links: string[];
}

export interface RectNorm {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpatialBlock {
  block_id: string;
  page: number;
  kind: string;
  text: string;
  box: RectNorm;
  rects: RectNorm[];
  curated_id?: string | null;
}

export interface CuratedAnchor {
  curated_id: string;
  record_type: string;
  canonical_concept: string;
  summary: string;
  dissertation_hook: string;
  page: number;
  box?: RectNorm | null;
  rects: RectNorm[];
  target_text: string;
}

export interface SpatialPaperResponse {
  slug: string;
  page_count: number;
  index_ms?: number;
  blocks: SpatialBlock[];
  curated_anchors: CuratedAnchor[];
}

export interface PdfPointer {
  pin_id: string;
  page: number;
  box: RectNorm;
  rects: RectNorm[];
  matched_text: string;
  block_id?: string | null;
  question: string;
  pin_type: "question" | "highlight" | "critique" | "math" | string;
}

export interface VisualItem {
  visual_id: string;
  title: string;
  caption: string;
  html: string;
  linked_page?: number | null;
  linked_block_id?: string | null;
  created_at?: number;
}

export interface CompanionState {
  slug: string;
  clients: number;
  stage?: "map" | "probe" | "visualize" | "embed";
  pointers: PdfPointer[];
  visuals: VisualItem[];
  messages: Array<{
    id: string;
    role: string;
    text: string;
    pointer_id?: string | null;
    visual_id?: string | null;
  }>;
  embeddings: Array<{
    target_note: string;
    section_hint: string;
    insight: string;
    concept_links: string[];
  }>;
  summary_points: string[];
}

export interface EmbeddingProposal {
  id: string;
  target_note: string;
  section_hint: string;
  insight: string;
  concept_links: string[];
  accepted: boolean;
}

export interface EnabledModules {
  journal: boolean;
  body: boolean;
  calendar_tasks: boolean;
}

export const DEFAULT_ENABLED_MODULES: EnabledModules = {
  journal: true,
  body: true,
  calendar_tasks: true,
};

export function resolveEnabledModules(
  modules?: Partial<EnabledModules> | null,
): EnabledModules {
  return {
    journal: modules?.journal ?? true,
    body: modules?.body ?? true,
    calendar_tasks: modules?.calendar_tasks ?? true,
  };
}

export interface StudioSettings {
  vault_path: string;
  mode: "sparring" | "teacher" | "embedder";
  strictness: number;
  focus_lenses: string[];
  language: "en" | "de";
  spoiler_free_unread: boolean;
  custom_rules: string;
  enabled_modules?: EnabledModules;
}

export interface SettingsResponse {
  settings: StudioSettings;
  default_rules: string;
}

export interface GraphNode {
  id: string;
  label: string;
  kind: "thesis_hub" | "chapter" | "project" | "paper" | "concept";
  tier: number;
  rel_path?: string;
  chapter?: number | null;
  pillar?: string;
  slug?: string;
  status?: string;
  year?: number | string | null;
  venue?: string;
  firstAuthor?: string;
  cover_url?: string | null;
  has_pdf?: boolean;
  lab_count?: number;
  degree?: number;
  bridge_score?: number;
  avg_strength?: number;
  quiz_grade?: string | null;
  due_cards_count?: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  rel: string;
  strength?: number;
  reinforcements?: number;
  last_grade?: string | null;
}

export interface SynapticPulseNode {
  id: string;
  label: string;
  kind?: string;
  slug?: string;
  avg_strength: number;
  strength?: number;
  decay_pct?: number;
  reason?: string;
}

export interface SynapticPulseEvent {
  ts: number;
  reason: string;
  label: string;
  delta: number;
  edges_touched: number;
}

export interface SynapticPulseResponse {
  state: string;
  tone: "teal" | "amber" | "slate" | string;
  headline: string;
  subtext: string;
  cta_label: string;
  cta_href: string;
  reads_this_week: number;
  concepts_linked_this_week: number;
  edges_strengthened_7d: number;
  net_strength_pct_7d: number;
  decaying_edges_count: number;
  decay_loss_pct: number;
  strong_synapses_count: number;
  reinforced_edges_count: number;
  total_nodes: number;
  total_edges: number;
  due_cards: number;
  days_since_last_activity: number;
  hot_nodes: SynapticPulseNode[];
  fading_nodes: SynapticPulseNode[];
  recent_activity: SynapticPulseEvent[];
}

export interface GraphResponse {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: {
    total_nodes: number;
    total_edges: number;
    papers: number;
    projects_and_chapters: number;
  };
  pulse?: SynapticPulseResponse;
}

export async function fetchSynapticPulse(): Promise<SynapticPulseResponse | null> {
  try {
    const res = await fetch("/api/studio/pulse", { cache: "no-store" });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export const BACKEND_WS_BASE =
  import.meta.env.VITE_STUDIO_WS_BASE || "ws://127.0.0.1:8769";

export async function fetchHealth() {
  const res = await fetch("/api/studio/health", { cache: "no-store" });
  if (!res.ok) throw new Error("Backend unreachable");
  return res.json();
}

export async function fetchSettings(): Promise<SettingsResponse> {
  const res = await fetch("/api/studio/settings", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load settings");
  return res.json();
}

export async function saveSettings(settings: StudioSettings): Promise<SettingsResponse> {
  const res = await fetch("/api/studio/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error("Failed to save settings");
  return res.json();
}

export async function useDemoWorkspace(demo: boolean): Promise<SettingsResponse> {
  const res = await fetch("/api/studio/settings/use-demo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ demo }),
  });
  if (!res.ok) throw new Error("Failed to switch workspace");
  return res.json();
}

export function getExportPdfUrl(slug: string): string {
  return `/api/studio/papers/${encodeURIComponent(slug)}/export-pdf`;
}

export async function fetchPapers(): Promise<PaperSummary[]> {
  const res = await fetch("/api/studio/papers", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load papers");
  const data = await res.json();
  return data.papers || [];
}

export async function fetchPaper(slug: string): Promise<PaperSummary> {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Paper not found");
  const data = await res.json();
  return data.paper;
}

export async function preparePaper(slug: string) {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}/prepare`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Failed to prepare paper");
  return res.json();
}

export async function fetchSpatialPaper(slug: string): Promise<SpatialPaperResponse> {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}/spatial`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load spatial index");
  return res.json();
}

export async function cropPdfRegion(
  slug: string,
  page: number,
  box: RectNorm,
): Promise<string> {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}/crop`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ page, ...box }),
  });
  if (!res.ok) throw new Error("Failed to crop PDF region");
  const buf = await res.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export async function fetchProjects(): Promise<ProjectContext[]> {
  const res = await fetch("/api/studio/projects", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load projects");
  const data = await res.json();
  return data.projects || [];
}

export async function fetchGraph(): Promise<GraphResponse> {
  const res = await fetch("/api/studio/graph", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load Knowledge Graph");
  return res.json();
}

export async function ingestPaperForm(formData: FormData) {
  const res = await fetch("/api/studio/papers/ingest", {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to ingest paper");
  }
  return res.json();
}

export async function previewVaultCommit(payload: {
  paper_slug: string;
  mark_done: boolean;
  summary_markdown: string;
  embeddings: Array<{
    target_note: string;
    section_hint: string;
    insight: string;
    concept_links: string[];
  }>;
  handoff_note: string;
  run_sync: boolean;
}) {
  const res = await fetch("/api/studio/vault/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to preview vault commit");
  return res.json();
}

export async function commitVault(payload: {
  paper_slug: string;
  mark_done: boolean;
  summary_markdown: string;
  embeddings: Array<{
    target_note: string;
    section_hint: string;
    insight: string;
    concept_links: string[];
  }>;
  handoff_note: string;
  run_sync: boolean;
}) {
  const res = await fetch("/api/studio/vault/commit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to commit to workspace");
  return res.json();
}

export async function postCompanionInbox(
  slug: string,
  payload: { kind: string; page?: number; text: string; image_jpeg?: string },
) {
  const res = await fetch(`/api/studio/companion/${encodeURIComponent(slug)}/inbox`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to send to Companion inbox");
  return res.json();
}

export async function saveVisualToVault(slug: string, visualId: string) {
  const res = await fetch(
    `/api/studio/companion/${encodeURIComponent(slug)}/visuals/${encodeURIComponent(visualId)}/save`,
    { method: "POST" },
  );
  if (!res.ok) throw new Error("Failed to save visual");
  return res.json();
}

export async function fetchMarkdownNote(
  relPath: string,
): Promise<{ rel_path: string; title: string; content: string }> {
  const res = await fetch(`/api/studio/notes?path=${encodeURIComponent(relPath)}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load Markdown note");
  return res.json();
}

export interface CreateMarkdownNoteResponse {
  ok: boolean;
  rel_path: string;
  title: string;
  node_id: string;
  content: string;
}

export interface TransferContextPaper {
  slug: string;
  title: string;
  year?: number | string | null;
  venue: string;
  status: string;
  projects: string[];
  concepts: string[];
  socratic_summary: string;
  notes_excerpt: string;
}

export interface TransferContextResponse {
  topic: string;
  shared_concepts: string[];
  shared_projects: string[];
  papers: TransferContextPaper[];
}

export async function saveMarkdownNote(relPath: string, content: string) {
  const res = await fetch("/api/studio/notes", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: relPath, content }),
  });
  if (!res.ok) throw new Error("Failed to save Markdown note");
  return res.json();
}

export async function createMarkdownNote(payload: {
  folder: "Concepts" | "Projects" | "Papers";
  title: string;
  content?: string;
}): Promise<CreateMarkdownNoteResponse> {
  const res = await fetch("/api/studio/notes/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      folder: payload.folder,
      title: payload.title,
      content: payload.content ?? "",
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to create Markdown note");
  }
  return res.json();
}

export async function fetchTransferContext(
  topic?: string,
  limit?: number,
): Promise<TransferContextResponse> {
  const params = new URLSearchParams();
  if (topic && topic.trim()) params.set("topic", topic.trim());
  if (typeof limit === "number" && Number.isFinite(limit)) {
    params.set("limit", String(limit));
  }
  const qs = params.toString();
  const res = await fetch(
    `/api/studio/graph/transfer-context${qs ? `?${qs}` : ""}`,
    { cache: "no-store" },
  );
  if (!res.ok) throw new Error("Failed to load transfer context");
  return res.json();
}

export type PaperStage = "blank" | "reading" | "socratic" | "done";

export interface ConceptSuggestion {
  name: string;
  kind: "concept" | "project";
  exists_in_graph: boolean;
  matches: number;
  reason: string;
}

export interface PaperConceptScanResponse {
  slug: string;
  linked_concepts: string[];
  linked_projects: string[];
  suggestions: ConceptSuggestion[];
}

export async function updatePaperStage(
  slug: string,
  stage: PaperStage,
): Promise<{ ok: boolean; slug: string; stage: PaperStage; status: string; content: string }> {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}/stage`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stage }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to update paper stage");
  }
  return res.json();
}

export async function scanPaperConcepts(slug: string): Promise<PaperConceptScanResponse> {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}/concept-scan`, {
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to scan paper concepts");
  }
  return res.json();
}

export async function linkPaperConcept(
  slug: string,
  payload: { concept: string; kind?: "concept" | "project"; create_note?: boolean },
): Promise<{ ok: boolean; concept: string; content: string; created_concept_path?: string | null }> {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}/concepts/link`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      concept: payload.concept,
      kind: payload.kind ?? "concept",
      create_note: payload.create_note ?? true,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to link concept");
  }
  return res.json();
}

export async function unlinkPaperConcept(
  slug: string,
  concept: string,
  kind: "concept" | "project" = "concept",
): Promise<{ ok: boolean; concept: string; content: string }> {
  const res = await fetch(
    `/api/studio/papers/${encodeURIComponent(slug)}/concepts/link?concept=${encodeURIComponent(concept)}&kind=${encodeURIComponent(kind)}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to unlink concept");
  }
  return res.json();
}

export interface QuizResultItem {
  id: string;
  topic: string;
  scope: "whole_graph" | "selected_nodes" | "weak_spots" | string;
  node_labels: string[];
  grade: string;
  strengths: string[];
  improvements: string[];
  summary: string;
  created_at: number;
  updated_at?: number;
}

export interface QuizHistoryResponse {
  quizzes: QuizResultItem[];
  node_grades: Record<string, { grade: string; updated_at: number; topic: string }>;
  recent_improvements: Array<{ text: string; topic: string; quiz_id: string }>;
}

export async function fetchQuizHistory(): Promise<QuizHistoryResponse> {
  const res = await fetch("/api/studio/quiz/history", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load quiz history");
  return res.json();
}

export async function recordQuizResult(payload: {
  topic: string;
  scope?: string;
  node_labels?: string[];
  grade: string;
  strengths?: string[];
  improvements?: string[];
  summary?: string;
  quiz_id?: string;
}): Promise<{ ok: boolean; quiz: QuizResultItem }> {
  const res = await fetch("/api/studio/quiz/results", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to record quiz result");
  return res.json();
}

export interface FlashcardItem {
  id: string;
  front: string;
  back: string;
  source_slug: string;
  source_page?: number | null;
  concept_labels: string[];
  status: "proposed" | "active";
  origin: string;
  state: "new" | "learning" | "review" | "relearning" | string;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  created_at: number;
  last_reviewed_at?: number | null;
  due_at: number;
  is_due: boolean;
  retrievability?: number | null;
  interval_previews: Record<string, string>;
}

export interface FlashcardsResponse {
  due_cards: FlashcardItem[];
  proposed_cards: FlashcardItem[];
  upcoming_cards: FlashcardItem[];
  stats: {
    due_count: number;
    proposed_count: number;
    total_active: number;
  };
  due_by_label: Record<string, number>;
}

export async function fetchFlashcards(): Promise<FlashcardsResponse> {
  const res = await fetch("/api/studio/quiz/cards", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load flashcards");
  return res.json();
}

export async function createFlashcard(payload: {
  front: string;
  back: string;
  source_slug?: string;
  source_page?: number | null;
  concept_labels?: string[];
  status?: "proposed" | "active";
  origin?: string;
}): Promise<{ ok: boolean; card: FlashcardItem }> {
  const res = await fetch("/api/studio/quiz/cards", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to create flashcard");
  return res.json();
}

export async function acceptFlashcard(
  cardId: string,
  payload?: { front?: string; back?: string; concept_labels?: string[] },
): Promise<{ ok: boolean; card: FlashcardItem }> {
  const res = await fetch(`/api/studio/quiz/cards/${encodeURIComponent(cardId)}/accept`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  });
  if (!res.ok) throw new Error("Failed to accept flashcard");
  return res.json();
}

export async function reviewFlashcard(
  cardId: string,
  rating: 1 | 2 | 3 | 4,
): Promise<{
  ok: boolean;
  card: FlashcardItem;
  interval_label: string;
  synapse_delta: number;
  edges_updated: number;
}> {
  const res = await fetch(`/api/studio/quiz/cards/${encodeURIComponent(cardId)}/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rating }),
  });
  if (!res.ok) throw new Error("Failed to submit review");
  return res.json();
}

export async function deleteFlashcard(cardId: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/studio/quiz/cards/${encodeURIComponent(cardId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Failed to delete flashcard");
  return res.json();
}

export interface SynthesisCluster {
  cluster: string;
  total_papers: number;
  active_or_done: number;
  exists: boolean;
  rel_path?: string | null;
  paper_slugs: string[];
}

export async function fetchSynthesisClusters(): Promise<SynthesisCluster[]> {
  const res = await fetch("/api/studio/synthesis/clusters", { cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load synthesis clusters");
  const data = await res.json();
  return data.clusters || [];
}

export async function runSynthesisMatrix(payload: {
  cluster?: string;
  paper_slugs?: string[];
  include_to_read?: boolean;
}): Promise<{
  ok: boolean;
  title: string;
  rel_path: string;
  paper_count: number;
  paper_slugs: string[];
  content: string;
}> {
  const res = await fetch("/api/studio/synthesis/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to generate synthesis matrix");
  }
  return res.json();
}

export async function deleteQuizResult(quizId: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/studio/quiz/results/${encodeURIComponent(quizId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Failed to delete quiz result");
  return res.json();
}

export async function appendPaperQuote(
  slug: string,
  payload: { quote: string; page: number; note?: string },
): Promise<{ ok: boolean; rel_path: string; content: string }> {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quote: payload.quote,
      page: payload.page,
      note: payload.note ?? "",
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to append quote to note");
  }
  return res.json();
}

export async function appendPaperFigureQuote(
  slug: string,
  payload: { imageJpeg: string; page: number; note?: string },
): Promise<{ ok: boolean; rel_path: string; asset_name: string; asset_rel: string; content: string }> {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}/figure-quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      image_jpeg: payload.imageJpeg,
      page: payload.page,
      note: payload.note ?? "",
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to save figure to note");
  }
  return res.json();
}

export async function deletePaper(
  slug: string,
): Promise<{ ok: boolean; slug: string; deleted_files: string[] }> {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to delete paper");
  }
  return res.json();
}

export async function revealVaultPath(relPath: string): Promise<{ ok: boolean; rel_path: string }> {
  const res = await fetch("/api/studio/reveal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rel_path: relPath }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to open folder");
  }
  return res.json();
}

export async function addUserHighlight(
  slug: string,
  payload: {
    page: number;
    box: RectNorm;
    rects: RectNorm[];
    text: string;
    note?: string;
  },
): Promise<{ ok: boolean; pointer: PdfPointer }> {
  const res = await fetch(`/api/studio/companion/${encodeURIComponent(slug)}/push`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "add_user_highlight",
      payload,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to save highlight");
  }
  return res.json();
}

export interface BacklinkItem {
  id: string;
  label: string;
  kind: string;
  rel_path?: string;
  slug?: string;
}

export interface NoteBacklinksResponse {
  rel_path: string;
  node_id?: string | null;
  title: string;
  backlinks: BacklinkItem[];
  outlinks: BacklinkItem[];
}

export async function fetchNoteBacklinks(relPath: string): Promise<NoteBacklinksResponse> {
  const res = await fetch(
    `/api/studio/notes/backlinks?path=${encodeURIComponent(relPath)}`,
    { cache: "no-store" },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to load note backlinks");
  }
  return res.json();
}

export interface SearchHit {
  doc_type: string;
  slug: string;
  title: string;
  snippet: string;
  rel_path?: string;
  page?: number;
}

export async function searchWorkspace(q: string, scope = "all"): Promise<SearchHit[]> {
  const res = await fetch(
    `/api/studio/search?q=${encodeURIComponent(q)}&scope=${encodeURIComponent(scope)}`,
    { cache: "no-store" },
  );
  if (!res.ok) throw new Error("Failed to search workspace");
  const data = await res.json();
  return data.hits || [];
}

// ---------------------------------------------------------------------------
// Life OS Modules: Journal, Weekly Video, Body Telemetry, Tasks & Calendar
// ---------------------------------------------------------------------------

export interface JournalDaySummary {
  date: string;
  has_note: boolean;
  has_reflection: boolean;
  photo_count: number;
  sleep?: number | null;
  hrv?: number | null;
  body_battery?: number | null;
}

export interface JournalDaysResponse {
  month: string;
  days: JournalDaySummary[];
}

export interface JournalPhotoItem {
  name: string;
  rel_path: string;
  url: string;
}

export interface JournalDayMetrics {
  sleep?: number | null;
  bedtime?: string | null;
  hrv?: number | null;
  body_battery?: number | null;
  rhr?: number | null;
  stress?: number | null;
  steps?: number | null;
  activities: string[];
}

export interface JournalDayDetail {
  date: string;
  rel_path: string;
  exists: boolean;
  highlight: string;
  grateful: string;
  tomorrow: string;
  notes: string;
  photos: JournalPhotoItem[];
  metrics: JournalDayMetrics;
}

export interface WeeklyJournalEntry {
  week: string;
  start: string;
  end: string;
  rel_path: string;
  exists: boolean;
  goals: string[];
  keep_in_mind: string[];
  look_back: string;
  video_rel_path?: string | null;
  video_url?: string | null;
  transcript: string;
}

export interface BodyMetricPoint {
  date: string;
  sleep?: number | null;
  bedtime?: string | null;
  slept_by_23?: boolean | null;
  hrv?: number | null;
  rhr?: number | null;
  body_battery?: number | null;
  stress?: number | null;
  steps?: number | null;
  activities: string[];
}

export interface BodySummaryResponse {
  days: number;
  has_garmin_sync: boolean;
  latest_date?: string | null;
  latest: {
    sleep?: number | null;
    bedtime?: string | null;
    slept_by_23?: boolean | null;
    hrv?: number | null;
    rhr?: number | null;
    body_battery?: number | null;
    stress?: number | null;
    steps?: number | null;
    activities: string[];
  };
  series: BodyMetricPoint[];
  averages: {
    sleep?: number | null;
    hrv?: number | null;
    rhr?: number | null;
    body_battery?: number | null;
    stress?: number | null;
    steps?: number | null;
  };
  deltas: {
    sleep?: number | null;
    hrv?: number | null;
    rhr?: number | null;
    body_battery?: number | null;
    stress?: number | null;
    steps?: number | null;
  };
  recent_activities: Array<{ date: string; text: string }>;
  screen_time: {
    today_minutes?: number | null;
    avg_minutes?: number | null;
    daily: Array<{ date: string; minutes: number }>;
    top_apps: Array<{ app: string; minutes: number }>;
  };
}

export interface GoogleTaskItem {
  id: string;
  list_id: string;
  list_title: string;
  title: string;
  notes?: string;
  due?: string | null;
  status: string;
  parent?: string | null;
}

export interface GoogleTasksResponse {
  available: boolean;
  lists: Array<{ id: string; title: string }>;
  tasks: GoogleTaskItem[];
}

export interface CalendarEventItem {
  id: string;
  title: string;
  start: string;
  end: string;
  all_day: boolean;
  location?: string;
  calendar?: string;
}

export interface CalendarEventsResponse {
  source: "ics" | "mcp" | "none";
  has_ics_url: boolean;
  ics_host?: string | null;
  synced_at?: number | null;
  events: CalendarEventItem[];
}

export async function fetchJournalDays(month?: string): Promise<JournalDaysResponse> {
  const qs = month ? `?month=${encodeURIComponent(month)}` : "";
  const res = await fetch(`/api/studio/journal/days${qs}`, { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to load journal days");
  }
  return res.json();
}

export async function fetchJournalDay(isoDate: string): Promise<JournalDayDetail> {
  const res = await fetch(`/api/studio/journal/day/${encodeURIComponent(isoDate)}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to load journal entry");
  }
  return res.json();
}

export async function saveJournalDay(
  isoDate: string,
  payload: {
    highlight: string;
    grateful: string;
    tomorrow: string;
    notes: string;
  },
): Promise<JournalDayDetail> {
  const res = await fetch(`/api/studio/journal/day/${encodeURIComponent(isoDate)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to save journal entry");
  }
  const data = await res.json();
  return (data.day ?? data) as JournalDayDetail;
}

export async function uploadJournalPhoto(
  isoDate: string,
  file: File,
): Promise<{ ok: boolean; photo: JournalPhotoItem }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/studio/journal/day/${encodeURIComponent(isoDate)}/photo`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to upload photo");
  }
  return res.json();
}

export async function syncJournalPhotos(): Promise<{
  ok: boolean;
  ran: boolean;
  message: string;
}> {
  const res = await fetch("/api/studio/journal/sync-photos", {
    method: "POST",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to sync photos");
  }
  return res.json();
}

export async function fetchJournalWeeks(limit = 12): Promise<WeeklyJournalEntry[]> {
  const res = await fetch(`/api/studio/journal/weeks?limit=${encodeURIComponent(String(limit))}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to load weekly journals");
  }
  const data = await res.json();
  return Array.isArray(data) ? data : data.weeks || [];
}

export async function fetchCurrentWeek(): Promise<WeeklyJournalEntry> {
  const res = await fetch("/api/studio/journal/week/current", { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to load current week");
  }
  const data = await res.json();
  return (
    data.entry ??
    (data.week && typeof data.week === "object" ? data.week : data)
  ) as WeeklyJournalEntry;
}

export async function saveWeeklyJournal(
  weekId: string,
  payload: {
    goals: string[];
    keep_in_mind: string[];
    look_back: string;
    start?: string;
    end?: string;
  },
): Promise<WeeklyJournalEntry> {
  const res = await fetch(`/api/studio/journal/week/${encodeURIComponent(weekId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to save weekly journal");
  }
  const data = await res.json();
  return (
    data.entry ??
    (data.week && typeof data.week === "object" ? data.week : data)
  ) as WeeklyJournalEntry;
}

export async function uploadWeeklyVideo(
  weekId: string,
  file: File | Blob,
  filename?: string,
): Promise<{
  ok: boolean;
  video_rel_path?: string | null;
  video_url?: string | null;
  entry?: WeeklyJournalEntry;
  message?: string;
}> {
  const form = new FormData();
  const fname =
    filename ||
    (file instanceof File && file.name ? file.name : `${weekId}-weekly.webm`);
  form.append("file", file, fname);
  const res = await fetch(`/api/studio/journal/week/${encodeURIComponent(weekId)}/video/upload`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to upload weekly video");
  }
  return res.json();
}

export async function importLatestWeeklyVideo(weekId: string): Promise<{
  ok: boolean;
  message?: string;
  video_rel_path?: string | null;
  video_url?: string | null;
  entry?: WeeklyJournalEntry;
}> {
  const res = await fetch(
    `/api/studio/journal/week/${encodeURIComponent(weekId)}/video/import-latest`,
    { method: "POST" },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to import latest video");
  }
  return res.json();
}

export async function transcribeWeeklyVideo(weekId: string): Promise<{
  ok: boolean;
  message?: string;
  transcript?: string;
  entry?: WeeklyJournalEntry;
}> {
  const res = await fetch(
    `/api/studio/journal/week/${encodeURIComponent(weekId)}/video/transcribe`,
    { method: "POST" },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to transcribe weekly video");
  }
  return res.json();
}

export async function fetchBodySummary(days = 14): Promise<BodySummaryResponse> {
  const res = await fetch(`/api/studio/body/summary?days=${encodeURIComponent(String(days))}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to load body summary");
  }
  return res.json();
}

export async function syncBodyGarmin(days = 2): Promise<{
  ok: boolean;
  ran: boolean;
  message: string;
  summary?: BodySummaryResponse;
}> {
  const res = await fetch(`/api/studio/body/sync?days=${encodeURIComponent(String(days))}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ days }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to sync Garmin data");
  }
  return res.json();
}

export async function fetchGoogleTasks(): Promise<GoogleTasksResponse> {
  const res = await fetch("/api/studio/tasks", { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to load tasks");
  }
  return res.json();
}

export async function addGoogleTask(payload: {
  list?: string;
  list_name?: string;
  title: string;
  due?: string | null;
  notes?: string;
}): Promise<{ ok: boolean; task?: GoogleTaskItem; message?: string }> {
  const listName = payload.list ?? payload.list_name ?? "";
  const res = await fetch("/api/studio/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      list: listName,
      list_name: listName,
      title: payload.title,
      due: payload.due ?? null,
      notes: payload.notes ?? "",
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to add task");
  }
  return res.json();
}

export async function completeGoogleTask(
  taskId: string,
  list?: string,
): Promise<{ ok: boolean; message?: string }> {
  const qs = list ? `?list=${encodeURIComponent(list)}` : "";
  const res = await fetch(`/api/studio/tasks/${encodeURIComponent(taskId)}/done${qs}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      list: list ?? "",
      list_name: list ?? "",
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to complete task");
  }
  return res.json();
}

export async function fetchCalendarEvents(
  days = 7,
  force = false,
): Promise<CalendarEventsResponse> {
  const params = new URLSearchParams({ days: String(days) });
  if (force) params.set("refresh", "1");
  const res = await fetch(`/api/studio/calendar/events?${params.toString()}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to load calendar events");
  }
  return res.json();
}

export async function saveCalendarIcsUrl(url: string): Promise<{
  ok: boolean;
  has_ics_url: boolean;
  ics_host?: string | null;
  event_count?: number;
  error?: string | null;
}> {
  const res = await fetch("/api/studio/calendar/ics", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || "Failed to save calendar feed URL");
  }
  return res.json();
}

export interface LabWidget {
  id: string;
  filename: string;
  title: string;
  url: string;
  rel_path: string;
  updated_at: number;
  challenge_prompt?: string;
  challenge_answer?: string;
}

export async function fetchPaperLabs(slug: string): Promise<{ slug: string; labs: LabWidget[] }> {
  const res = await fetch(`/api/studio/papers/${encodeURIComponent(slug)}/labs`, {
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch labs (${res.status})`);
  }
  return res.json();
}

export function dispatchWorkspaceChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("home:workspace-changed"));
  window.dispatchEvent(new CustomEvent("socratic:workspace-changed"));
}
