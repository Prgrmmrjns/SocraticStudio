# Socratic Studio

**The local-first €0-API research reading, synaptic knowledge graph, FSRS spaced-repetition, and cross-paper synthesis workspace for Google Antigravity, Claude Code & Cursor.**

[![License: MIT](https://img.shields.io/badge/License-MIT-0D9488.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-1E3A5F.svg)](pyproject.toml)
[![Next.js 15](https://img.shields.io/badge/Next.js-15-1E3A5F.svg)](web/package.json)
[![MCP Native](https://img.shields.io/badge/MCP-13%20Tools-D95F38.svg)](#mcp--antigravity-plugin-setup)

<p align="center">
  <img src="docs/assets/home-dependency-tree.png" width="100%" alt="Socratic Studio paper workspace showing live PDF pointers and interactive visuals alongside Markdown notes" />
</p>

Most AI reading tools trap papers inside ephemeral chat threads while your notes decay in disconnected folders. **Socratic Studio** connects live PDF reading, Notion-style Markdown notes, a **Hebbian synaptic knowledge graph**, **FSRS-4.5 spaced-repetition flashcards**, and **automated cross-paper synthesis matrices** on top of your plain local `.md` vault — running in your browser or docked natively inside **Google Antigravity's MCP App side pane & sidebar** (`socratic-studio install-plugin`) at **€0 extra API cost**.

---

## Core Capabilities

- **Reads — Split PDF + Local Graph + Live Notion-Style Notes (`/reads` · `/paper/[slug]`)**
  - Always-visible draggable split between the **PDF viewer** (with live MCP pointers & figure crops) and the right panel, which splits vertically into an **Upper Local Paper Graph** (live-expanding as you link concepts) and **Lower Notes**.
  - **4-stage reading workflow** (`To-Read · Reading · Socratic Dialogue · Done`) persisted straight to YAML frontmatter. Plain direct answers while `Reading`; Socratic probing and 1-click concept linking during `Socratic Dialogue`.
  - **Intent-tagged `Quote → Note`** (`Comment`, `Question`, `Project Idea`, `Critique`) with auto-saving `LiveMarkdownEditor`, 1-click hover delete, `Shift+click` multi-select bulk remove, KaTeX math rendering, inline interactive visuals, and clean Obsidian callout rendering.
  - Multi-facet Reads filters by **Area**, **Year**, **Venue**, **Concepts**, and **Tags**, plus `⌘K` SQLite **FTS5** instant search across PDFs and notes.

- **Synaptic Knowledge Graph + Multi-Select Synthesis (`/graph`)**
  - Full-bleed `d3-force` canvas (`Global` & `Local` modes, hover spotlight, progressive label fade, inline Note inspector & editor).
  - **Hebbian Synaptic Plasticity**: Quiz mastery, FSRS reviews, Socratic concept confirmations, `[[wikilink]]` quotes, and `Done` transitions strengthen graph edges (`LTP`) with 45-day Ebbinghaus decay — rendered in 3 visual tiers from faint slate to thick glowing teal.
  - Warm amber dashed halos highlight nodes with **FSRS cards due** for retrieval.
  - **`Shift+click` (or `⌘+click`) Multi-Select**: Pick any 2–8 nodes to open the floating bar with **Synthesize Matrix** (writes/updates a non-destructive Markdown matrix in `Wiki/Concepts/<Cluster> Synthesis.md`) and **Compare in Chat**.

- **Quiz & FSRS-4.5 Spaced Repetition (`/quiz`)**
  - **FSRS Review Deck**: Zero-dependency **FSRS-4.5** scheduler (`Again` / `Hard` / `Good` / `Easy`) with KaTeX math cards, keyboard shortcuts (`Space` to reveal, `1–4` to rate), and direct synaptic edge reinforcement on every rating.
  - **Auto-Proposed Cards**: Highlighting a PDF passage as a **Question** quote or finishing a Socratic debrief (`studio_propose_flashcards`) queues draft cards for 1-click accept/dismiss — zero manual card authoring.
  - **Chat Quiz & Grades**: Launch targeted oral/written quizzes across your full graph or selected nodes in Chat, with grades and improvement notes persisted via `studio_record_quiz_result`.

- **Automated Cross-Paper Synthesis Matrices**
  - Moving any paper to **Done** automatically refreshes its linked cluster synthesis notes inside protected `<!-- synthesis-matrix:start -->...<!-- synthesis-matrix:end -->` markers — your own prose outside the markers is never touched.
  - Trigger on demand from `/graph`, via `studio_run_synthesis`, or on a weekly schedule.

---

## Architecture

```mermaid
flowchart LR
    Vault["Plain Markdown Vault + PDFs<br/>(Obsidian / Local Folder)"] <--> API["FastAPI Backend (:8769)<br/>vault · plasticity · fsrs · synthesis"]
    API <--> Web["Next.js 15 UI (:3001)<br/>Reads · Graph · Quiz"]
    API <--> MCP["stdio MCP Server<br/>(socratic-studio-mcp)"]
    MCP <--> Agent["Antigravity / Claude Code / Cursor<br/>(SEP-1865 MCP App + Direct Chat Bridge)"]
```

---

## Visual Showcase

*(Captured against the bundled synthetic `demo_workspace/` — zero personal vault data.)*

<p align="center">
  <img src="docs/assets/home-equation-explorer.png" width="49%" alt="Interactive Equation Explorer side-by-side with PDF viewer" />
  <img src="docs/assets/home-comparison-matrix.png" width="49%" alt="Interactive Side-by-Side Comparison Matrix" />
</p>

<p align="center">
  <img src="docs/assets/home-knowledge-graph.png" width="66%" alt="Full-bleed d3-force Knowledge Graph" />
  <img src="docs/assets/home-narrow-pane.png" width="32%" alt="Native 520px Antigravity side-pane layout" />
</p>

---

## 60-Second Quickstart

Requires **Python ≥ 3.11** and **Node.js ≥ 18** (20+ recommended).

```bash
git clone https://github.com/Prgrmmrjns/SocraticStudio.git
cd SocraticStudio

# 1. One-command setup: creates .venv, installs socratic-studio + dev tools, builds Next.js UI
./scripts/setup.sh

# 2. Launch with the bundled 15-node synthetic ML demo workspace (4 papers, 3 projects, 8 concepts)
source .venv/bin/activate
socratic-studio --demo
```

Open **[http://127.0.0.1:3001](http://127.0.0.1:3001)** (opened automatically unless `--no-browser` is passed).

### CLI Commands

```bash
socratic-studio --demo                           # Launch with the bundled synthetic demo workspace
socratic-studio --workspace ~/path/to/notes      # Point to your own local Markdown vault
socratic-studio --port 3001 --api-port 8769      # Custom web UI and FastAPI ports
socratic-studio --backend-only                   # Run only the FastAPI backend
socratic-studio --no-browser                     # Start without opening a browser tab

# Install as a native Google Antigravity MCP App plugin (side pane + sidebar)
socratic-studio install-plugin

# Print or merge MCP config for Antigravity, Claude Code, or Cursor
socratic-studio init-mcp --client antigravity          # antigravity | claude | cursor
socratic-studio init-mcp --client antigravity --write  # Safely merge into client MCP config
```

---

## MCP & Antigravity Plugin Setup

`socratic-studio-mcp` exposes **13 stdio MCP tools** so your coding agent can point to PDF regions, render inline visuals, record quiz grades, propose FSRS flashcards, and refresh cross-paper synthesis matrices:

| Tool | Purpose |
| :--- | :--- |
| `open_socratic_studio` | Open Socratic Studio in Antigravity's native side pane (`aux_pane`) or sidebar (`global`) |
| `studio_list_papers` | List papers, stages (`to-read`/`reading`/`socratic_dialogue`/`done`), tags, and linked concepts |
| `studio_get_paper_context` | Read paper metadata, notes, quotes, and local graph neighborhood |
| `studio_point_to_pdf` | Jump the live PDF viewer to an exact page/region with a callout |
| `studio_render_visual` | Render inline interactive diagrams/charts directly inside a paper's Notes |
| `studio_annotate_figure` | Extract and annotate a 180 DPI cropped PDF figure |
| `studio_set_stage` | Advance a paper's reading stage (auto-triggers synthesis on `done`) |
| `studio_get_user_inbox` | Read queued `Ask in Chat` selections and figure questions |
| `studio_propose_embedding` | Propose `[[wikilink]]` concept links to embed a paper into the Knowledge Graph |
| `studio_stage_summary` | Save a structured stage synthesis into the paper note |
| `studio_record_quiz_result` | Record chat quiz grades/feedback and trigger Hebbian synaptic LTP/LTD |
| `studio_propose_flashcards` | Queue draft FSRS-4.5 flashcards from Socratic debriefs |
| `studio_run_synthesis` | Generate or refresh a non-destructive Cross-Paper Synthesis Matrix note |

---

## Privacy & Local-First Guarantee

- **100% local files**: All paper notes, concept notes, synthesis matrices, and FSRS/plasticity state live in your local workspace (`.home_cache/` is gitignored).
- **Zero telemetry & €0 extra API calls**: Socratic Studio never phones home and requires no LLM API keys — it bridges directly into your existing Antigravity, Claude Code, or Cursor session via stdio MCP.
- **Non-destructive writes**: Protected `<!-- synthesis-matrix:start -->` and `<!-- science-graph:start -->` markers guarantee your hand-written prose is never overwritten.

## License

MIT — see [LICENSE](LICENSE). Built by [Jonas Wolber](https://jonaswolber.dev).
