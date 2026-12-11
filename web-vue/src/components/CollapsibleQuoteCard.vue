<script setup lang="ts">
import { computed, ref } from "vue";
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  HelpCircle,
  Lightbulb,
  MessageSquare,
  Pencil,
  Sparkles,
} from "lucide-vue-next";
import MarkdownRender from "./MarkdownRender.vue";

export type NoteCardTone = "question" | "critique" | "project" | "insight" | "note" | "callout";

export interface ParsedQuoteCard {
  tone: NoteCardTone;
  badge: string;
  page?: number;
  comment: string;
  quote: string;
  imageAsset?: string;
  htmlAsset?: string;
  calloutTitle?: string;
}

const props = defineProps<{ card: ParsedQuoteCard }>();
const emit = defineEmits<{
  (e: "jump-to-page", page: number): void;
  (e: "navigate-wikilink", target: string): void;
  (e: "request-edit"): void;
}>();

const expanded = ref(false);

const TONE_MAP = {
  question: {
    card: "border-[#DDD6FE] border-l-[#7C3AED] bg-[#F5F3FF]/80 hover:bg-[#F5F3FF]",
    badge: "bg-[#EDE9FE] text-[#6D28D9]",
    box: "border-[#DDD6FE]/80 bg-white/90 text-[#475569]",
    page: "bg-white/85 text-[#6D28D9] ring-1 ring-[#DDD6FE] hover:bg-[#EDE9FE]",
    icon: HelpCircle,
  },
  critique: {
    card: "border-[#FECDD3] border-l-[#E11D48] bg-[#FFF1F2]/80 hover:bg-[#FFF1F2]",
    badge: "bg-[#FFE4E6] text-[#BE123C]",
    box: "border-[#FECDD3]/80 bg-white/90 text-[#475569]",
    page: "bg-white/85 text-[#BE123C] ring-1 ring-[#FECDD3] hover:bg-[#FFE4E6]",
    icon: AlertTriangle,
  },
  project: {
    card: "border-[#A7F3D0] border-l-[#059669] bg-[#ECFDF5]/80 hover:bg-[#ECFDF5]",
    badge: "bg-[#D1FAE5] text-[#047857]",
    box: "border-[#A7F3D0]/80 bg-white/90 text-[#475569]",
    page: "bg-white/85 text-[#047857] ring-1 ring-[#A7F3D0] hover:bg-[#D1FAE5]",
    icon: Lightbulb,
  },
  insight: {
    card: "border-[#FDE68A] border-l-[#D97706] bg-[#FFFBEB]/85 hover:bg-[#FFFBEB]",
    badge: "bg-[#FEF3C7] text-[#B45309]",
    box: "border-[#FDE68A]/80 bg-white/90 text-[#475569]",
    page: "bg-white/85 text-[#B45309] ring-1 ring-[#FDE68A] hover:bg-[#FEF3C7]",
    icon: Sparkles,
  },
  note: {
    card: "border-[#BAE6FD] border-l-[#0284C7] bg-[#F0F9FF]/80 hover:bg-[#F0F9FF]",
    badge: "bg-[#E0F2FE] text-[#0369A1]",
    box: "border-[#BAE6FD]/80 bg-white/90 text-[#475569]",
    page: "bg-white/85 text-[#0369A1] ring-1 ring-[#BAE6FD] hover:bg-[#E0F2FE]",
    icon: MessageSquare,
  },
  callout: {
    card: "border-[#CCFBF1] border-l-[#0D9488] bg-[#F0FDFA]/70 hover:bg-[#F0FDFA]/95",
    badge: "bg-[#CCFBF1] text-[#0F766E]",
    box: "border-[#CCFBF1]/80 bg-white/90 text-[#475569]",
    page: "bg-white/85 text-[#0F766E] ring-1 ring-[#CCFBF1] hover:bg-[#CCFBF1]",
    icon: BookOpen,
  },
} as const;

const style = computed(() => TONE_MAP[props.card.tone]);
const isCallout = computed(() => Boolean(props.card.calloutTitle));
const hasQuote = computed(() => Boolean(props.card.quote));
const hasImage = computed(() => Boolean(props.card.imageAsset));
const hasHtml = computed(() => Boolean(props.card.htmlAsset));
const isLongComment = computed(
  () => !isCallout.value && (props.card.comment.length > 160 || props.card.comment.includes("\n")),
);
const isCollapsible = computed(
  () => hasQuote.value || hasImage.value || hasHtml.value || isCallout.value || isLongComment.value,
);

const toggleLabel = computed(() => {
  if (isCallout.value) return expanded.value ? "Hide" : "Details";
  if (hasHtml.value) return expanded.value ? "Hide interactive" : "Interactive";
  if (hasImage.value) return expanded.value ? "Hide figure" : "Figure";
  if (isLongComment.value) return expanded.value ? "Less" : "Details";
  return expanded.value ? "Hide quote" : "Quote";
});

function handleCardClick(e: MouseEvent) {
  const el = e.target as HTMLElement | null;
  if (el?.closest("a, button")) return;
  if (isCollapsible.value) {
    expanded.value = !expanded.value;
  } else {
    emit("request-edit");
  }
}
</script>

<template>
  <div
    :role="isCollapsible ? 'button' : undefined"
    @click="handleCardClick"
    :class="[
      'rounded-xl border border-l-[3.5px] px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all',
      style.card,
      isCollapsible ? 'cursor-pointer select-none' : 'cursor-text',
    ]"
  >
    <div :class="['flex items-center justify-between gap-2', isCallout && !expanded ? '' : 'mb-1']">
      <div class="flex min-w-0 items-center gap-1.5">
        <span :class="['inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold', style.badge]">
          <component :is="style.icon" class="h-2.5 w-2.5 shrink-0" />
          <span>{{ card.badge }}</span>
        </span>
        <span v-if="isCallout && card.calloutTitle" class="truncate text-[12.5px] font-semibold text-[#0F172A]">
          {{ card.calloutTitle }}
        </span>
        <button
          v-if="card.page !== undefined"
          type="button"
          @click.stop="emit('jump-to-page', card.page!)"
          :class="['shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium transition', style.page]"
          :title="`Jump PDF to page ${card.page}`"
        >
          p. {{ card.page }}
        </button>
      </div>

      <div class="flex shrink-0 items-center gap-0.5">
        <span v-if="isCollapsible" class="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium text-[#64748B]">
          <span>{{ toggleLabel }}</span>
          <ChevronDown :class="['h-3 w-3 transition-transform duration-150', expanded ? 'rotate-180' : '']" />
        </span>
        <button
          type="button"
          @click.stop="emit('request-edit')"
          title="Edit raw Markdown"
          class="rounded-md p-1 text-[#94A3B8] opacity-0 transition hover:bg-white/80 hover:text-[#334155] group-hover:opacity-100"
        >
          <Pencil class="h-3 w-3" />
        </button>
      </div>
    </div>

    <!-- Callout details (only when expanded) -->
    <template v-if="isCallout">
      <div
        v-if="expanded && card.comment"
        :class="['mt-2 rounded-lg border px-2.5 py-2 select-text', style.box]"
        @click.stop
      >
        <MarkdownRender :content="card.comment" @navigate-wikilink="emit('navigate-wikilink', $event)" />
      </div>
    </template>

    <!-- Comment (clamped if long) -->
    <div v-else :class="[isLongComment && !expanded ? 'line-clamp-2' : '']">
      <MarkdownRender
        v-if="card.comment"
        :content="card.comment"
        @navigate-wikilink="emit('navigate-wikilink', $event)"
      />
      <p v-else-if="hasImage" class="text-xs italic text-[#64748B]">
        Cropped figure{{ card.page ? ` (p. ${card.page})` : '' }} — click to view
      </p>
      <p v-else class="line-clamp-2 text-xs italic text-[#64748B]">“{{ card.quote }}”</p>
    </div>

    <!-- Interactive HTML iframe -->
    <div
      v-if="hasHtml && expanded && card.htmlAsset"
      :class="['mt-2 overflow-hidden rounded-lg border bg-white', style.box]"
      @click.stop
    >
      <iframe
        :src="`/api/studio/papers/assets/${encodeURIComponent(card.htmlAsset)}`"
        sandbox="allow-scripts"
        class="h-[430px] w-full border-0 bg-white"
      />
    </div>

    <!-- Cropped figure image -->
    <div
      v-if="hasImage && expanded && card.imageAsset"
      :class="['mt-2 overflow-hidden rounded-lg border p-1.5', style.box]"
      @click.stop
    >
      <img
        :src="`/api/studio/papers/assets/${encodeURIComponent(card.imageAsset)}`"
        :alt="card.comment || 'Cropped figure'"
        class="max-h-[420px] w-full rounded-md bg-white object-contain"
      />
    </div>

    <!-- Verbatim PDF quote -->
    <div
      v-if="hasQuote && expanded"
      :class="['mt-2 rounded-lg border px-2.5 py-2 text-[11.5px] italic leading-relaxed select-text', style.box]"
      @click.stop
    >
      “{{ card.quote }}”
    </div>
  </div>
</template>
