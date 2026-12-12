<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { FileText, Link2, Sigma, Trash2 } from "lucide-vue-next";
import CollapsibleQuoteCard, { type NoteCardTone, type ParsedQuoteCard } from "./CollapsibleQuoteCard.vue";
import MarkdownRender from "./MarkdownRender.vue";

const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{
  (e: "update:modelValue", next: string): void;
  (e: "jump-to-page", page: number): void;
  (e: "navigate-wikilink", target: string): void;
}>();

const PROJ_GRAPH_RE = /(\r?\n)*<!--\s*project-graph:start\s*-->[\s\S]*?<!--\s*project-graph:end\s*-->\s*$/i;
const LIST_ITEM_RE = /^(?:[-*+]|\d+\.)[ \t]+/;

function splitDoc(raw: string) {
  const text = (raw || "").replace(/^\uFEFF/, "");
  let fm = "";
  let rest = text;
  const fmMatch = text.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  if (fmMatch) {
    fm = fmMatch[0];
    rest = text.slice(fmMatch[0].length);
  }
  let suffix = "";
  const pg = rest.match(PROJ_GRAPH_RE);
  if (pg && pg.index !== undefined) {
    suffix = rest.slice(pg.index);
    rest = rest.slice(0, pg.index);
  }
  return { fm, body: rest, suffix };
}

function splitBlocks(body: string): string[] {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let buf: string[] = [];
  let inFence = false;
  let inMath = false;
  const flush = () => {
    const joined = buf.join("\n").trimEnd();
    if (joined.trim()) out.push(joined);
    buf = [];
  };
  for (const line of lines) {
    const t = line.trim();
    if (inFence) {
      buf.push(line);
      if (/^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.test(line)) inFence = false;
      continue;
    }
    if (inMath) {
      buf.push(line);
      if (t === "$$" || (t.endsWith("$$") && t !== "$$")) inMath = false;
      continue;
    }
    if (!t) {
      if (buf.length) flush();
      continue;
    }
    if (/^[ ]{0,3}(`{3,}|~{3,})/.test(line)) {
      if (buf.length) flush();
      inFence = true;
      buf.push(line);
      continue;
    }
    if (t === "$$") {
      if (buf.length) flush();
      inMath = true;
      buf.push(line);
      continue;
    }
    if (/^#{1,6}[ \t]+/.test(line)) {
      if (buf.length) flush();
      buf.push(line);
      flush();
      continue;
    }
    if (LIST_ITEM_RE.test(line)) {
      if (buf.length) flush();
      buf.push(line);
      continue;
    }
    buf.push(line);
  }
  if (buf.length) flush();
  return out;
}

function classifyTone(rawTag: string, rawComment: string): { tone: NoteCardTone; badge: string; cleaned: string } {
  const tag = rawTag.trim().toLowerCase();
  const c = rawComment.trim();
  const qM = c.match(/^\*\*Question:\*\*\s*/i);
  if (qM) return { tone: "question", badge: "Question", cleaned: c.slice(qM[0].length).trim() };
  const cM = c.match(/^\*\*Critique:\*\*\s*/i);
  if (cM) return { tone: "critique", badge: "Critique", cleaned: c.slice(cM[0].length).trim() };
  const pM = c.match(/^\*\*Project Idea(?:\s*\(([^)]+)\))?:\*\*\s*/i);
  if (pM) {
    const proj = pM[1] ? ` · ${pM[1].replace(/^\[\[|\]\]$/g, "")}` : "";
    return { tone: "project", badge: `Project Idea${proj}`, cleaned: c.slice(pM[0].length).trim() };
  }
  const intM = c.match(/^\*\*Interactive:\*\*\s*/i);
  if (intM) return { tone: "question", badge: "Interactive", cleaned: c.slice(intM[0].length).replace(/\s*#interactive\b/gi, "").trim() };
  const iM = c.match(/^\*\*(?:Insight|Key|Takeaway):\*\*\s*/i);
  if (iM) return { tone: "insight", badge: "Key Insight", cleaned: c.slice(iM[0].length).trim() };
  if (/critique|red|warning/.test(tag)) return { tone: "critique", badge: "Critique", cleaned: c };
  if (/project|green|idea|tip/.test(tag)) return { tone: "project", badge: "Project Idea", cleaned: c };
  if (/question|purple|violet/.test(tag) || (c.endsWith("?") && c.length <= 220)) {
    return { tone: "question", badge: "Question", cleaned: c };
  }
  if (/important|yellow|amber|gold/.test(tag)) return { tone: "insight", badge: "Key Insight", cleaned: c };
  return { tone: "note", badge: "Note", cleaned: c };
}

function parseQuoteCard(block: string): ParsedQuoteCard | null {
  const trimmed = block.trim();
  if (!trimmed.startsWith(">")) return null;
  const lines = trimmed.split("\n");
  if (!lines.every((l) => !l.trim() || l.trimStart().startsWith(">"))) return null;

  const pdfH = lines[0].match(/^>\s*\[!PDF(?:\|([^\]]*))?\][+-]?\s*(.*)$/i);
  if (pdfH) {
    const pageM = (pdfH[2] || "").match(/#page=(\d+)/i) || (pdfH[2] || "").match(/,\s*p\.?\s*(\d+)/i);
    const quoteLines: string[] = [];
    const commentLines: string[] = [];
    for (let i = 1; i < lines.length; i++) {
      const s = lines[i].replace(/^>\s?/, "");
      if (/^>\s?/.test(s)) {
        const inner = s.replace(/^>\s?/, "").trim();
        if (inner) quoteLines.push(inner);
      } else if (s.trim()) {
        commentLines.push(s.trim());
      }
    }
    const t = classifyTone(pdfH[1] || "", commentLines.join("\n"));
    return { tone: t.tone, badge: t.badge, page: pageM ? Number(pageM[1]) : undefined, comment: t.cleaned, quote: quoteLines.join(" ") };
  }

  const stripped = lines.map((l) => l.replace(/^>\s?/, ""));
  const first = stripped[0]?.trim() || "";

  const htmlLineIdx = stripped.findIndex((l) =>
    /!\[\[([^\]|#]+?\.html)(?:\|[^\]]*)?\]\]/i.test(l.trim()),
  );
  if (htmlLineIdx !== -1) {
    const line = stripped[htmlLineIdx].trim();
    const htmlM = line.match(/!\[\[([^\]|#]+?\.html)(?:\|[^\]]*)?\]\]/i)!;
    const pageM = line.match(/(?:—|--|-)\s*\*?p\.?\s*(\d+)\*?/i);
    const fname = htmlM[1].trim().split("/").pop() || htmlM[1].trim();
    const otherLines = stripped.filter((_, i) => i !== htmlLineIdx).map((l) => l.trim()).filter(Boolean).join("\n");
    const t = classifyTone("", otherLines);
    return { tone: t.tone, badge: t.badge, page: pageM ? Number(pageM[1]) : undefined, comment: t.cleaned, quote: "", htmlAsset: fname };
  }

  const figLineIdx = stripped.findIndex((l) =>
    /!\[\[([^\]|#]+?\.(?:jpg|jpeg|png|webp|gif))(?:\|[^\]]*)?\]\]/i.test(l.trim()),
  );
  if (figLineIdx !== -1) {
    const line = stripped[figLineIdx].trim();
    const figM = line.match(/!\[\[([^\]|#]+?\.(?:jpg|jpeg|png|webp|gif))(?:\|[^\]]*)?\]\]/i)!;
    const pageM = line.match(/(?:—|--|-)\s*\*?p\.?\s*(\d+)\*?/i);
    const fname = figM[1].trim().split("/").pop() || figM[1].trim();
    const otherLines = stripped.filter((_, i) => i !== figLineIdx).map((l) => l.trim()).filter(Boolean).join("\n");
    const t = classifyTone("", otherLines);
    return { tone: t.tone, badge: t.badge, page: pageM ? Number(pageM[1]) : undefined, comment: t.cleaned, quote: "", imageAsset: fname };
  }

  const qM = first.match(/^"([\s\S]+?)"\s*(?:—|--|-)\s*\*?p\.?\s*(\d+)\*?\s*$/);
  if (qM) {
    const t = classifyTone("", stripped.slice(1).map((l) => l.trim()).filter(Boolean).join("\n"));
    return { tone: t.tone, badge: t.badge, page: Number(qM[2]), comment: t.cleaned, quote: qM[1].trim() };
  }

  const callH = lines[0].match(/^>\s*\[!([a-zA-Z0-9_-]+)(?:\|[^\]]*)?\][+-]?\s*(.*)$/);
  if (callH) {
    const kind = callH[1].toLowerCase();
    const title = (callH[2] || kind).trim();
    const bodyText = stripped.slice(1).map((l) => l.trim()).filter(Boolean).join("\n");
    if (!bodyText) return null;
    let tone: NoteCardTone = "callout";
    let badge = "Note";
    if (kind === "question") { tone = "question"; badge = "Question"; }
    else if (kind === "warning" || kind === "caution") { tone = "critique"; badge = "Critique"; }
    else if (kind === "tip" || kind === "success") { tone = "project"; badge = "Project Idea"; }
    else if (kind === "important") { tone = "insight"; badge = "Key Insight"; }
    return { tone, badge, comment: bodyText, quote: "", calloutTitle: title.charAt(0).toUpperCase() + title.slice(1) };
  }

  return null;
}

const parsed = computed(() => splitDoc(props.modelValue));
const blocks = ref<string[]>(splitBlocks(parsed.value.body));
const editingIdx = ref<number | null>(null);
const editAreaRef = ref<HTMLTextAreaElement | null>(null);

watch(
  () => props.modelValue,
  (nextVal) => {
    if (editingIdx.value !== null) return;
    blocks.value = splitBlocks(splitDoc(nextVal).body);
  },
);

function commit(nextBlocks: string[]) {
  blocks.value = nextBlocks;
  const nonEmpty = nextBlocks.map((b) => b.trimEnd()).filter((b) => b.trim());
  let bodyStr = "";
  for (let i = 0; i < nonEmpty.length; i++) {
    const cur = nonEmpty[i];
    if (i === 0) bodyStr = cur;
    else {
      const bothList = LIST_ITEM_RE.test(nonEmpty[i - 1]) && LIST_ITEM_RE.test(cur);
      bodyStr += bothList ? `\n${cur}` : `\n\n${cur}`;
    }
  }
  if (bodyStr) bodyStr += "\n";
  const fmSep = parsed.value.fm && !parsed.value.fm.endsWith("\n\n") && bodyStr ? "\n" : "";
  const sufSep = parsed.value.suffix && bodyStr && !parsed.value.suffix.startsWith("\n") ? "\n" : "";
  emit("update:modelValue", `${parsed.value.fm}${fmSep}${bodyStr}${sufSep}${parsed.value.suffix}`);
}

async function startEdit(idx: number, cursorPos?: number) {
  editingIdx.value = idx;
  await nextTick();
  const el = editAreaRef.value;
  if (!el) return;
  el.focus();
  const pos = cursorPos ?? el.value.length;
  el.setSelectionRange(pos, pos);
}

function finishEdit(idx: number) {
  editingIdx.value = null;
  const val = (blocks.value[idx] ?? "").trim();
  if (!val || val === "$$\n$$" || val === "$$" || val === "[[]]") {
    commit(blocks.value.filter((_, i) => i !== idx));
  } else {
    commit([...blocks.value]);
  }
}

function deleteBlock(idx: number) {
  if (editingIdx.value === idx) editingIdx.value = null;
  commit(blocks.value.filter((_, i) => i !== idx));
}

function appendKind(kind: "markdown" | "latex" | "link") {
  const tpl = kind === "latex" ? "$$\n\n$$" : kind === "link" ? "[[]]" : "";
  const cursor = kind === "latex" ? 3 : kind === "link" ? 2 : 0;
  blocks.value = [...blocks.value, tpl];
  void startEdit(blocks.value.length - 1, cursor);
}
</script>

<template>
  <div class="flex flex-col space-y-1.5">
    <div v-for="(block, idx) in blocks" :key="idx" class="group relative">
      <div v-if="editingIdx === idx" class="relative pr-7">
        <textarea
          ref="editAreaRef"
          v-model="blocks[idx]"
          rows="3"
          @blur="finishEdit(idx)"
          @keydown.meta.enter.prevent="finishEdit(idx)"
          @keydown.ctrl.enter.prevent="finishEdit(idx)"
          @keydown.esc.prevent="finishEdit(idx)"
          class="block w-full resize-y rounded-lg border border-[#0D9488]/50 bg-white px-2.5 py-1.5 font-mono-code text-xs leading-relaxed text-[#0F172A] outline-none ring-2 ring-[#0D9488]/15"
        />
        <button
          type="button"
          @mousedown.prevent="deleteBlock(idx)"
          class="absolute right-0.5 top-1.5 rounded-md p-1 text-[#94A3B8] hover:bg-red-50 hover:text-red-600"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
      </div>

      <div v-else class="relative pr-6">
        <CollapsibleQuoteCard
          v-if="parseQuoteCard(block)"
          :card="parseQuoteCard(block)!"
          @jump-to-page="emit('jump-to-page', $event)"
          @navigate-wikilink="emit('navigate-wikilink', $event)"
          @request-edit="startEdit(idx)"
        />
        <div
          v-else
          @click="startEdit(idx)"
          class="cursor-text rounded-lg px-1.5 py-0.5 transition hover:bg-[#F8FAFC]"
        >
          <MarkdownRender :content="block" @navigate-wikilink="emit('navigate-wikilink', $event)" />
        </div>

        <button
          type="button"
          @click.stop="deleteBlock(idx)"
          title="Remove item"
          class="absolute right-0.5 top-1.5 rounded-md p-1 text-[#94A3B8] opacity-0 transition hover:bg-red-50 hover:text-red-600 group-hover:opacity-100"
        >
          <Trash2 class="h-3.5 w-3.5" />
        </button>
      </div>
    </div>

    <!-- Separate Markdown · LaTeX · Link insert bar -->
    <div class="flex flex-wrap items-center gap-1.5 pt-2">
      <button
        type="button"
        @click="appendKind('markdown')"
        class="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#FAFAF8] px-2.5 py-1 text-[11px] font-medium text-[#475569] transition hover:bg-white hover:text-[#0F172A]"
      >
        <FileText class="h-3 w-3 text-[#64748B]" />
        <span>Markdown</span>
      </button>
      <button
        type="button"
        @click="appendKind('latex')"
        class="inline-flex items-center gap-1 rounded-full border border-[#DDD6FE] bg-[#F5F3FF]/80 px-2.5 py-1 text-[11px] font-medium text-[#6D28D9] transition hover:bg-[#EDE9FE]"
      >
        <Sigma class="h-3 w-3" />
        <span>LaTeX</span>
      </button>
      <button
        type="button"
        @click="appendKind('link')"
        class="inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-[#F0FDFA]/85 px-2.5 py-1 text-[11px] font-medium text-[#0F766E] transition hover:bg-[#CCFBF1]"
      >
        <Link2 class="h-3 w-3" />
        <span>Link</span>
      </button>
    </div>
  </div>
</template>
