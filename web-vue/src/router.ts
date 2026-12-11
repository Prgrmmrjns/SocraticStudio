import { createRouter, createWebHistory } from "vue-router";
import ReadsView from "./views/ReadsView.vue";
import PaperView from "./views/PaperView.vue";
import PlaceholderView from "./views/PlaceholderView.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "home", component: ReadsView },
    { path: "/reads", name: "reads", component: ReadsView },
    { path: "/paper/:slug", name: "paper", component: PaperView, props: true },
    { path: "/graph", name: "graph", component: PlaceholderView, props: { title: "Knowledge Graph", phase: "Phase 2" } },
    { path: "/quiz", name: "quiz", component: PlaceholderView, props: { title: "FSRS Deck & Quiz", phase: "Phase 2" } },
  ],
});
