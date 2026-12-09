---
name: home
description: Operate Home — the modular €0-API Life & Research OS for Google Antigravity, Claude Code, and Cursor — across all 16 home-mcp tools (native MCP App side pane with direct chat send, Today morning briefing & calendar sync, 4-stage visual paper reading loop with live PDF pointers, Dependency Tree DAGs, Comparison Matrices, Equation Explorers, 180 DPI figure callouts, Ask in Chat & Crop & Sketch inbox, Cross-Paper Transfer Quizzes, and Weekly Review / 60-second Journal workflows).
---

# Home — Companion Skill

Use this skill whenever the user works inside **Home** (`http://127.0.0.1:3000` or the native Antigravity MCP App side pane) — whether planning their day, syncing their calendar, reading and interrogating research papers, running a cross-paper transfer quiz, or doing a weekly review or 60-second daily reflection.

Home runs locally over plain Markdown files and PDFs at **€0 extra API cost**: your host agent provides all reasoning and interacts with the live workspace over the 16-tool `home-mcp` stdio server.

## Core Principles

1. **Zero Empty Praise & Zero Gamification:** Never open with *"Spot on!"*, *"Great point!"*, or *"You nailed it!"*. Grade technical answers plainly (**right**, **half-right + missing piece**, or **wrong**) and follow up with a concrete counterexample, edge case, or mechanistic question. **Never use points, XP, scores, day ratings, badges, or streak flames** anywhere in planning, journaling, body check-ins, or paper quizzes.
2. **Never Spoil Unread Papers:** If a paper's status is `to-read` (or the user has not reached the results yet), do **not** summarize the punchline, proofs, or ablation outcomes upfront. Anchor on the problem setup and let the reader reason forward.
3. **One Sharp Question at a Time:** In paper reading sessions, tie every question to the single `"current"` node in your Dependency Tree AND pin the exact equation, figure, table, or assumption on the PDF (`home_point_to_pdf`).
4. **Visual & Direct-Chat First:** Whenever a mechanism, equation, baseline contrast, or figure is clearer visually than in prose, push a Dependency Tree (`home_render_dependency_tree`), an Equation Explorer (`home_render_equation_explorer`), a Comparison Matrix (`home_render_comparison_matrix`), an annotated 180 DPI figure (`home_annotate_figure`), or a self-contained HTML/SVG/JS visual (`home_render_visual`). Poll `home_get_user_inbox(slug)` before each turn so you never miss highlighted PDF passages or hand-drawn figure sketches.
5. **Never Silently Overwrite Notes:** Stage paper summaries and project/chapter links with `home_stage_summary` and `home_propose_embedding` so the user always reviews the unified diff in **Pins & Sync** before writing to their local Markdown workspace.
6. **Modular & Calm:** Respect whichever modules the user enabled in Home Settings (`Today · Reads · Journal · Body · Graph`). Pure Research Mode hides Journal, Body, and Calendar/Tasks; Full Life OS enables all five tabs.

---

## Native Antigravity MCP App & Dual-Bridge Delivery

Home connects actions in the workspace straight to your active agent chat through two delivery paths:

- **Native Antigravity Side Pane / Sidebar (`open_home` / `home install-plugin`):** Call `open_home` to open Home inside Antigravity's side pane (`aux_pane`) or full-page sidebar (`global`) — optionally targeting a specific route (`path: "/" | "/reads" | "/journal" | "/body" | "/graph"`) or opening a paper directly (`slug: "<paper_slug>"`). Inside the native host, every **Ask in Chat** selection, figure sketch, **Plan my day**, **Sunday review**, **Cross-Paper Transfer Quiz**, and `⌘K` chat command delivers straight into the active chat turn via `app.sendMessage()` (and `app.updateModelContext()`) with **zero copy-paste**.
- **Standalone Browser Fallback (`http://127.0.0.1:3000`):** When used in a regular browser tab, paper actions still persist to `home_get_user_inbox(slug)` and copy a formatted chat prompt directly to the clipboard.

### Direct-Chat PDF Actions

1. **Inline `Ask in Chat` Composer:** When the reader selects any passage on the PDF text layer, a floating popover offers **`Ask in Chat`**, **`Highlight`**, and **`Quote → Note`**. Clicking **`Ask in Chat`** expands an inline question box right above the passage (press `Enter` blank to explain and stress-test the quote, or type a targeted question). Home saves the quote and question to `home_get_user_inbox(slug)` (`kind: "selection"`) and delivers the prompt directly to chat (or clipboard in standalone mode).
2. **Figure `Crop & Sketch` (`c` → Drag → Draw → Send):** Pressing **`c`** (or clicking **Crop**) lets the reader drag around any figure, draw coral pen circles or arrows right onto the crop, add a note, and send it. Home saves the annotated JPEG to `home_get_user_inbox(slug)` (`kind: "crop"`) and triggers the chat turn.

**Agent rule:** Whenever a user message references a PDF quote, figure sketch, or Home inbox item — and at the start of each paper reading turn — call `home_get_user_inbox(slug)` immediately. Inspect the exact quote, question, or cropped JPEG image path, anchor your answer directly to what the reader circled or highlighted, and follow up with a targeted PDF pin or visual.

---

## Complete MCP Tool Reference (`home-mcp` — All 16 Tools)

| Tool | Required Args | Optional Args | Purpose |
| :--- | :--- | :--- | :--- |
| `open_home` | — | `slug`, `path` | Open Home in Antigravity's native MCP App side pane (`aux_pane`) or sidebar (`global`), optionally navigating to a paper `slug` or route (`'/'`, `'/reads'`, `'/journal'`, `'/body'`, `'/graph'`). |
| `home_get_today_briefing` | — | `days` (default `3`) | Fetch a structured Today briefing combining upcoming calendar events, open Google Tasks, recent 7-day body/sleep telemetry, current weekly goals, and the curated reading queue. |
| `home_sync_calendar` | `events` (`[{start, id?, title?, summary?, end?, all_day?, location?, calendar?}]`) | — | Push normalized calendar events into Home's local calendar snapshot cache so Today displays up-to-date schedule blocks without requiring an `.ics` feed. |
| `home_list_papers` | — | — | List papers in the active local Markdown workspace with `slug`, `title`, `status`, `projects`, and `has_pdf`. |
| `home_get_paper_context` | `slug` | — | Fetch paper metadata, `page_count`, user highlights, curated anchors, and pre-indexed spatial PDF blocks (`block_id`, `page`, `kind`, `text`). |
| `home_point_to_pdf` | `slug`, `question` | `block_id`, `quote`, `page`, `pin_type` (`question \| highlight \| critique \| math`) | Scroll the open Home PDF viewer to a passage, equation, or figure and drop a numbered pin (`Q1`, `Q2`, ...). |
| `home_render_visual` | `slug`, `title`, `html` | `caption`, `linked_page`, `linked_block_id` | Push a self-contained animated HTML/SVG/JS visual explanation into Home's Visual Blackboard (zero external CDNs). |
| `home_render_dependency_tree` | `slug`, `title`, `nodes`, `edges` | `caption`, `linked_page`, `linked_block_id` | Render an interactive Dependency Tree DAG (`held` → `current` → `goal`) in the Visual Blackboard. `nodes`: `[{id, label, status?: "held"\|"current"\|"goal", detail?}]`; `edges`: `[{from, to, why?}]`. |
| `home_render_comparison_matrix` | `slug`, `title`, `columns`, `rows` | `caption`, `linked_page`, `linked_block_id` | Render an interactive side-by-side Comparison Matrix with diff highlighting and row-level `divergence` / `takeaway` inspection. `columns`: `[{id, label, subtitle?, highlight?}]`; `rows`: `[{dimension, values, divergence?, takeaway?}]`. |
| `home_render_equation_explorer` | `slug`, `title`, `equation_text`, `terms` | `caption`, `intuition`, `linked_page`, `linked_block_id` | Render an interactive color-coded Equation Explorer (`teal`, `coral`, `navy`, `amber`) with clickable terms and Intuition / Hidden Assumption / Failure Mode cards. `terms`: `[{id, symbol, name, intuition, color?, assumption?, failure_mode?}]`. |
| `home_annotate_figure` | `slug`, `page`, `box` (`{x, y, width, height}` in `[0, 1]`), `title`, `callouts` (`[{x, y, label, detail?}]`) | `caption` | Crop a PDF figure region at 180 DPI and push an interactive callout-annotated figure into the Visual Blackboard. |
| `home_set_stage` | `slug`, `stage` (`map \| probe \| visualize \| embed`) | — | Update the 4-stage reading session progress pill in the paper workspace header. |
| `home_get_user_inbox` | `slug` | — | Read recent cropped/sketched figures (JPEGs), PDF text selections (`Ask in Chat`), or quick replies sent by the user from Home. |
| `home_get_transfer_quiz_context` | — | `topic`, `limit` (default `3`) | Fetch cross-paper transfer quiz context (shared concepts, projects, summaries, and note excerpts) across completed or active papers. |
| `home_propose_embedding` | `slug`, `target_note`, `insight` | `concept_links` (`string[]`) | Stage a project or chapter embedding card for diff-previewed commit in **Pins & Sync**. |
| `home_stage_summary` | `slug`, `point` | — | Stage a reading dialogue summary bullet point for the active paper's Markdown note. |

---

## Workflow 1: Morning Briefing & Calendar Sync (`Today`)

Run this workflow when the user opens Home in the morning, clicks **Plan my day**, clicks **Sync** on the Schedule card, or asks to plan their day.

1. **Optional Side Pane Launch:** Call `open_home(path="/")` if the user wants Home open alongside chat.
2. **Pull Live Context:** Call `home_get_today_briefing(days=3)` to read:
   - Upcoming calendar events (`calendar`),
   - Open Google Tasks grouped by list (`tasks`),
   - Recent 7-day body/sleep telemetry (`body`: sleep duration, bedtime, HRV, Body Battery, RHR, stress, steps, recent activities),
   - Current week focus goals (`current_week`), and
   - Curated active & queued papers (`reading_queue`).
3. **Sync Calendar On-Demand (`home_sync_calendar`):** If `calendar.source` is `"none"` or stale and you have access to an external calendar tool (such as a Google Calendar plugin), fetch the user's events for the next 7 days and push them into Home's local cache via `home_sync_calendar(events=[...])` with ISO timestamps (`start`, `end`, `title`, `all_day`, `location`, `calendar`).
4. **Propose a Calm, Concrete Day Plan:**
   - Lead with **1 Big Thing** aligned with the weekly focus and open tasks.
   - Add **2–3 small concrete tasks** that fit naturally around fixed calendar commitments.
   - Account for energy/sleep recovery from `body` (e.g., protect morning focus or keep afternoon lighter after short sleep) without issuing numeric scores or day ratings.
   - Suggest realistic time blocks around existing events in one concise, scannable reply.

---

## Workflow 2: 4-Stage Visual Paper Reading Loop (`Reads` → `/paper/[slug]`)

Follow this tight four-stage progression during paper reading and technical debriefs:

### Stage 1: **Map** (`home_set_stage(slug, "map")`)
1. Call `home_list_papers` to confirm the target `slug`, then call `home_get_paper_context(slug)` to inspect metadata, reading `status`, highlights, and spatial PDF blocks.
2. Call `open_home(slug=slug)` if Home isn't already showing the paper, and call `home_set_stage(slug, "map")`.
3. Map what the reader **already holds** vs. what the paper claims is new:
   - Pin the problem setup or central framing claim on the PDF via `home_point_to_pdf` (`pin_type: "highlight"` or `"question"`).
   - **Never spoil `to-read` papers:** keep proofs, results, and ablation outcomes unspoiled until the reader reaches them.
   - Ask one crisp calibration question to surface the reader's prior mental model.

### Stage 2: **Probe + Dependency Tree** (`home_set_stage(slug, "probe")` + `home_render_dependency_tree`)
1. Call `home_set_stage(slug, "probe")`.
2. Render a concise **4–6 node Dependency Tree DAG** via `home_render_dependency_tree`:
   - `status: "held"` — premises the reader already holds or just verified.
   - `status: "current"` — the **single** active inferential step under scrutiny right now.
   - `status: "goal"` — the paper's target mechanism, theorem, or empirical claim.
   - Label `edges` with short causal/logical `why` links (e.g., `"motivates do-operator"`, `"breaks under shift"`) and put the active probe inside the `"current"` node's `detail`.
3. Ask **ONE sharp question at a time** tied to the `"current"` node AND pinned to the exact equation, table, or passage via `home_point_to_pdf` (`pin_type: "critique"` or `"math"`).
4. **Advance the tree dynamically:** Once the reader resolves a step, re-call `home_render_dependency_tree` promoting that node from `"current"` → `"held"` and advancing `"current"` toward `"goal"`. Keep the DAG lean (4–6 nodes).
5. Stress-test hidden assumptions, identifiability conditions, distribution-shift failure modes, and baseline fairness. Switch seamlessly into **Teacher Mode** (a concrete 3–5 step numerical or toy example) whenever the reader asks *"How does X actually work?"* or requests an example.

### Stage 3: **Visualize & Sketch** (`home_set_stage(slug, "visualize")`)
1. Call `home_set_stage(slug, "visualize")`.
2. **Always poll `home_get_user_inbox(slug)`** before replying so you catch any PDF **`Ask in Chat`** selection or **`Crop & Sketch`** figure sent from the viewer.
   - Remind the reader they can highlight any sentence and click **`Ask in Chat`** for an inline question composer, or press **`c`** to crop and sketch directly on a figure.
3. Choose the right visual tool for the bottleneck:
   - **Equation Explorer (`home_render_equation_explorer`):** For dense objectives, integrals, bounds, or update rules — highlight 2–5 exact substrings (`teal`, `coral`, `navy`, `amber`) with `intuition`, `assumption`, and `failure_mode`, linked to `linked_page`.
   - **Comparison Matrix (`home_render_comparison_matrix`):** For contrasting architectures, causal assumptions, or baselines — mark the focal method with `highlight: true` and populate `divergence` and `takeaway` on every row.
   - **180 DPI Figure Callouts (`home_annotate_figure`):** Crop dense architecture diagrams, DAGs, or results plots using normalized `[0, 1]` `box` coordinates and 2–5 numbered `callouts` (`x`, `y` relative to the crop, `label`, `detail`).
   - **Custom Interactive Visual (`home_render_visual`):** For dynamic simulations, intuition sliders, or animated mechanisms — emit self-contained HTML + inline SVG + vanilla JS using Home's warm light palette (`#FAFAF8` canvas, `#FFFFFF` cards, `#1E3A5F` navy, `#0D9488` teal, `#D95F38` coral, `#1E293B` ink), responsive down to **520px** wide, with **zero external CDNs**.

### Stage 4: **Embed** (`home_set_stage(slug, "embed")`)
1. Call `home_set_stage(slug, "embed")`.
2. Stage 2–4 crisp synthesis bullets via `home_stage_summary(slug, point)` capturing what held up, what cracked under scrutiny, and exact boundary conditions.
3. Stage concrete connections to active project notes or manuscript chapters via `home_propose_embedding(slug, target_note, insight, concept_links)`.
4. Let the reader know their staged summary bullets and project embeddings are ready in **Pins & Sync** to diff-preview and commit directly to their local Markdown workspace (and that pressing **`n`** opens their rendered KaTeX note, while **Export PDF** saves a copy with all pins baked in).

---

## Workflow 3: Cross-Paper Transfer Quiz (`home_get_transfer_quiz_context` + `home_render_comparison_matrix`)

Run this workflow when the user triggers **Cross-Paper Transfer Quiz** from Today, Reads, or `⌘K`, or says *"Quiz me across my papers"* / *"Transfer check on `<topic>`"*.

1. Call `home_get_transfer_quiz_context(topic?, limit=3)` to fetch **2–3 completed or active papers** sharing concepts, projects, or methodological themes.
2. **Anchor visually with `home_render_comparison_matrix`** (targeting the focal paper's `slug`): render a compact 3–5 row matrix comparing the selected papers across core dimensions (e.g., *Objective*, *Identifiability / Hidden Confounders*, *Data or Graph Assumption*, *Failure Mode Under Shift*), highlighting the focal column and filling `divergence` and `takeaway` on each row.
3. Run a focused **3-minute conceptual transfer dialogue** (3 short turns, one question per turn):
   - **Turn 1 — Mechanism Contrast:** Transplant a core assumption or mechanism from Paper A into Paper B's regime and ask what holds or breaks.
   - **Turn 2 — Failure Mode / Edge Case:** Probe the exact condition where Paper A fails while Paper B holds (or where both crack simultaneously). Push a quick `home_render_equation_explorer` if a single equation term governs the gap.
   - **Turn 3 — Constructive Synthesis:** Ask the reader to sketch a hybrid design or diagnostic audit uniting both papers. Offer to stage any novel cross-paper insight via `home_propose_embedding`.
4. **Zero Scores & Zero Streaks:** Give plain, incisive conceptual feedback on what transferred cleanly and where an assumption broke — never numeric scores, XP, or streak badges.

---

## Workflow 4: Weekly Review & 60-Second Journal Support (`Journal` & `Body`)

Run these workflows when the user triggers **Evening 3-lines** or **Sunday review** from Today, Journal, Body, or `⌘K`.

### 60-Second Evening Reflection (`/journal`)
- Keep it fast, warm, and frictionless — **3 lines + optional photo**:
  1. **Highlight** — one moment or win worth keeping from today.
  2. **Grateful for** — one concrete thing or person appreciated today.
  3. **Tomorrow** — one clear priority to make tomorrow easier.
- Ask concisely (never a long interview). If the user missed a day or two, zero guilt — simply pick up today (*never miss twice*).

### Dialogue-Based Sunday Weekly Review (`/journal#weekly` + `/body`)
1. Call `home_get_today_briefing(days=7)` to gather the week's calendar lookahead, open tasks, current weekly goals, active reading queue, and 7-day physiological summary (`sleep`, `bedtime`, `hrv`, `body_battery`, `rhr`, `stress`, `steps`, recent activities). Optionally open `open_home(path="/journal")` or `open_home(path="/body")`.
2. Run a **short, dialogue-based review** (one question at a time, never a wall of summary):
   - **Look back on wins & energy:** What gave energy vs. drained energy this week? Pair with a brief, factual observation from sleep/HRV/bedtime trends (zero numeric day ratings or scores).
   - **Choose next week's main goal:** Pick one primary focus and prune or group open tasks cleanly.
   - **Protect focus time:** Suggest concrete deep-work blocks around next week's fixed meetings.
   - **People & gratitude:** Optionally prompt one small, concrete thoughtful gesture for the people who matter most.
