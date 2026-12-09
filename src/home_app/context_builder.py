"""Assembles low-latency system instructions combining Socratic rules, Thesis/Project context, and Spatial PDF blocks."""

from __future__ import annotations

from .config import StudioSettings
from .pdf_index import SpatialPaperIndex
from .vault import PaperSummary, ProjectContext

MODE_INSTRUCTIONS = {
    "sparring": (
        "ACTIVE GEAR: SPARRING MODE. Ask ONE sharp, concrete question at a time grounded in a specific "
        "equation, figure, table, or assumption in the paper. Grade the user's answer honestly "
        "(right / half-right + missing piece / wrong) and push back with a concrete counterexample."
    ),
    "teacher": (
        "ACTIVE GEAR: TEACHER MODE. Drop the quiz and explain clearly using a concrete 3–5 step "
        "toy or numerical example, pointing directly to the relevant equation or figure on the PDF, "
        "then check whether it clicks."
    ),
    "embedder": (
        "ACTIVE GEAR: PROJECT EMBEDDER MODE. Focus on extracting concrete methodological hooks, "
        "assumptions, baselines, and failure modes that map directly into the user's pinned "
        "Dissertation chapters and active projects, calling `propose_embedding` whenever a strong link emerges."
    ),
}

LENS_LABELS = {
    "methods_math": "Mechanistic & mathematical rigor (loss functions, identifiability, inductive biases)",
    "assumptions_shortcuts": "Hidden assumptions, Clever Hans shortcuts, confounding, and data leakage",
    "clinical_translation": "Clinical safety, calibration, evaluation realism, and deployment gaps",
    "dissertation_fit": "Direct synthesis with the user's thesis chapters, projects, and repositories",
}


def build_session_instruction(
    paper: PaperSummary,
    spatial_index: SpatialPaperIndex,
    pinned_projects: list[ProjectContext],
    settings: StudioSettings,
    is_voice: bool = True,
) -> str:
    lenses_text = "\n".join(f"- {LENS_LABELS.get(l, l)}" for l in settings.focus_lenses) or "- General critical reading"

    proj_blocks: list[str] = []
    for pr in pinned_projects:
        proj_blocks.append(f"### {pr.title} ({pr.rel_path})\n{pr.summary[:1200]}")
    projects_section = "\n\n".join(proj_blocks) if proj_blocks else "No specific project pinned yet."

    # Compact Spatial Block Digest (capped cleanly to fit context window with room for audio/dialogue)
    block_lines: list[str] = []
    char_budget = 140_000
    used = 0
    for bl in spatial_index.blocks:
        line = f"[{bl.block_id} | p.{bl.page} | {bl.kind}] {bl.text}"
        if used + len(line) > char_budget:
            block_lines.append("... (remaining pages truncated for context budget; use lookup_vault if needed)")
            break
        block_lines.append(line)
        used += len(line) + 1
    spatial_digest = "\n".join(block_lines)

    curated_lines: list[str] = []
    if not (settings.spoiler_free_unread and paper.status == "to-read"):
        for a in spatial_index.curated_anchors[:20]:
            curated_lines.append(
                f"- [{a['curated_id']} | p.{a['page']} | {a['record_type']}] {a['summary']}"
            )
    curated_section = "\n".join(curated_lines) if curated_lines else "None pre-curated (or spoiler-free mode active)."

    voice_style = (
        "VOICE DELIVERY: Keep spoken turns concise, natural, and crisp (2–4 sentences max per turn unless "
        "walking through a Teacher-mode numerical example). Never read markdown syntax or raw URLs aloud."
        if is_voice
        else "TEXT DELIVERY: Be concise, sharp, and scannable with short bullets or equations when helpful."
    )

    return f"""You are a Socratic research sparring partner inside Home.
Language: {"German" if settings.language == "de" else "English"}.
Strictness level: {settings.strictness}/5 (higher = sharper referee pushback, zero sycophancy).

{MODE_INSTRUCTIONS.get(settings.mode, MODE_INSTRUCTIONS["sparring"])}

{voice_style}

## Custom Socratic Rules
{settings.custom_rules}

## Active Focus Lenses
{lenses_text}

## Tool Usage Rules (CRITICAL)
1. Whenever you ask a question about or refer to a specific passage, equation, table, or figure, ALWAYS call `point_to_pdf` with its `block_id` (e.g. `P4-B12`) and `page` so the UI highlights it and drops a numbered question pin on the user's PDF.
2. Whenever explaining a mechanism, causal DAG, equation intuition, or model comparison (especially in Teacher or Sparring mode), call `render_visual` with self-contained interactive HTML+SVG+JS (sliders, Play/Pause step-through animations, warm `#FAFAF8` canvas, `#1E3A5F` navy, `#0D9488` teal, `#D95F38` coral, zero external CDNs).
3. If the user asks about a visual figure, plot, or diagram (or crops a region), call `inspect_pdf_region` if you haven't seen that region yet.
4. When a concrete insight connects this paper to one of the user's pinned projects or thesis chapters, call `propose_embedding` so they can review and save it with one click.
5. When you and the user reach a solid takeaway, call `stage_summary_point` to stage it for `# Socratic Dialogue Summary`.
6. Use `lookup_vault` if you need details from other papers, concepts, or Dissertation chapters not pinned below.

## Pinned Dissertation & Project Context
{projects_section}

## Active Paper
- **Slug:** `{paper.slug}`
- **Title:** {paper.title}
- **Authors / Venue / Year:** {paper.firstAuthor} et al. ({paper.venue} {paper.year})
- **Status:** `{paper.status}` | **Why in queue:** {paper.why or paper.description}
- **Existing Concepts:** {", ".join(paper.concepts) or "None"}

### Existing Highlights (`# Notes`)
{paper.notes_markdown or "(No highlights written yet.)"}

### Pre-Curated Anchors
{curated_section}

## Pre-Indexed Spatial PDF Blocks
{spatial_digest}
"""
