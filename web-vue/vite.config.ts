import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

const apiPort = process.env.SOCRATIC_API_PORT || "8769";
const webPort = Number(process.env.PORT || "3001");

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: "127.0.0.1",
    port: webPort,
    proxy: {
      "/api/studio": {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/studio/, "/api"),
      },
      "/ws": {
        target: `ws://127.0.0.1:${apiPort}`,
        ws: true,
      },
    },
  },
  preview: {
    host: "127.0.0.1",
    port: webPort,
    proxy: {
      "/api/studio": {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/studio/, "/api"),
      },
      "/ws": {
        target: `ws://127.0.0.1:${apiPort}`,
        ws: true,
      },
    },
  },
});
