import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(webDir, "..");
const outHtmlPath = path.join(repoRoot, "src", "home_app", "mcp_app_shell.html");

// Trim 50+ unused Zod v4 localization packs while preserving English defaults.
const trimUnusedZodLocales = {
  name: "trim-unused-zod-locales",
  setup(build) {
    build.onResolve({ filter: /^\.\.\/locales\/index\.js$/ }, (args) => {
      if (args.importer.includes(`${path.sep}zod${path.sep}v4`) || args.importer.includes("/zod/v4")) {
        return { path: "zod-locales-en", namespace: "virtual" };
      }
      return undefined;
    });
    build.onLoad({ filter: /^zod-locales-en$/, namespace: "virtual" }, () => ({
      contents: 'export { default as en } from "./node_modules/zod/v4/locales/en.js";',
      loader: "js",
      resolveDir: webDir,
    }));
  },
};

const result = await esbuild.build({
  entryPoints: ["mcp-app/shell.ts"],
  absWorkingDir: webDir,
  bundle: true,
  format: "iife",
  minify: true,
  write: false,
  target: ["es2020"],
  platform: "browser",
  plugins: [trimUnusedZodLocales],
});

const bundledJs = result.outputFiles[0]?.text;
if (!bundledJs) {
  throw new Error("esbuild produced empty output for mcp-app/shell.ts");
}

// Escape any literal closing script tags inside bundled dependencies.
const safeJs = bundledJs.replace(/<\/script/gi, "<\\/script");

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Home</title>
  <style>
    *, *::before, *::after {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      min-height: 100vh;
      overflow: hidden;
      background: #FAFAF8;
      color: #1C1917;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    #studio-frame {
      position: fixed;
      inset: 0;
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
      background: #FAFAF8;
    }
    #offline-overlay {
      position: fixed;
      inset: 0;
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: rgba(250, 250, 248, 0.96);
    }
    #offline-overlay[hidden] {
      display: none;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: #FFFFFF;
      border: 1px solid #E7E5E0;
      border-radius: 18px;
      padding: 28px 26px 24px;
      box-shadow: 0 12px 32px rgba(28, 25, 23, 0.06), 0 1px 3px rgba(28, 25, 23, 0.04);
      text-align: left;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 14px;
    }
    .brand svg {
      width: 36px;
      height: 36px;
      flex-shrink: 0;
      border-radius: 9px;
    }
    .brand-title {
      font-size: 16px;
      font-weight: 600;
      letter-spacing: -0.015em;
      color: #1C1917;
      margin: 0;
    }
    .brand-sub {
      font-size: 12px;
      color: #78716C;
      margin: 2px 0 0;
    }
    .desc {
      font-size: 13.5px;
      line-height: 1.55;
      color: #57534E;
      margin: 0 0 16px;
    }
    .cmd-box {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      background: #F5F4F0;
      border: 1px solid #E7E5E0;
      border-radius: 10px;
      padding: 10px 12px;
      margin-bottom: 14px;
    }
    .cmd-box code {
      font-family: ui-monospace, "SF Mono", Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
      color: #1E3A5F;
      user-select: all;
    }
    .copy-btn {
      appearance: none;
      border: 1px solid #DDDAD2;
      background: #FFFFFF;
      color: #44403C;
      font-size: 12px;
      font-weight: 500;
      border-radius: 7px;
      padding: 5px 10px;
      cursor: pointer;
      transition: background 120ms ease, border-color 120ms ease;
    }
    .copy-btn:hover {
      background: #FAFAF8;
      border-color: #C7C3B8;
    }
    .hint {
      font-size: 12px;
      color: #78716C;
      margin: 0 0 18px;
    }
    .hint code {
      font-family: ui-monospace, "SF Mono", Menlo, monospace;
      color: #44403C;
    }
    .actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .retry-btn {
      appearance: none;
      border: 0;
      background: #0D9488;
      color: #FFFFFF;
      font-size: 13px;
      font-weight: 600;
      border-radius: 9px;
      padding: 9px 18px;
      cursor: pointer;
      transition: background 120ms ease, opacity 120ms ease;
    }
    .retry-btn:hover {
      background: #0F766E;
    }
    .retry-btn:disabled {
      opacity: 0.65;
      cursor: default;
    }
    .status {
      font-size: 12px;
      line-height: 1.45;
      color: #B45309;
      margin: 12px 0 0;
      min-height: 16px;
    }
  </style>
</head>
<body>
  <iframe
    id="studio-frame"
    src="http://127.0.0.1:3000/"
    allow="clipboard-read; clipboard-write"
    title="Home"
  ></iframe>

  <div id="offline-overlay" hidden role="status" aria-live="polite">
    <div class="card">
      <div class="brand">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" aria-hidden="true">
          <rect width="128" height="128" rx="28" fill="#1E3A5F"/>
          <circle cx="64" cy="64" r="38" fill="none" stroke="#0D9488" stroke-width="6"/>
          <circle cx="64" cy="64" r="10" fill="#D95F38"/>
          <circle cx="38" cy="40" r="6" fill="#FAFAF8"/>
          <circle cx="92" cy="44" r="6" fill="#FAFAF8"/>
          <circle cx="88" cy="88" r="6" fill="#FAFAF8"/>
          <line x1="64" y1="64" x2="38" y2="40" stroke="#99F6E4" stroke-width="2.5"/>
          <line x1="64" y1="64" x2="92" y2="44" stroke="#99F6E4" stroke-width="2.5"/>
          <line x1="64" y1="64" x2="88" y2="88" stroke="#99F6E4" stroke-width="2.5"/>
        </svg>
        <div>
          <h1 class="brand-title">Home is offline</h1>
          <p class="brand-sub">Waiting for local API on 127.0.0.1:8768</p>
        </div>
      </div>
      <p class="desc">
        Start the local Home workspace in your terminal to open your dashboard, papers, journal, body metrics, and interactive visuals here.
      </p>
      <div class="cmd-box">
        <code>home</code>
        <button id="copy-cmd-btn" class="copy-btn" type="button">Copy</button>
      </div>
      <p class="hint">Or try the bundled workspace with <code>home --demo</code>.</p>
      <div class="actions">
        <button id="retry-btn" class="retry-btn" type="button">Retry</button>
      </div>
      <p id="offline-status" class="status"></p>
    </div>
  </div>

  <script>${safeJs}</script>
</body>
</html>
`;

fs.mkdirSync(path.dirname(outHtmlPath), { recursive: true });
fs.writeFileSync(outHtmlPath, html, "utf-8");

const bytes = Buffer.byteLength(html, "utf-8");
const kb = (bytes / 1024).toFixed(1);
console.log(`Built ${outHtmlPath} (${bytes} bytes / ${kb} KB)`);
if (bytes > 10 * 1024 * 1024) {
  throw new Error(`MCP App bundle (${kb} KB) exceeds 10 MiB Antigravity resource limit.`);
}
