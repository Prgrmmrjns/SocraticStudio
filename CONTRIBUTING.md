# Contributing to Home

Thanks for helping build **Home** — an open, local-first modular Life & Research OS for Google Antigravity, Claude Code, and Cursor.

## Local Development Setup

Requires **Python ≥ 3.11** and **Node.js ≥ 18** (20+ recommended).

```bash
git clone https://github.com/Prgrmmrjns/Home.git
cd Home

# One-command setup (creates .venv, installs home-app[dev], builds Next.js UI)
./scripts/setup.sh
```

Or set up backend and frontend manually:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"

cd web && npm install && cd ..
```

Run backend and frontend with hot reload during development:

```bash
# Terminal 1: FastAPI backend on 127.0.0.1:8768
home --demo --backend-only

# Terminal 2: Next.js dev server with HMR on 127.0.0.1:3000
cd web && npm run dev
```

Rebuild the bundled SEP-1865 MCP App shell whenever `web/mcp-app/shell.ts` changes:

```bash
node web/scripts/build_mcp_app.mjs
```

Test the full production launcher against the synthetic demo workspace:

```bash
cd web && npm run build && cd ..
home --demo
```

## Running Tests & Checks

Before opening a PR, verify both suites pass cleanly:

```bash
# Python backend, 16-tool MCP server, calendar/tasks/life APIs, FTS5 spatial indexer & vault safety
.venv/bin/pytest

# Next.js TypeScript typecheck & production build
cd web && npm run build
```

## Design & Product Principles

Please keep PRs aligned with Home's core principles:

1. **Warm Light Mode, Apple-Minimal UI** — Use the calm paper-first palette (`#FAFAF8` canvas, `#FFFFFF` elevated surfaces, `#1E3A5F` deep navy, `#0D9488` teal, `#D95F38` coral, `#1E293B` slate ink). Avoid visual clutter, heavy drop shadows, or unnecessary chrome.
2. **Modular by Default (`Today · Reads · Journal · Body · Graph`)** — Life modules (`Journal`, `Body`, `Calendar & Tasks`) must stay independently toggleable in Settings so pure Research Mode remains clean and lightweight.
3. **Narrow-Pane Native (`520px` First)** — Every view (Today, Reads, PDF Reader, Visual Blackboard, Dependency Trees, Sketch Modal, Pins & Sync, Journal, Body, Graph) must remain crisp and overflow-free at both desktop (`1440×900`) and Antigravity side-pane (`520×850`) widths.
4. **€0 Extra API Cost** — Never require extra paid API keys, cloud accounts, or external model wrappers for core workflows. All LLM reasoning flows through the user's host agent over local stdio MCP (`home-mcp`).
5. **Zero Gamification & Zero Sycophancy** — No points, XP, scores, day ratings, streaks, badges, or leaderboards anywhere in the UI, prompts, or skills.
6. **Local-First & Privacy-Safe** — All workspace data stays in plain local Markdown + PDFs with diff-previewed writes. Machine-only secrets (such as private `.ics` feed URLs) belong exclusively in `~/.config/home/local_secrets.json` (`0600`), never inside a workspace or Git repository. Never commit personal paths, personal screenshots/photos, local vault files, tokens, or API keys.

## Pull Requests

- Keep PRs focused and include tests for new API endpoints, MCP tools, or workspace operations.
- For UI changes, verify both `1440×900` desktop and `520×850` narrow side-pane layouts with zero console errors and zero horizontal overflow.
- Keep `docs/assets/` strictly limited to synthetic `demo_workspace` visuals.
