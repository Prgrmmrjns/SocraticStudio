"""Automated Cross-Paper Synthesis & Comparison Matrix builder for Socratic Studio."""

from __future__ import annotations

import re
from datetime import date
from pathlib import Path
from typing import Any

from .vault import (
    _assert_safe_path,
    _dump_frontmatter,
    list_papers,
    parse_frontmatter,
    resolve_vault_dirs,
)

SYNTH_START = "<!-- synthesis-matrix:start -->"
SYNTH_END = "<!-- synthesis-matrix:end -->"


def _clean_cell(text: str, max_len: int = 160) -> str:
    s = re.sub(r"\s+", " ", (text or "").replace("|", "/")).strip()
    if len(s) > max_len:
        return s[: max_len - 1].rstrip() + "…"
    return s


def _extract_tagged_insights(body: str) -> dict[str, list[str]]:
    """Extract Question / Critique / Project Idea lines from a paper's Markdown notes."""
    out: dict[str, list[str]] = {"questions": [], "critiques": [], "ideas": []}
    for raw_line in body.splitlines():
        line = re.sub(r"^>\s*", "", raw_line).strip()
        if not line:
            continue
        m_q = re.match(r"^\*\*Question:\*\*\s*(.+)$", line, re.I)
        if m_q:
            out["questions"].append(m_q.group(1).strip())
            continue
        m_c = re.match(r"^\*\*Critique:\*\*\s*(.+)$", line, re.I)
        if m_c:
            out["critiques"].append(m_c.group(1).strip())
            continue
        m_p = re.match(r"^\*\*Project Idea(?:\s*\([^)]*\))?:\*\*\s*(.+)$", line, re.I)
        if m_p:
            out["ideas"].append(m_p.group(1).strip())
    return out


def _sanitize_filename(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', " ", (name or "").strip())
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned or "Cross-Paper"


def list_synthesis_clusters(vault_path: str | Path) -> list[dict[str, Any]]:
    """List Project clusters with their active/completed papers and existing Synthesis Matrix status."""
    vault = Path(vault_path).resolve()
    dirs = resolve_vault_dirs(vault)
    concepts_dir = dirs["concepts"]
    papers = list_papers(vault)

    by_project: dict[str, list[Any]] = {}
    for p in papers:
        for proj in p.projects:
            clean_p = proj.strip()
            if clean_p:
                by_project.setdefault(clean_p, []).append(p)

    clusters: list[dict[str, Any]] = []
    for proj_name, plist in sorted(by_project.items(), key=lambda kv: (-len(kv[1]), kv[0].lower())):
        done_or_active = [p for p in plist if p.status in ("done", "socratic", "reading")]
        fname = f"{_sanitize_filename(proj_name)} Synthesis.md"
        synth_path = concepts_dir / fname
        rel_path = synth_path.relative_to(vault).as_posix() if synth_path.exists() else None
        clusters.append(
            {
                "cluster": proj_name,
                "total_papers": len(plist),
                "active_or_done": len(done_or_active),
                "exists": synth_path.exists(),
                "rel_path": rel_path,
                "paper_slugs": [p.slug for p in done_or_active] or [p.slug for p in plist[:8]],
            }
        )
    return clusters


def build_and_write_synthesis_matrix(
    vault_path: str | Path,
    *,
    cluster_name: str = "",
    paper_slugs: list[str] | None = None,
    include_to_read: bool = False,
) -> dict[str, Any]:
    """Generate or non-destructively update a Cross-Paper Synthesis Matrix Markdown note."""
    vault = Path(vault_path).resolve()
    dirs = resolve_vault_dirs(vault)
    concepts_dir = dirs["concepts"]
    concepts_dir.mkdir(parents=True, exist_ok=True)

    all_papers = list_papers(vault)
    by_slug = {p.slug: p for p in all_papers}

    selected = []
    if paper_slugs:
        for s in paper_slugs:
            if s in by_slug:
                selected.append(by_slug[s])
    elif cluster_name:
        cl_lc = cluster_name.strip().lower()
        for p in all_papers:
            in_proj = any(pr.lower() == cl_lc for pr in p.projects)
            in_concept = any(c.lower() == cl_lc for c in p.concepts)
            if not (in_proj or in_concept):
                continue
            if not include_to_read and p.status not in ("done", "socratic", "reading"):
                continue
            selected.append(p)
        # Fallback: include all papers in cluster if none are reading/done yet
        if not selected:
            for p in all_papers:
                if any(pr.lower() == cl_lc for pr in p.projects) or any(
                    c.lower() == cl_lc for c in p.concepts
                ):
                    selected.append(p)

    if not selected:
        raise ValueError("No matching papers found for synthesis matrix.")

    # Sort: done/socratic/reading first, then newest year
    status_rank = {"done": 0, "socratic": 1, "reading": 2, "to-read": 3}
    selected.sort(
        key=lambda p: (
            status_rank.get(p.status, 4),
            -(int(p.year) if str(p.year or "").isdigit() else 0),
            p.title.lower(),
        )
    )

    label = (cluster_name or "").strip()
    if not label:
        label = " × ".join(p.slug.split("-")[0].title() for p in selected[:3])
    note_title = f"{_sanitize_filename(label)} Synthesis"
    target = _assert_safe_path(vault, concepts_dir / f"{note_title}.md")
    rel_path = target.relative_to(vault).as_posix()

    # Build Markdown comparison table + extracted critiques/questions/ideas
    rows = [
        "| Paper | Year · Venue | Status | Core Mechanism / Focus | Linked Concepts |",
        "| :--- | :--- | :--- | :--- | :--- |",
    ]
    all_questions: list[str] = []
    all_critiques: list[str] = []
    all_ideas: list[str] = []
    shared_concepts: set[str] = set()

    for p in selected:
        yr_venue = " · ".join(x for x in (str(p.year or "").strip(), p.venue.strip()) if x) or "—"
        focus = _clean_cell(p.why or p.description or "—", max_len=140)
        c_links = ", ".join(f"[[{c}]]" for c in p.concepts[:4]) or "—"
        for c in p.concepts:
            shared_concepts.add(c)
        rows.append(f"| [[{p.slug}\\|{_clean_cell(p.title, 65)}]] | {yr_venue} | `{p.status}` | {focus} | {c_links} |")

        # Inspect note file for tagged critiques/questions/ideas
        if p.rel_path:
            try:
                raw = (vault / p.rel_path).read_text(encoding="utf-8")
                _, body = parse_frontmatter(raw)
                extracted = _extract_tagged_insights(body)
                for q in extracted["questions"]:
                    all_questions.append(f"- **[[{p.slug}]]:** {q}")
                for cr in extracted["critiques"]:
                    all_critiques.append(f"- **[[{p.slug}]]:** {cr}")
                for idea in extracted["ideas"]:
                    all_ideas.append(f"- **[[{p.slug}]]:** {idea}")
            except Exception:
                pass

    matrix_sections = [
        f"*Auto-updated {date.today().isoformat()} across {len(selected)} paper(s).*",
        "",
        "\n".join(rows),
    ]
    if all_critiques:
        matrix_sections.extend(["", "### Critiques & Gaps", "", "\n".join(all_critiques[:12])])
    if all_questions:
        matrix_sections.extend(["", "### Open Questions", "", "\n".join(all_questions[:12])])
    if all_ideas:
        matrix_sections.extend(["", "### Project Ideas", "", "\n".join(all_ideas[:12])])

    generated_block = f"{SYNTH_START}\n" + "\n".join(matrix_sections) + f"\n{SYNTH_END}"

    if target.exists():
        original = target.read_text(encoding="utf-8")
        meta, body = parse_frontmatter(original)
        meta["updated"] = date.today().isoformat()
        meta["papers"] = [f"[[{p.slug}]]" for p in selected]
        if SYNTH_START in body and SYNTH_END in body:
            new_body = re.sub(
                rf"{re.escape(SYNTH_START)}[\s\S]*?{re.escape(SYNTH_END)}",
                lambda _: generated_block,
                body,
                count=1,
            )
        else:
            new_body = f"\n{generated_block}\n\n{body.lstrip()}"
        updated = _dump_frontmatter(meta) + new_body
    else:
        meta = {
            "type": "Synthesis",
            "title": note_title,
            "created_via": "socratic-studio",
            "updated": date.today().isoformat(),
            "cluster": label,
            "papers": [f"[[{p.slug}]]" for p in selected],
            "concepts": [f"[[{c}]]" for c in sorted(shared_concepts)[:10]],
        }
        updated = (
            _dump_frontmatter(meta)
            + f"\n# {note_title}\n\n"
            + f"{generated_block}\n\n"
            + "## Synthesis & Contradictions\n\n"
            + "*Add cross-paper takeaways or ask Chat to synthesize contradictions here.*\n"
        )

    target.write_text(updated, encoding="utf-8")
    return {
        "ok": True,
        "title": note_title,
        "rel_path": rel_path,
        "paper_count": len(selected),
        "paper_slugs": [p.slug for p in selected],
        "content": updated,
    }
