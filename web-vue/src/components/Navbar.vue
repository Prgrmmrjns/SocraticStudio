<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import { BookOpen, GraduationCap, Network, RefreshCw } from "lucide-vue-next";
import { fetchSynapticPulse, type SynapticPulseResponse } from "@/lib/studioApi";

const route = useRoute();
const pulse = ref<SynapticPulseResponse | null>(null);

async function loadPulse() {
  try {
    pulse.value = await fetchSynapticPulse();
  } catch {
    // Ignore transient offline errors
  }
}

onMounted(() => {
  void loadPulse();
});

const tabs = computed(() => [
  {
    key: "reads",
    label: "Reads",
    to: "/",
    active: route.path === "/" || route.path.startsWith("/reads") || route.path.startsWith("/paper"),
    icon: BookOpen,
  },
  {
    key: "graph",
    label: "Graph",
    to: "/graph",
    active: route.path.startsWith("/graph"),
    icon: Network,
  },
  {
    key: "quiz",
    label: "Quiz",
    to: "/quiz",
    active: route.path.startsWith("/quiz"),
    icon: GraduationCap,
  },
]);

function reloadPanel() {
  window.location.reload();
}
</script>

<template>
  <header class="sticky top-0 z-30 border-b border-[#E2E8F0]/80 bg-white/90 backdrop-blur-md">
    <div class="mx-auto flex h-12 max-w-[1600px] items-center justify-between gap-3 px-3.5 sm:px-5">
      <RouterLink to="/" class="flex shrink-0 items-center gap-2">
        <img src="/icon.svg" alt="Socratic Studio" class="h-7 w-7 rounded-lg shadow-sm" />
        <span class="font-serif-editorial hidden text-sm font-semibold tracking-tight text-[#0F172A] min-[440px]:inline">
          Socratic Studio
        </span>
        <span class="rounded-full bg-[#ECFDF5] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#047857]">
          Vue
        </span>
      </RouterLink>

      <nav class="flex items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9]/85 p-0.5">
        <RouterLink
          v-for="tab in tabs"
          :key="tab.key"
          :to="tab.to"
          :class="[
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition',
            tab.active ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B] hover:text-[#0F172A]',
          ]"
        >
          <component :is="tab.icon" class="h-3.5 w-3.5 shrink-0" />
          <span>{{ tab.label }}</span>
          <span
            v-if="tab.key === 'graph' && pulse && pulse.tone !== 'slate'"
            :class="['h-1.5 w-1.5 rounded-full', pulse.tone === 'teal' ? 'bg-[#0D9488]' : 'bg-[#D97706]']"
          />
          <span
            v-if="tab.key === 'quiz' && pulse && pulse.due_cards > 0"
            class="rounded-full bg-[#FEF3C7] px-1.5 text-[9.5px] font-semibold text-[#B45309]"
          >
            {{ pulse.due_cards }}
          </span>
        </RouterLink>
      </nav>

      <button
        type="button"
        @click="reloadPanel"
        title="Reload Socratic Studio panel only"
        class="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#475569] transition hover:bg-slate-50 hover:text-[#0D9488]"
      >
        <RefreshCw class="h-3.5 w-3.5" />
      </button>
    </div>
  </header>
</template>
