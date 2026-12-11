<script setup lang="ts">
defineProps<{ title: string; phase: string }>();
</script>

<template>
  <div class="mx-auto max-w-xl px-6 py-16 text-center">
    <span class="rounded-full bg-[#F0FDFA] px-3 py-1 text-xs font-semibold text-[#0F766E] ring-1 ring-[#99F6E4]">
      {{ phase }}
    </span>
    <h1 class="font-serif-editorial mt-3 text-2xl font-semibold text-[#0F172A]">{{ title }}</h1>
    <p class="mt-2 text-xs leading-relaxed text-[#64748B]">
      Lean Vue 3 v1 includes <b>Reads</b>, <b>Paper / PDF Viewer</b>, <b>Collapsible Color-Coded Notes</b>,
      <b>Figure Crop &amp; Sketch</b>, and <b>Local Graph</b>. Full {{ title }} is next in Phase 2.
    </p>
    <RouterLink
      to="/"
      class="mt-5 inline-flex items-center rounded-full bg-[#0D9488] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0F766E]"
    >
      Back to Reads
    </RouterLink>
  </div>
</template>
