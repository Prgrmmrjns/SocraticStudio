<script setup lang="ts">
import Navbar from "./components/Navbar.vue";
</script>

<template>
  <div class="flex min-h-screen flex-col bg-[#FAFAF8] text-[#0F172A]">
    <Navbar />
    <main class="min-h-0 flex-1">
      <RouterView />
    </main>
  </div>
</template>
