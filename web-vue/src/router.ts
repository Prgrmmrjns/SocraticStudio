import { createRouter, createWebHistory } from "vue-router";
import ReadsView from "./views/ReadsView.vue";
import PaperView from "./views/PaperView.vue";
import GraphView from "./views/GraphView.vue";
import QuizView from "./views/QuizView.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "home", component: ReadsView },
    { path: "/reads", name: "reads", component: ReadsView },
    { path: "/paper/:slug", name: "paper", component: PaperView, props: true },
    { path: "/graph", name: "graph", component: GraphView },
    { path: "/quiz", name: "quiz", component: QuizView },
  ],
});
