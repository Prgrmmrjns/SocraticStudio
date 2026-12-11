<script setup lang="ts">
import { computed } from "vue";
import MarkdownIt from "markdown-it";
import katex from "katex";

const props = defineProps<{ content: string }>();
const emit = defineEmits<{ (e: "navigate-wikilink", target: string): void }>();

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });

function renderMarkdownWithKatex(raw: string): string {
  const mathSlots: string[] = [];
  const stash = (tex: string, displayMode: boolean) => {
    const idx = mathSlots.length;
    try {
      mathSlots.push(katex.renderToString(tex.trim(), { displayMode, throwOnError: false }));
    } catch {
      mathSlots.push(`<code>${tex}</code>`);
    }
    return `@@MATH_${idx}@@`;
  };

  // Preserve display $$...$$ and inline $...$
  let text = (raw || "").replace(/\$\$([\s\S]+?)\$\$/g, (_, tex: string) => stash(tex, true));
  text = text.replace(/(?<!\\)\$([^$\n]+?)\$/g, (_, tex: string) => stash(tex, false));

  // Convert [[Target|Alias]] / [[Target]] into clickable links
  text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) => {
    const cleanTarget = target.trim();
    const label = (alias || cleanTarget).trim();
    return `[${label}](wikilink://${encodeURIComponent(cleanTarget)})`;
  });

  let html = md.render(text);
  html = html.replace(
    /<a href="wikilink:\/\/([^"]+)">/g,
    '<a class="wikilink" data-wikilink="$1" href="#wikilink">',
  );
  html = html.replace(/@@MATH_(\d+)@@/g, (_, idx: string) => mathSlots[Number(idx)] ?? "");
  return html;
}

const renderedHtml = computed(() => renderMarkdownWithKatex(props.content));

function handleClick(e: MouseEvent) {
  const el = (e.target as HTMLElement | null)?.closest("a[data-wikilink]") as HTMLElement | null;
  if (!el) return;
  e.preventDefault();
  e.stopPropagation();
  const target = decodeURIComponent(el.dataset.wikilink || "");
  if (target) emit("navigate-wikilink", target);
}
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -->
  <div class="socratic-prose text-[12.5px] leading-snug text-[#0F172A]" @click="handleClick" v-html="renderedHtml" />
</template>
