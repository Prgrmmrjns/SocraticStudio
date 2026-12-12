"""Local Markdown workspace reader, Thesis-centered graph builder, and safe diff-previewed writer."""

from __future__ import annotations

import difflib
import json
import re
import subprocess
import sys
from datetime import date, datetime
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, Field

BLOCKED_REL_PATHS = {
    "Docs/passwords.md",
    ".obsidian/plugins/chronicle/data.json",
    ".env",
}
BLOCKED_SUBSTRINGS = ("/Documents/Dissertation/Dokumente", "passwords.md", "chronicle/data.json")
PROJ_START_MARKER = "<!-- project-graph:start -->"
PROJ_END_MARKER = "<!-- project-graph:end -->"
WIKILINK_RE = re.compile(r"\[\[([^\]|#\\]+)(?:\\?\|[^\]]*)?(?:#[^\]]*)?\]\]")


def _assert_safe_path(vault: Path, target: Path) -> Path:
    resolved_vault = vault.resolve()
    resolved_target = target.resolve()
    try:
        rel = resolved_target.relative_to(resolved_vault).as_posix()
    except ValueError as exc:
        raise PermissionError(f"Path outside vault is blocked: {target}") from exc
    if rel in BLOCKED_REL_PATHS or any(b in str(resolved_target) for b in BLOCKED_SUBSTRINGS):
        raise PermissionError(f"Access to sensitive file is blocked: {rel}")
    return resolved_target


def parse_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    if not text.startswith("---\n"):
        return {}, text
    end = text.find("\n---\n", 4)
    if end == -1:
        return {}, text
    raw_fm = text[4:end]
    body = text[end + 5 :]
    try:
        meta = yaml.safe_load(raw_fm) or {}
        if not isinstance(meta, dict):
            meta = {}
    except yaml.YAMLError:
        meta = {}
    return meta, body


def _dump_frontmatter(meta: dict[str, Any]) -> str:
    dumped = yaml.safe_dump(meta, sort_keys=False, allow_unicode=True, default_flow_style=False)
    return f"---\n{dumped.strip()}\n---\n"


def resolve_vault_dirs(vault: Path) -> dict[str, Path]:
    """Resolve papers, sources, concepts, curated, and projects dirs for Wiki/* or flat layouts."""
    use_wiki = (vault / "Wiki" / "Papers").exists() or (
        not (vault / "Papers").exists() and (vault / "Wiki").exists()
    )
    if use_wiki:
        return {
            "papers": vault / "Wiki" / "Papers",
            "sources": vault / "Wiki" / "Sources",
            "concepts": vault / "Wiki" / "Concepts",
            "curated": vault / "Wiki" / "Curated",
            "projects": vault / "Projects",
        }
    return {
        "papers": vault / "Papers",
        "sources": vault / "Sources",
        "concepts": vault / "Concepts",
        "curated": vault / "Curated",
        "projects": vault / "Projects",
    }


def _unwrap_wikilink(val: str) -> str:
    m = WIKILINK_RE.search(str(val))
    return m.group(1).strip() if m else str(val).strip()


def _strip_wikilink(val: str) -> str:
    return _unwrap_wikilink(val).split("/")[-1]


def _extract_wikilinks(text: str) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for m in WIKILINK_RE.finditer(text):
        raw = m.group(1).strip()
        if raw.lower().endswith(".pdf") or raw.lower().endswith(".png") or raw.lower().endswith(".jpg"):
            continue
        if raw not in seen:
            seen.add(raw)
            out.append(raw)
    return out


def _extract_section(body: str, heading: str) -> str:
    pattern = re.compile(rf"(?ms)^#\s+{re.escape(heading)}\s*\n(.*?)(?=^#\s+|\Z)")
    m = pattern.search(body)
    return m.group(1).strip() if m else ""


class PaperSummary(BaseModel):
    slug: str
    title: str
    rel_path: str = ""
    description: str = ""
    status: str = "to-read"
    suggested: bool = False
    readDate: str | None = None
    year: int | str | None = None
    venue: str = ""
    doi: str = ""
    url: str = ""
    firstAuthor: str = ""
    authors: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    projects: list[str] = Field(default_factory=list)
    concepts: list[str] = Field(default_factory=list)
    related: list[str] = Field(default_factory=list)
    why: str = ""
    source_pdf: str = ""
    has_pdf: bool = False
    cover_url: str | None = None
    lab_count: int = 0
    notes_markdown: str = ""
    socratic_summary: str = ""


class ProjectContext(BaseModel):
    id: str
    title: str
    rel_path: str
    kind: Literal["thesis_hub", "chapter", "project"]
    chapter: int | None = None
    pillar: str = ""
    summary: str = ""
    links: list[str] = Field(default_factory=list)


class ProjectEmbeddingInput(BaseModel):
    target_note: str
    section_hint: str = "Embedded Paper Insights"
    insight: str
    concept_links: list[str] = Field(default_factory=list)


class VaultCommitRequest(BaseModel):
    paper_slug: str
    mark_done: bool = True
    read_date: str | None = None
    summary_markdown: str = ""
    embeddings: list[ProjectEmbeddingInput] = Field(default_factory=list)
    handoff_note: str = ""
    run_sync: bool = True


class FileDiffPreview(BaseModel):
    rel_path: str
    diff: str
    changed: bool


class VaultCommitPreview(BaseModel):
    files: list[FileDiffPreview]


class VaultCommitResult(BaseModel):
    applied_files: list[str]
    sync_output: str = ""


def _load_cover_manifest(vault: Path) -> dict[str, str]:
    manifest_path = vault / ".obsidian" / "plugins" / "chronicle" / "covers" / "manifest.json"
    if not manifest_path.exists():
        return {}
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
        out: dict[str, str] = {}
        if isinstance(data, dict):
            for slug, info in data.items():
                if isinstance(info, dict) and info.get("file"):
                    out[slug] = str(info["file"])
                elif isinstance(info, str):
                    out[slug] = info
        return out
    except Exception:
        return {}


_PAPERS_CACHE: dict[tuple[Any, ...], list[PaperSummary]] = {}
_GRAPH_CACHE: dict[tuple[Any, ...], dict[str, Any]] = {}


def _dir_ext_fingerprint(directory: Path, ext: str) -> tuple[tuple[str, int, int], ...]:
    """Fast os.scandir fingerprint (name, mtime_ns, size) for files with given suffix."""
    import os as _os

    if not directory.is_dir():
        return ()
    entries: list[tuple[str, int, int]] = []
    try:
        with _os.scandir(directory) as it:
            for e in it:
                if e.name.endswith(ext) and e.is_file():
                    st = e.stat()
                    entries.append((e.name, st.st_mtime_ns, st.st_size))
    except OSError:
        return ()
    entries.sort()
    return tuple(entries)


def _dir_md_fingerprint(directory: Path) -> tuple[tuple[str, int, int], ...]:
    return _dir_ext_fingerprint(directory, ".md")


_HTML_ASSET_REF_RE = re.compile(r"([A-Za-z0-9_.-]+\.html)\b")


def _match_paper_html_names(all_html_names: list[str], slug: str, body: str) -> list[str]:
    """Return sorted unique .html asset filenames belonging to a paper by prefix or note reference."""
    matched: set[str] = set()
    prefix_u = f"{slug}_"
    prefix_d = f"{slug}-"
    available = set(all_html_names)
    for name in all_html_names:
        if name.startswith(prefix_u) or name.startswith(prefix_d):
            matched.add(name)
    for m in _HTML_ASSET_REF_RE.finditer(body or ""):
        fname = m.group(1)
        if fname in available:
            matched.add(fname)
    return sorted(matched)


def list_papers(vault_path: str | Path) -> list[PaperSummary]:
    vault = Path(vault_path)
    resolved_vault = vault.resolve()
    dirs = resolve_vault_dirs(vault)
    papers_dir = dirs["papers"]
    if not papers_dir.exists():
        return []
    concepts_dir = dirs["concepts"]
    assets_dir = papers_dir / "assets"
    assets_fp = _dir_ext_fingerprint(assets_dir, ".html")
    cache_key = (
        str(resolved_vault),
        _dir_md_fingerprint(papers_dir),
        _dir_md_fingerprint(concepts_dir),
        assets_fp,
    )
    cached = _PAPERS_CACHE.get(cache_key)
    if cached is not None:
        return list(cached)
    all_html_names = [entry[0] for entry in assets_fp]
    covers_dir = vault / ".obsidian" / "plugins" / "chronicle" / "covers"
    cover_manifest = _load_cover_manifest(vault)
    existing_concepts = {c.stem for c in concepts_dir.glob("*.md")} if concepts_dir.exists() else set()

    papers: list[PaperSummary] = []
    for md in sorted(papers_dir.glob("*.md")):
        safe_md = _assert_safe_path(vault, md)
        rel_path = safe_md.relative_to(resolved_vault).as_posix()
        text = safe_md.read_text(encoding="utf-8")
        meta, body = parse_frontmatter(text)
        slug = safe_md.stem

        source_pdf = _unwrap_wikilink(str(meta.get("source_pdf") or ""))
        pdf_exists = False
        if source_pdf:
            pdf_candidate = vault / source_pdf
            if pdf_candidate.exists():
                pdf_exists = True
            elif (dirs["sources"] / Path(source_pdf).name).exists():
                pdf_exists = True

        cover_url: str | None = None
        if slug in cover_manifest and (covers_dir / cover_manifest[slug]).exists():
            cover_url = f"/api/studio/covers/{slug}"
        else:
            for ext in (".png", ".jpg", ".jpeg"):
                if (covers_dir / f"{slug}{ext}").exists():
                    cover_url = f"/api/studio/covers/{slug}"
                    break

        authors_raw = meta.get("authors") or []
        if isinstance(authors_raw, str):
            authors_raw = [authors_raw]

        tags_raw = meta.get("tags") or []
        if isinstance(tags_raw, str):
            tags_raw = [tags_raw]
        tags = [str(t).strip() for t in tags_raw if str(t).strip()]

        concepts = [_strip_wikilink(c) for c in (meta.get("concepts") or [])]
        for raw_link in _extract_wikilinks(body):
            short_link = raw_link.split("/")[-1]
            if (raw_link.startswith("Concepts/") or short_link in existing_concepts) and short_link not in concepts:
                concepts.append(short_link)

        papers.append(
            PaperSummary(
                slug=slug,
                title=str(meta.get("title") or slug),
                rel_path=rel_path,
                description=str(meta.get("description") or ""),
                status=str(meta.get("status") or "to-read"),
                suggested=bool(meta.get("suggested", False)),
                readDate=str(meta["readDate"]) if meta.get("readDate") else None,
                year=meta.get("year"),
                venue=str(meta.get("venue") or ""),
                doi=str(meta.get("doi") or ""),
                url=str(meta.get("url") or ""),
                firstAuthor=str(meta.get("firstAuthor") or (authors_raw[0] if authors_raw else "")),
                authors=[str(a) for a in authors_raw],
                tags=tags,
                projects=[_strip_wikilink(p) for p in (meta.get("projects") or [])],
                concepts=concepts,
                related=[_strip_wikilink(r) for r in (meta.get("related") or [])],
                why=str(meta.get("why") or ""),
                source_pdf=source_pdf,
                has_pdf=pdf_exists,
                cover_url=cover_url,
                lab_count=len(_match_paper_html_names(all_html_names, slug, body)),
                notes_markdown=_extract_section(body, "Notes") or _extract_section(body, "Reading Notes"),
                socratic_summary=_extract_section(body, "Socratic Dialogue Summary"),
            )
        )
    if len(_PAPERS_CACHE) > 8:
        _PAPERS_CACHE.clear()
    _PAPERS_CACHE[cache_key] = papers
    return list(papers)


def get_paper(vault_path: str | Path, slug: str) -> PaperSummary | None:
    for p in list_papers(vault_path):
        if p.slug == slug:
            return p
    return None


def resolve_paper_pdf_path(vault_path: str | Path, paper: PaperSummary) -> Path | None:
    vault = Path(vault_path)
    if paper.source_pdf:
        p = vault / paper.source_pdf
        if p.exists():
            return _assert_safe_path(vault, p)
        dirs = resolve_vault_dirs(vault)
        alt = dirs["sources"] / Path(paper.source_pdf).name
        if alt.exists():
            return _assert_safe_path(vault, alt)
    return None


def list_projects_and_chapters(vault_path: str | Path) -> list[ProjectContext]:
    vault = Path(vault_path)
    projects_dir = vault / "Projects"
    if not projects_dir.exists():
        return []

    contexts: list[ProjectContext] = []

    # 1. Dissertation hub + chapters + Appendix A
    diss_dir = projects_dir / "Dissertation"
    if diss_dir.exists():
        for md in sorted(diss_dir.glob("*.md")):
            _assert_safe_path(vault, md)
            text = md.read_text(encoding="utf-8")
            meta, body = parse_frontmatter(text)
            clean_body = re.sub(
                rf"{re.escape(PROJ_START_MARKER)}.*?{re.escape(PROJ_END_MARKER)}",
                "",
                body,
                flags=re.S,
            ).strip()
            stem = md.stem
            kind: Literal["thesis_hub", "chapter", "project"] = (
                "thesis_hub" if stem == "Dissertation" else "chapter"
            )
            contexts.append(
                ProjectContext(
                    id=stem,
                    title=str(meta.get("title") or stem),
                    rel_path=md.relative_to(vault).as_posix(),
                    kind=kind,
                    chapter=meta.get("chapter") if isinstance(meta.get("chapter"), int) else None,
                    pillar=str(meta.get("pillar") or ""),
                    summary=clean_body[:1600],
                    links=_extract_wikilinks(body),
                )
            )

    # 2. Top-level Projects/*.md
    for md in sorted(projects_dir.glob("*.md")):
        _assert_safe_path(vault, md)
        text = md.read_text(encoding="utf-8")
        meta, body = parse_frontmatter(text)
        clean_body = re.sub(
            rf"{re.escape(PROJ_START_MARKER)}.*?{re.escape(PROJ_END_MARKER)}",
            "",
            body,
            flags=re.S,
        ).strip()
        stem = md.stem
        contexts.append(
            ProjectContext(
                id=stem,
                title=str(meta.get("title") or stem),
                rel_path=md.relative_to(vault).as_posix(),
                kind="project",
                summary=clean_body[:1400],
                links=_extract_wikilinks(body),
            )
        )

    return contexts


def _resolve_concepts_dir(vault: Path, dirs: dict[str, Path] | None = None) -> Path:
    if (vault / "Wiki" / "Concepts").exists() or (vault / "Wiki").exists():
        return vault / "Wiki" / "Concepts"
    resolved = dirs or resolve_vault_dirs(vault)
    return resolved["concepts"]


def build_knowledge_graph(vault_path: str | Path) -> dict[str, Any]:
    import copy as _copy

    vault = Path(vault_path)
    resolved_vault = vault.resolve()
    dirs = resolve_vault_dirs(vault)
    concepts_dir = _resolve_concepts_dir(vault, dirs)
    papers_dir = dirs["papers"]
    graph_cache_key = (
        str(resolved_vault),
        _dir_md_fingerprint(papers_dir),
        _dir_md_fingerprint(concepts_dir),
        _dir_md_fingerprint(vault / "Projects"),
        _dir_md_fingerprint(vault / "Projects" / "Dissertation"),
    )
    cached_graph = _GRAPH_CACHE.get(graph_cache_key)
    if cached_graph is not None:
        return _copy.deepcopy(cached_graph)

    papers = list_papers(vault)
    projects = list_projects_and_chapters(vault)
    concept_files = sorted(concepts_dir.glob("*.md")) if concepts_dir.exists() else []
    existing_concepts = {p.stem for p in concept_files}
    papers_rel_prefix = papers_dir.relative_to(vault).as_posix()
    concepts_rel_prefix = concepts_dir.relative_to(vault).as_posix()

    studio_concepts: set[str] = set()
    concept_links_map: dict[str, list[str]] = {}
    for md in concept_files:
        _assert_safe_path(vault, md)
        try:
            c_text = md.read_text(encoding="utf-8")
            c_meta, c_body = parse_frontmatter(c_text)
        except Exception:
            c_meta, c_body = {}, ""
        if c_meta.get("created_via") in {"home", "socratic-studio"}:
            studio_concepts.add(md.stem)
        concept_links_map[md.stem] = _extract_wikilinks(c_body)

    nodes: dict[str, dict[str, Any]] = {}
    edges: list[dict[str, str]] = []
    seen_edges: set[tuple[str, str, str]] = set()
    undirected_pairs: set[tuple[str, str]] = set()

    def add_node(node_id: str, label: str, kind: str, tier: int, **extra: Any) -> None:
        if node_id not in nodes:
            nodes[node_id] = {"id": node_id, "label": label, "kind": kind, "tier": tier, **extra}

    def add_edge(src: str, dst: str, rel: str) -> None:
        if src == dst or src not in nodes or dst not in nodes:
            return
        key = (src, dst, rel)
        if key not in seen_edges:
            seen_edges.add(key)
            undirected_pairs.add((min(src, dst), max(src, dst)))
            edges.append({"source": src, "target": dst, "rel": rel})

    # Tier 0 & 1: Single Dissertation hub + top-level Projects (roll chapter nodes into Dissertation)
    chapter_ids = {proj.id for proj in projects if proj.kind == "chapter"}
    diss_node_id = "proj:Dissertation"
    for proj in projects:
        if proj.kind == "chapter":
            continue
        tier = 0 if proj.kind == "thesis_hub" else 1
        add_node(
            f"proj:{proj.id}",
            proj.title,
            proj.kind,
            tier,
            rel_path=proj.rel_path,
            chapter=proj.chapter,
            pillar=proj.pillar,
        )

    # Tier 2: Papers
    paper_slugs = {p.slug for p in papers}
    for p in papers:
        add_node(
            f"paper:{p.slug}",
            p.title,
            "paper",
            2,
            rel_path=p.rel_path or f"{papers_rel_prefix}/{p.slug}.md",
            slug=p.slug,
            status=p.status,
            year=p.year,
            venue=p.venue,
            firstAuthor=p.firstAuthor,
            cover_url=p.cover_url,
            has_pdf=p.has_pdf,
            lab_count=p.lab_count,
        )

    # Tier 3: Concepts referenced by papers, chapters, or created in studio
    proj_ids = {p.id for p in projects if p.kind != "chapter"}
    for c_name in sorted(existing_concepts):
        add_node(
            f"concept:{c_name}",
            c_name,
            "concept",
            3,
            rel_path=f"{concepts_rel_prefix}/{c_name}.md",
        )

    # Wire edges from Projects & Chapters (chapters roll into the single Dissertation hub)
    for proj in projects:
        src = diss_node_id if proj.kind == "chapter" else f"proj:{proj.id}"
        for link in proj.links:
            short = link.split("/")[-1]
            if short in chapter_ids:
                add_edge(src, diss_node_id, "project_link")
            elif short in proj_ids:
                add_edge(src, f"proj:{short}", "project_link")
            elif short in paper_slugs:
                add_edge(src, f"paper:{short}", "cites_paper")
            elif short in existing_concepts:
                add_edge(src, f"concept:{short}", "uses_concept")

    # Wire edges from Papers
    for p in papers:
        src = f"paper:{p.slug}"
        for proj_name in p.projects:
            if proj_name in chapter_ids:
                add_edge(src, diss_node_id, "belongs_to")
            elif proj_name in proj_ids:
                add_edge(src, f"proj:{proj_name}", "belongs_to")
        for c_name in p.concepts:
            if c_name in existing_concepts:
                add_edge(src, f"concept:{c_name}", "concept")
        for r_slug in p.related:
            if r_slug in paper_slugs:
                add_edge(src, f"paper:{r_slug}", "related_paper")

    # Wire outgoing wikilinks authored inside Concept notes to Projects/Papers/Concepts
    for c_name, links in concept_links_map.items():
        src = f"concept:{c_name}"
        for link in links:
            short = link.split("/")[-1]
            dst = None
            rel = "concept_link"
            if short in proj_ids:
                dst = f"proj:{short}"
                rel = "uses_concept"
            elif short in paper_slugs:
                dst = f"paper:{short}"
                rel = "concept"
            elif short in existing_concepts and short != c_name:
                dst = f"concept:{short}"
                rel = "concept_link"
            if dst and (min(src, dst), max(src, dst)) not in undirected_pairs:
                add_edge(src, dst, rel)

    # Compute degree and bridge_score (for Reading Radar)
    deg: dict[str, int] = {}
    neighbors: dict[str, set[str]] = {}
    for e in edges:
        s, t = e["source"], e["target"]
        deg[s] = deg.get(s, 0) + 1
        deg[t] = deg.get(t, 0) + 1
        neighbors.setdefault(s, set()).add(t)
        neighbors.setdefault(t, set()).add(s)

    # Drop completely isolated legacy concepts in large vaults, while keeping newly created studio concepts
    connected_ids = set(deg.keys())
    keep_all_small_vault = len(existing_concepts) <= 25
    filtered_nodes = []
    for nid, n in nodes.items():
        if (
            n["kind"] == "concept"
            and nid not in connected_ids
            and n["label"] not in studio_concepts
            and not keep_all_small_vault
        ):
            continue
        n["degree"] = deg.get(nid, 0)
        if n["kind"] == "paper" and n.get("status") != "done":
            nbs = neighbors.get(nid, set())
            proj_links = sum(1 for x in nbs if x.startswith("proj:"))
            concept_links = sum(1 for x in nbs if x.startswith("concept:"))
            n["bridge_score"] = proj_links * 2 + concept_links
        else:
            n["bridge_score"] = 0
        filtered_nodes.append(n)

    result = {
        "nodes": filtered_nodes,
        "edges": edges,
        "stats": {
            "total_nodes": len(filtered_nodes),
            "total_edges": len(edges),
            "papers": len(papers),
            "projects_and_chapters": len(projects),
        },
    }
    if len(_GRAPH_CACHE) > 8:
        _GRAPH_CACHE.clear()
    _GRAPH_CACHE[graph_cache_key] = result
    return _copy.deepcopy(result)


def _select_high_overlap_papers(pool: list[PaperSummary], limit: int) -> list[PaperSummary]:
    """Select up to `limit` papers maximizing shared concept/project overlap."""
    if len(pool) <= limit:
        return sorted(
            pool,
            key=lambda p: (
                0 if p.status.lower() == "done" else 1,
                -(len(p.concepts) * 2 + len(p.projects)),
                p.slug,
            ),
        )

    c_sets = {p.slug: set(p.concepts) for p in pool}
    pr_sets = {p.slug: set(p.projects) for p in pool}

    def pair_overlap(a: PaperSummary, b: PaperSummary) -> int:
        return 2 * len(c_sets[a.slug] & c_sets[b.slug]) + len(pr_sets[a.slug] & pr_sets[b.slug])

    def status_rank(p: PaperSummary) -> int:
        return 0 if p.status.lower() == "done" else 1

    def richness(p: PaperSummary) -> int:
        return (
            len(p.concepts) * 2
            + len(p.projects)
            + (2 if p.socratic_summary.strip() else 0)
            + (1 if p.notes_markdown.strip() else 0)
        )

    if limit == 1:
        best = max(
            pool,
            key=lambda p: (
                -status_rank(p),
                sum(pair_overlap(p, other) for other in pool if other.slug != p.slug),
                richness(p),
                p.readDate or "",
            ),
        )
        return [best]

    best_pair: tuple[PaperSummary, PaperSummary] | None = None
    best_pair_key: tuple[int, int, int] = (-1, -99, -1)
    for i in range(len(pool)):
        for j in range(i + 1, len(pool)):
            a, b = pool[i], pool[j]
            ov = pair_overlap(a, b)
            key = (ov, -(status_rank(a) + status_rank(b)), richness(a) + richness(b))
            if key > best_pair_key:
                best_pair_key = key
                best_pair = (a, b)

    if not best_pair or best_pair_key[0] <= 0:
        ranked = sorted(
            pool,
            key=lambda p: (status_rank(p), -richness(p), p.slug),
        )
        return ranked[:limit]

    selected: list[PaperSummary] = [best_pair[0], best_pair[1]]
    selected_slugs = {best_pair[0].slug, best_pair[1].slug}

    while len(selected) < limit:
        remaining = [p for p in pool if p.slug not in selected_slugs]
        if not remaining:
            break
        common_concepts = set.intersection(*(c_sets[s.slug] for s in selected)) if selected else set()
        common_projects = set.intersection(*(pr_sets[s.slug] for s in selected)) if selected else set()
        nxt = max(
            remaining,
            key=lambda cand: (
                sum(pair_overlap(cand, s) for s in selected),
                2 * len(c_sets[cand.slug] & common_concepts) + len(pr_sets[cand.slug] & common_projects),
                -status_rank(cand),
                richness(cand),
            ),
        )
        selected.append(nxt)
        selected_slugs.add(nxt.slug)

    selected.sort(key=lambda p: (status_rank(p), -richness(p), p.slug))
    return selected


def build_transfer_quiz_context(
    vault_path: str | Path,
    topic: str = "",
    limit: int = 3,
) -> dict[str, Any]:
    """Assemble cross-paper transfer context (shared concepts/projects + concise excerpts) without gamification."""
    clamped_limit = max(1, min(int(limit), 10))
    topic_clean = (topic or "").strip()
    topic_lc = topic_clean.lower()

    all_papers = list_papers(vault_path)
    done_papers = [p for p in all_papers if p.status.lower() == "done"]
    reading_papers = [p for p in all_papers if p.status.lower() == "reading"]

    def topic_relevance(p: PaperSummary) -> int:
        if not topic_lc:
            return 0
        score = 0
        if topic_lc in p.title.lower() or topic_lc in p.slug.lower():
            score += 3
        if any(topic_lc in pr.lower() for pr in p.projects):
            score += 2
        if any(topic_lc in c.lower() for c in p.concepts):
            score += 1
        return score

    if topic_lc:
        done_matches = sorted(
            [p for p in done_papers if topic_relevance(p) > 0],
            key=lambda p: (-topic_relevance(p), p.slug),
        )
        if len(done_matches) >= clamped_limit:
            selected = sorted(
                _select_high_overlap_papers(done_matches, clamped_limit),
                key=lambda p: (-topic_relevance(p), p.slug),
            )
        else:
            reading_matches = sorted(
                [p for p in reading_papers if topic_relevance(p) > 0],
                key=lambda p: (-topic_relevance(p), p.slug),
            )
            combined_matches = done_matches + reading_matches
            if len(combined_matches) >= clamped_limit:
                # Keep all done matches, then pick best-overlapping reading matches
                selected = list(done_matches)
                rem_slots = clamped_limit - len(selected)
                if rem_slots > 0:
                    selected.extend(_select_high_overlap_papers(reading_matches, rem_slots))
            else:
                selected = list(combined_matches)
                seen_slugs = {p.slug for p in selected}
                fallback_pool = [p for p in done_papers if p.slug not in seen_slugs]
                if len(done_papers) < clamped_limit:
                    fallback_pool.extend(p for p in reading_papers if p.slug not in seen_slugs)
                while len(selected) < clamped_limit and fallback_pool:
                    if selected:
                        nxt = max(
                            fallback_pool,
                            key=lambda cand: (
                                sum(
                                    2 * len(set(cand.concepts) & set(s.concepts))
                                    + len(set(cand.projects) & set(s.projects))
                                    for s in selected
                                ),
                                1 if cand.status.lower() == "done" else 0,
                                len(cand.concepts) * 2 + len(cand.projects),
                            ),
                        )
                    else:
                        nxt = _select_high_overlap_papers(fallback_pool, 1)[0]
                    selected.append(nxt)
                    fallback_pool = [p for p in fallback_pool if p.slug != nxt.slug]
    else:
        pool = list(done_papers) if len(done_papers) >= clamped_limit else (list(done_papers) + list(reading_papers))
        selected = _select_high_overlap_papers(pool, clamped_limit)

    concept_counts: dict[str, int] = {}
    project_counts: dict[str, int] = {}
    for p in selected:
        for c in set(p.concepts):
            concept_counts[c] = concept_counts.get(c, 0) + 1
        for pr in set(p.projects):
            project_counts[pr] = project_counts.get(pr, 0) + 1

    shared_concepts = [
        c for c, cnt in sorted(concept_counts.items(), key=lambda kv: (-kv[1], kv[0].lower())) if cnt >= 2
    ]
    shared_projects = [
        pr for pr, cnt in sorted(project_counts.items(), key=lambda kv: (-kv[1], kv[0].lower())) if cnt >= 2
    ]

    return {
        "topic": topic_clean,
        "shared_concepts": shared_concepts,
        "shared_projects": shared_projects,
        "papers": [
            {
                "slug": p.slug,
                "title": p.title,
                "year": p.year,
                "venue": p.venue,
                "status": p.status,
                "projects": list(p.projects),
                "concepts": list(p.concepts),
                "socratic_summary": p.socratic_summary.strip(),
                "notes_excerpt": p.notes_markdown.strip()[:600],
            }
            for p in selected
        ],
    }


def _build_updated_paper_content(original: str, req: VaultCommitRequest) -> str:
    meta, body = parse_frontmatter(original)
    today_str = req.read_date or date.today().isoformat()
    if req.mark_done:
        meta["status"] = "done"
        meta["readDate"] = today_str
    elif meta.get("status") == "to-read":
        meta["status"] = "reading"

    new_summary = req.summary_markdown.strip()
    if new_summary:
        section_block = f"# Socratic Dialogue Summary\n\n{new_summary}\n"
        pattern = re.compile(r"(?ms)^#\s+Socratic Dialogue Summary\s*\n.*?(?=^#\s+|\Z)")
        if pattern.search(body):
            body = pattern.sub(section_block + "\n", body, count=1)
        else:
            body = body.rstrip() + "\n\n" + section_block

    return _dump_frontmatter(meta) + "\n" + body.lstrip("\n")


def _resolve_project_note_path(vault: Path, target_note: str) -> Path | None:
    cleaned = target_note.strip().removesuffix(".md")
    candidates = [
        vault / "Projects" / "Dissertation" / f"{cleaned}.md",
        vault / "Projects" / f"{cleaned}.md",
        vault / f"{cleaned}.md",
    ]
    for c in candidates:
        if c.exists():
            return _assert_safe_path(vault, c)
    return None


def _build_updated_project_content(
    original: str, paper_slug: str, embeddings: list[ProjectEmbeddingInput]
) -> str:
    today_str = date.today().isoformat()
    bullets = []
    for emb in embeddings:
        concepts_str = ""
        if emb.concept_links:
            concepts_str = " (" + ", ".join(f"[[{c}]]" for c in emb.concept_links) + ")"
        bullets.append(f"- **{today_str} via [[{paper_slug}]]:** {emb.insight.strip()}{concepts_str}")
    addition = "\n".join(bullets)

    section_header = "## Embedded Paper Insights"
    if section_header in original:
        idx = original.index(section_header) + len(section_header)
        return original[:idx] + "\n\n" + addition + original[idx:]

    # Insert strictly ABOVE ## Curated Knowledge Graph or <!-- project-graph:start -->
    for marker in ("## Curated Knowledge Graph", PROJ_START_MARKER, "# Log"):
        if marker in original:
            idx = original.index(marker)
            return original[:idx].rstrip() + f"\n\n{section_header}\n\n{addition}\n\n" + original[idx:]

    return original.rstrip() + f"\n\n{section_header}\n\n{addition}\n"


def _build_updated_handoff(original: str, paper_slug: str, handoff_note: str) -> str:
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    note = handoff_note.strip() or f"Completed paper debrief of [[{paper_slug}]] in Home."
    entry = f"- {now_str} [Antigravity] {note}"
    m = re.search(r"(?m)^# Log[ \t]*$", original)
    if not m:
        return original.rstrip() + f"\n\n# Log\n\n{entry}\n"
    insert_pos = m.end()
    rest = original[insert_pos:].lstrip("\n")
    return original[:insert_pos] + f"\n\n{entry}\n{rest}"


def _compute_pending_edits(vault_path: str | Path, req: VaultCommitRequest) -> list[tuple[Path, str, str]]:
    vault = Path(vault_path)
    dirs = resolve_vault_dirs(vault)
    edits: list[tuple[Path, str, str]] = []

    paper_path = _assert_safe_path(vault, dirs["papers"] / f"{req.paper_slug}.md")
    if not paper_path.exists():
        raise FileNotFoundError(f"Paper note not found: {paper_path}")
    orig_paper = paper_path.read_text(encoding="utf-8")
    new_paper = _build_updated_paper_content(orig_paper, req)
    edits.append((paper_path, orig_paper, new_paper))

    grouped: dict[Path, list[ProjectEmbeddingInput]] = {}
    for emb in req.embeddings:
        target = _resolve_project_note_path(vault, emb.target_note)
        if target is not None:
            grouped.setdefault(target, []).append(emb)

    for proj_path, emb_list in grouped.items():
        orig_proj = proj_path.read_text(encoding="utf-8")
        new_proj = _build_updated_project_content(orig_proj, req.paper_slug, emb_list)
        edits.append((proj_path, orig_proj, new_proj))

    if req.handoff_note.strip() or req.mark_done:
        handoff_path = _assert_safe_path(vault, vault / "Docs" / "Handoff.md")
        if handoff_path.exists():
            orig_h = handoff_path.read_text(encoding="utf-8")
            new_h = _build_updated_handoff(orig_h, req.paper_slug, req.handoff_note)
            edits.append((handoff_path, orig_h, new_h))

    return edits


def preview_vault_commit(vault_path: str | Path, req: VaultCommitRequest) -> VaultCommitPreview:
    vault = Path(vault_path).resolve()
    files: list[FileDiffPreview] = []
    for path, old, new in _compute_pending_edits(vault, req):
        rel = path.relative_to(vault).as_posix()
        diff = "".join(
            difflib.unified_diff(
                old.splitlines(keepends=True),
                new.splitlines(keepends=True),
                fromfile=f"a/{rel}",
                tofile=f"b/{rel}",
            )
        )
        files.append(FileDiffPreview(rel_path=rel, diff=diff, changed=(old != new)))
    return VaultCommitPreview(files=files)


def apply_vault_commit(vault_path: str | Path, req: VaultCommitRequest) -> VaultCommitResult:
    vault = Path(vault_path).resolve()
    applied: list[str] = []
    for path, old, new in _compute_pending_edits(vault, req):
        if old != new:
            path.write_text(new, encoding="utf-8")
            applied.append(path.relative_to(vault).as_posix())

    sync_output = ""
    if req.run_sync:
        sync_script = vault / ".automation" / "sync_science_graph.py"
        if sync_script.exists():
            try:
                res = subprocess.run(
                    [sys.executable, str(sync_script)],
                    cwd=str(vault),
                    capture_output=True,
                    text=True,
                    timeout=30,
                )
                sync_output = (res.stdout or "") + (res.stderr or "")
            except Exception as exc:
                sync_output = f"Optional sync skipped: {exc}"

    return VaultCommitResult(applied_files=applied, sync_output=sync_output.strip())


def read_markdown_note(vault_path: str | Path, rel_path: str) -> dict[str, Any]:
    vault = Path(vault_path).resolve()
    target = _assert_safe_path(vault, vault / rel_path)
    if not target.exists() or target.suffix.lower() != ".md":
        raise FileNotFoundError(f"Markdown note not found: {rel_path}")
    return {
        "rel_path": target.relative_to(vault).as_posix(),
        "title": target.stem,
        "content": target.read_text(encoding="utf-8"),
    }


def write_markdown_note(vault_path: str | Path, rel_path: str, content: str) -> dict[str, Any]:
    vault = Path(vault_path).resolve()
    target = _assert_safe_path(vault, vault / rel_path)
    if target.suffix.lower() != ".md":
        raise PermissionError("Only .md files can be edited here.")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    return {
        "ok": True,
        "rel_path": target.relative_to(vault).as_posix(),
    }


ALLOWED_CREATE_FOLDERS = ("Concepts", "Projects", "Papers")


def create_markdown_note(
    vault_path: str | Path,
    folder: str,
    title: str,
    content: str = "",
) -> dict[str, Any]:
    """Create a new local Markdown note safely without overwriting existing files."""
    if folder not in ALLOWED_CREATE_FOLDERS:
        raise ValueError(
            f"Unsupported folder '{folder}'. Allowed folders: {', '.join(ALLOWED_CREATE_FOLDERS)}"
        )

    raw_title = (title or "").strip()
    if not raw_title:
        raise ValueError("Note title must not be empty.")

    if (
        ".." in raw_title
        or "/" in raw_title
        or "\\" in raw_title
        or "\x00" in raw_title
        or any(b in raw_title for b in BLOCKED_SUBSTRINGS)
    ):
        raise PermissionError("Path traversal or path separators are not allowed in note title.")

    clean_title = re.sub(r"\.md$", "", raw_title, flags=re.I).strip()
    sanitized = re.sub(r'[<>:"|?*\x00-\x1f]+', " ", clean_title)
    sanitized = re.sub(r"\s+", " ", sanitized).strip(" .")
    if not sanitized:
        sanitized = re.sub(r"[^a-zA-Z0-9_-]+", "-", clean_title).strip("-")
    if not sanitized or sanitized in (".", ".."):
        raise ValueError("Note title does not contain valid filename characters.")

    vault = Path(vault_path).resolve()
    dirs = resolve_vault_dirs(vault)
    if folder == "Concepts":
        target_dir = _resolve_concepts_dir(vault, dirs)
    elif folder == "Papers":
        target_dir = dirs["papers"]
    else:
        target_dir = dirs["projects"]

    safe_dir = _assert_safe_path(vault, target_dir)
    target = _assert_safe_path(vault, safe_dir / f"{sanitized}.md")
    if target.parent != safe_dir:
        raise PermissionError("Resolved path escapes target folder.")

    rel_path = target.relative_to(vault).as_posix()
    if target.exists():
        raise FileExistsError(f"Markdown note already exists: {rel_path}")

    if content and content.strip():
        written_content = content
    elif folder == "Concepts":
        meta = {"type": "Concept", "title": clean_title, "created_via": "home"}
        written_content = _dump_frontmatter(meta) + f"\n# {clean_title}\n\n"
    elif folder == "Projects":
        meta = {
            "type": "Project",
            "title": clean_title,
            "status": "active",
            "created_via": "home",
        }
        written_content = _dump_frontmatter(meta) + f"\n# {clean_title}\n\n"
    else:
        meta = {
            "type": "Paper",
            "title": clean_title,
            "status": "to-read",
            "created_via": "home",
            "projects": [],
            "concepts": [],
        }
        written_content = _dump_frontmatter(meta) + "\n# Notes\n\n"

    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(written_content, encoding="utf-8")

    node_prefix = {"Concepts": "concept", "Projects": "proj", "Papers": "paper"}[folder]
    node_id = f"{node_prefix}:{target.stem}"
    return {
        "ok": True,
        "rel_path": rel_path,
        "title": clean_title,
        "node_id": node_id,
        "content": written_content,
    }


def append_paper_quote(
    vault_path: str | Path,
    slug: str,
    quote: str,
    page: int,
    note: str = "",
) -> dict[str, Any]:
    """Safely append a Markdown blockquote under # Notes for a paper without overwriting existing text."""
    raw_slug = (slug or "").strip()
    if (
        not raw_slug
        or ".." in raw_slug
        or "/" in raw_slug
        or "\\" in raw_slug
        or "\x00" in raw_slug
        or any(b in raw_slug for b in BLOCKED_SUBSTRINGS)
    ):
        raise PermissionError(f"Invalid paper slug: {slug}")

    vault = Path(vault_path).resolve()
    dirs = resolve_vault_dirs(vault)
    _assert_safe_path(vault, dirs["papers"] / f"{raw_slug}.md")

    cleaned_quote = re.sub(r"\s+", " ", (quote or "").strip())
    if not cleaned_quote:
        raise ValueError("Quote text must not be empty.")
    page_num = max(1, int(page))

    paper = get_paper(vault, raw_slug)
    if not paper:
        raise FileNotFoundError(f"Paper note not found: {raw_slug}")

    rel = paper.rel_path or f"{dirs['papers'].relative_to(vault).as_posix()}/{paper.slug}.md"
    target = _assert_safe_path(vault, vault / rel)
    if not target.exists():
        raise FileNotFoundError(f"Paper note not found: {rel}")

    quote_block = f'> "{cleaned_quote}" — *p. {page_num}*'
    cleaned_note = (note or "").strip()
    if cleaned_note:
        note_lines = "\n".join(f"> {ln.strip()}" for ln in cleaned_note.splitlines() if ln.strip())
        if note_lines:
            quote_block = f"{quote_block}\n>\n{note_lines}"

    original = target.read_text(encoding="utf-8")

    # Preserve frontmatter verbatim so we never reformat user YAML
    fm_end = 0
    if original.startswith("---\n"):
        end_idx = original.find("\n---\n", 4)
        if end_idx != -1:
            fm_end = end_idx + 5
    prefix = original[:fm_end]
    body = original[fm_end:]

    # Identify protected project-graph spans so we never match or edit inside them
    pg_spans = [
        (m.start(), m.end())
        for m in re.finditer(
            rf"{re.escape(PROJ_START_MARKER)}.*?{re.escape(PROJ_END_MARKER)}",
            body,
            flags=re.S,
        )
    ]

    def _inside_protected(pos: int) -> bool:
        return any(s <= pos < e for s, e in pg_spans)

    notes_match = None
    for m in re.finditer(r"(?m)^#\s+Notes[ \t]*$", body):
        if not _inside_protected(m.start()):
            notes_match = m
            break

    if notes_match is not None:
        sec_start = notes_match.end()
        candidates: list[int] = []
        next_h = re.search(r"(?m)^#\s+", body[sec_start:])
        if next_h is not None:
            candidates.append(sec_start + next_h.start())
        pg_pos = body.find(PROJ_START_MARKER, sec_start)
        if pg_pos != -1:
            candidates.append(pg_pos)
        boundary = min(candidates) if candidates else len(body)

        before = body[:boundary].rstrip()
        after = body[boundary:]
        if after:
            new_body = f"{before}\n\n{quote_block}\n\n{after.lstrip(chr(10))}"
        else:
            new_body = f"{before}\n\n{quote_block}\n"
    else:
        pg_pos = body.find(PROJ_START_MARKER)
        if pg_pos != -1:
            before = body[:pg_pos].rstrip()
            after = body[pg_pos:]
            sep = "\n\n" if before else ""
            new_body = f"{before}{sep}# Notes\n\n{quote_block}\n\n{after}"
        else:
            stripped_body = body.rstrip()
            sep = "\n\n" if stripped_body else "\n" if prefix else ""
            new_body = f"{stripped_body}{sep}# Notes\n\n{quote_block}\n"

    updated = prefix + new_body
    target.write_text(updated, encoding="utf-8")
    return {
        "ok": True,
        "rel_path": target.relative_to(vault).as_posix(),
        "content": updated,
    }


def append_paper_figure_quote(
    vault_path: str | Path,
    slug: str,
    image_jpeg_b64: str,
    page: int,
    note: str = "",
) -> dict[str, Any]:
    """Save a cropped (and optionally sketched) figure JPEG into Wiki/Papers/assets/ and append a collapsible quote block under # Notes."""
    import base64 as _b64
    import uuid as _uuid

    raw_slug = (slug or "").strip()
    if (
        not raw_slug
        or ".." in raw_slug
        or "/" in raw_slug
        or "\\" in raw_slug
        or "\x00" in raw_slug
        or any(b in raw_slug for b in BLOCKED_SUBSTRINGS)
    ):
        raise PermissionError(f"Invalid paper slug: {slug}")

    vault = Path(vault_path).resolve()
    dirs = resolve_vault_dirs(vault)
    _assert_safe_path(vault, dirs["papers"] / f"{raw_slug}.md")

    raw_b64 = (image_jpeg_b64 or "").strip()
    if "," in raw_b64 and raw_b64.startswith("data:"):
        raw_b64 = raw_b64.split(",", 1)[1]
    if not raw_b64:
        raise ValueError("Figure image must not be empty.")
    try:
        img_bytes = _b64.b64decode(raw_b64, validate=True)
    except Exception as exc:
        raise ValueError(f"Invalid base64 image payload: {exc}") from exc
    if not img_bytes:
        raise ValueError("Decoded figure image is empty.")

    page_num = max(1, int(page))
    paper = get_paper(vault, raw_slug)
    if not paper:
        raise FileNotFoundError(f"Paper note not found: {raw_slug}")

    rel = paper.rel_path or f"{dirs['papers'].relative_to(vault).as_posix()}/{paper.slug}.md"
    target = _assert_safe_path(vault, vault / rel)
    if not target.exists():
        raise FileNotFoundError(f"Paper note not found: {rel}")

    assets_dir = _assert_safe_path(vault, dirs["papers"] / "assets")
    assets_dir.mkdir(parents=True, exist_ok=True)
    safe_prefix = re.sub(r"[^A-Za-z0-9._-]+", "-", raw_slug).strip("-") or "paper"
    asset_name = f"{safe_prefix}_p{page_num}_{_uuid.uuid4().hex[:8]}.jpg"
    asset_path = _assert_safe_path(vault, assets_dir / asset_name)
    asset_path.write_bytes(img_bytes)

    quote_block = f"> ![[{asset_name}]] — *p. {page_num}*"
    cleaned_note = (note or "").strip()
    if cleaned_note:
        note_lines = "\n".join(f"> {ln.strip()}" for ln in cleaned_note.splitlines() if ln.strip())
        if note_lines:
            quote_block = f"{quote_block}\n>\n{note_lines}"

    original = target.read_text(encoding="utf-8")
    fm_end = 0
    if original.startswith("---\n"):
        end_idx = original.find("\n---\n", 4)
        if end_idx != -1:
            fm_end = end_idx + 5
    prefix = original[:fm_end]
    body = original[fm_end:]

    pg_spans = [
        (m.start(), m.end())
        for m in re.finditer(
            rf"{re.escape(PROJ_START_MARKER)}.*?{re.escape(PROJ_END_MARKER)}",
            body,
            flags=re.S,
        )
    ]

    def _inside_protected(pos: int) -> bool:
        return any(s <= pos < e for s, e in pg_spans)

    notes_match = None
    for m in re.finditer(r"(?m)^#\s+Notes[ \t]*$", body):
        if not _inside_protected(m.start()):
            notes_match = m
            break

    if notes_match is not None:
        sec_start = notes_match.end()
        candidates: list[int] = []
        next_h = re.search(r"(?m)^#\s+", body[sec_start:])
        if next_h is not None:
            candidates.append(sec_start + next_h.start())
        pg_pos = body.find(PROJ_START_MARKER, sec_start)
        if pg_pos != -1:
            candidates.append(pg_pos)
        boundary = min(candidates) if candidates else len(body)

        before = body[:boundary].rstrip()
        after = body[boundary:]
        if after:
            new_body = f"{before}\n\n{quote_block}\n\n{after.lstrip(chr(10))}"
        else:
            new_body = f"{before}\n\n{quote_block}\n"
    else:
        pg_pos = body.find(PROJ_START_MARKER)
        if pg_pos != -1:
            before = body[:pg_pos].rstrip()
            after = body[pg_pos:]
            sep = "\n\n" if before else ""
            new_body = f"{before}{sep}# Notes\n\n{quote_block}\n\n{after}"
        else:
            stripped_body = body.rstrip()
            sep = "\n\n" if stripped_body else "\n" if prefix else ""
            new_body = f"{stripped_body}{sep}# Notes\n\n{quote_block}\n"

    updated = prefix + new_body
    target.write_text(updated, encoding="utf-8")
    return {
        "ok": True,
        "rel_path": target.relative_to(vault).as_posix(),
        "asset_name": asset_name,
        "asset_rel": asset_path.relative_to(vault).as_posix(),
        "content": updated,
    }


def resolve_paper_asset(vault_path: str | Path, filename: str) -> Path:
    """Safely resolve a saved paper figure asset inside Wiki/Papers/assets/."""
    clean = (filename or "").strip()
    if (
        not clean
        or "/" in clean
        or "\\" in clean
        or ".." in clean
        or "\x00" in clean
    ):
        raise PermissionError("Invalid asset filename.")
    vault = Path(vault_path).resolve()
    dirs = resolve_vault_dirs(vault)
    assets_dir = _assert_safe_path(vault, dirs["papers"] / "assets")
    target = _assert_safe_path(vault, assets_dir / clean)
    if target.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp", ".gif", ".html"}:
        raise PermissionError("Unsupported asset file type.")
    if not target.is_file():
        raise FileNotFoundError(f"Asset not found: {clean}")
    return target


def list_paper_labs(vault_path: str | Path, slug: str) -> list[dict[str, Any]]:
    """Discover interactive HTML Lab widgets for a paper (by filename prefix or Markdown reference)."""
    vault = Path(vault_path).resolve()
    dirs = resolve_vault_dirs(vault)
    papers_dir = dirs["papers"]
    assets_dir = papers_dir / "assets"
    if not assets_dir.is_dir():
        return []

    body = ""
    md_path = papers_dir / f"{slug}.md"
    if md_path.is_file():
        try:
            body = _assert_safe_path(vault, md_path).read_text(encoding="utf-8")
        except Exception:
            body = ""

    all_html_names = sorted(p.name for p in assets_dir.glob("*.html") if p.is_file())
    matched = _match_paper_html_names(all_html_names, slug, body)

    title_re = re.compile(r"<title[^>]*>(.*?)</title>", re.I | re.S)
    h1_re = re.compile(r"<h[12][^>]*>(.*?)</h[12]>", re.I | re.S)
    tag_re = re.compile(r"<[^>]+>")
    challenge_re = re.compile(
        r'<meta\s+name=["\']socratic-challenge["\']\s+content=["\']([^"\']+)["\']', re.I
    )
    answer_re = re.compile(
        r'<meta\s+name=["\']socratic-answer["\']\s+content=["\']([^"\']+)["\']', re.I
    )

    labs: list[dict[str, Any]] = []
    for fname in matched:
        try:
            fpath = _assert_safe_path(vault, assets_dir / fname)
            head = fpath.read_text(encoding="utf-8", errors="ignore")[:8192]
        except Exception:
            continue

        raw_title = ""
        m = title_re.search(head) or h1_re.search(head)
        if m:
            raw_title = re.sub(r"\s+", " ", tag_re.sub("", m.group(1))).strip()
        if not raw_title:
            stem = Path(fname).stem
            for pref in (f"{slug}_", f"{slug}-"):
                if stem.startswith(pref):
                    stem = stem[len(pref) :]
            raw_title = stem.replace("_", " ").replace("-", " ").title()

        cm = challenge_re.search(head)
        am = answer_re.search(head)
        st = fpath.stat()
        labs.append(
            {
                "id": Path(fname).stem,
                "filename": fname,
                "title": raw_title,
                "url": f"/api/studio/papers/assets/{fname}",
                "rel_path": fpath.relative_to(vault).as_posix(),
                "updated_at": st.st_mtime,
                "challenge_prompt": cm.group(1).strip() if cm else "",
                "challenge_answer": am.group(1).strip() if am else "",
            }
        )
    labs.sort(key=lambda item: item["updated_at"], reverse=True)
    return labs


def delete_paper_completely(vault_path: str | Path, slug: str) -> dict[str, Any]:
    """Permanently delete a paper's Markdown note, linked local PDF, curated JSON, and saved assets from disk."""
    raw_slug = (slug or "").strip()
    if (
        not raw_slug
        or ".." in raw_slug
        or "/" in raw_slug
        or "\\" in raw_slug
        or "\x00" in raw_slug
        or any(b in raw_slug for b in BLOCKED_SUBSTRINGS)
    ):
        raise PermissionError(f"Invalid paper slug: {slug}")

    vault = Path(vault_path).resolve()
    dirs = resolve_vault_dirs(vault)
    paper = get_paper(vault, raw_slug)
    deleted: list[str] = []

    def _remove_if_exists(p: Path) -> None:
        safe = _assert_safe_path(vault, p)
        if safe.is_file():
            safe.unlink()
            deleted.append(safe.relative_to(vault).as_posix())

    # 1. Linked PDF (only if inside Wiki/Sources and not referenced by another paper)
    if paper and paper.source_pdf:
        pdf_path = resolve_paper_pdf_path(vault, paper)
        if pdf_path and pdf_path.is_file():
            other_refs = [
                p for p in list_papers(vault)
                if p.slug != raw_slug and p.source_pdf and Path(p.source_pdf).name == pdf_path.name
            ]
            if not other_refs:
                _remove_if_exists(pdf_path)

    # 2. Paper Markdown note
    note_path = (vault / paper.rel_path) if (paper and paper.rel_path) else (dirs["papers"] / f"{raw_slug}.md")
    _remove_if_exists(note_path)

    # 3. Curated JSON (Wiki/Curated/<slug>.json)
    curated_path = vault / "Wiki" / "Curated" / f"{raw_slug}.json"
    _remove_if_exists(curated_path)

    # 4. Saved paper figure/interactive assets (Wiki/Papers/assets/<slug>_*)
    assets_dir = dirs["papers"] / "assets"
    safe_prefix = re.sub(r"[^A-Za-z0-9._-]+", "-", raw_slug).strip("-") or raw_slug
    if assets_dir.is_dir():
        for asset in sorted(assets_dir.iterdir()):
            if asset.is_file() and (asset.name.startswith(f"{raw_slug}_") or asset.name.startswith(f"{safe_prefix}_")):
                _remove_if_exists(asset)

    # 5. Cover images
    covers_dir = vault / ".obsidian" / "plugins" / "chronicle" / "covers"
    if covers_dir.is_dir():
        for ext in (".png", ".jpg", ".jpeg", ".webp"):
            _remove_if_exists(covers_dir / f"{raw_slug}{ext}")

    _PAPERS_CACHE.clear()
    _GRAPH_CACHE.clear()

    if not deleted:
        raise FileNotFoundError(f"No files found for paper: {raw_slug}")

    return {"ok": True, "slug": raw_slug, "deleted_files": deleted}


def get_note_backlinks(vault_path: str | Path, rel_path: str) -> dict[str, Any]:
    """Return graph backlinks and outlinks for a workspace Markdown note."""
    vault = Path(vault_path).resolve()
    target = _assert_safe_path(vault, vault / rel_path)
    if not target.exists() or target.suffix.lower() != ".md":
        raise FileNotFoundError(f"Markdown note not found: {rel_path}")

    norm_rel = target.relative_to(vault).as_posix()
    graph = build_knowledge_graph(vault)
    nodes_by_id: dict[str, dict[str, Any]] = {n["id"]: n for n in graph["nodes"]}

    matched_node: dict[str, Any] | None = None
    for n in graph["nodes"]:
        if n.get("rel_path") == norm_rel:
            matched_node = n
            break
    if matched_node is None:
        norm_lc = norm_rel.lower()
        for n in graph["nodes"]:
            if str(n.get("rel_path") or "").lower() == norm_lc:
                matched_node = n
                break

    def _to_item(n: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": n["id"],
            "label": n["label"],
            "kind": n["kind"],
            "rel_path": n.get("rel_path") or "",
            "slug": n.get("slug") or "",
        }

    # Build lookup from stem / rel_path without .md to node_id for explicit wikilink resolution
    stem_to_nid: dict[str, str] = {}
    for nid, n in nodes_by_id.items():
        rp = str(n.get("rel_path") or "")
        if rp:
            no_ext = rp[:-3] if rp.lower().endswith(".md") else rp
            stem_to_nid[no_ext] = nid
            stem_to_nid[Path(rp).stem] = nid
        if n.get("slug"):
            stem_to_nid[str(n["slug"])] = nid

    nid: str | None = matched_node["id"] if matched_node else None
    title = str(matched_node["label"]) if matched_node else target.stem

    backlink_ids: list[str] = []
    seen_back: set[str] = set()
    outlink_ids: list[str] = []
    seen_out: set[str] = set()

    if nid is not None:
        for e in graph["edges"]:
            src, dst = e["source"], e["target"]
            if dst == nid and src != nid and src in nodes_by_id and src not in seen_back:
                seen_back.add(src)
                backlink_ids.append(src)
            if src == nid and dst != nid and dst in nodes_by_id and dst not in seen_out:
                seen_out.add(dst)
                outlink_ids.append(dst)

    # Supplement outlinks with explicit wikilinks authored in this note (handles deduplicated undirected edges)
    try:
        raw_text = target.read_text(encoding="utf-8")
        for raw_link in _extract_wikilinks(raw_text):
            resolved_nid = stem_to_nid.get(raw_link) or stem_to_nid.get(raw_link.split("/")[-1])
            if resolved_nid and resolved_nid != nid and resolved_nid in nodes_by_id and resolved_nid not in seen_out:
                seen_out.add(resolved_nid)
                outlink_ids.append(resolved_nid)
    except Exception:
        pass

    backlinks = sorted(
        (_to_item(nodes_by_id[i]) for i in backlink_ids),
        key=lambda x: (x["kind"], x["label"].lower(), x["id"]),
    )
    outlinks = sorted(
        (_to_item(nodes_by_id[i]) for i in outlink_ids),
        key=lambda x: (x["kind"], x["label"].lower(), x["id"]),
    )

    return {
        "rel_path": norm_rel,
        "node_id": nid,
        "title": title,
        "backlinks": backlinks,
        "outlinks": outlinks,
    }


PAPER_STAGE_TO_STATUS: dict[str, str] = {
    "blank": "to-read",
    "to-read": "to-read",
    "reading": "reading",
    "socratic": "socratic",
    "done": "done",
}

STATUS_TO_PAPER_STAGE: dict[str, str] = {
    "to-read": "blank",
    "blank": "blank",
    "reading": "reading",
    "socratic": "socratic",
    "done": "done",
}


def normalize_paper_stage(raw: str | None) -> str:
    key = (raw or "").strip().lower()
    if key in STATUS_TO_PAPER_STAGE:
        return STATUS_TO_PAPER_STAGE[key]
    return "blank"


def _resolve_paper_file(vault: Path, slug: str) -> tuple[PaperSummary, Path]:
    raw_slug = (slug or "").strip()
    if (
        not raw_slug
        or ".." in raw_slug
        or "/" in raw_slug
        or "\\" in raw_slug
        or "\x00" in raw_slug
        or any(b in raw_slug for b in BLOCKED_SUBSTRINGS)
    ):
        raise PermissionError(f"Invalid paper slug: {slug}")
    dirs = resolve_vault_dirs(vault)
    _assert_safe_path(vault, dirs["papers"] / f"{raw_slug}.md")
    paper = get_paper(vault, raw_slug)
    if not paper:
        raise FileNotFoundError(f"Paper note not found: {raw_slug}")
    rel = paper.rel_path or f"{dirs['papers'].relative_to(vault).as_posix()}/{paper.slug}.md"
    target = _assert_safe_path(vault, vault / rel)
    if not target.exists():
        raise FileNotFoundError(f"Paper note not found: {rel}")
    return paper, target


def update_paper_stage(vault_path: str | Path, slug: str, stage: str) -> dict[str, Any]:
    """Immediately update a paper's reading stage in its Markdown frontmatter."""
    norm_stage = normalize_paper_stage(stage)
    target_status = PAPER_STAGE_TO_STATUS[norm_stage]

    vault = Path(vault_path).resolve()
    _, target = _resolve_paper_file(vault, slug)
    original = target.read_text(encoding="utf-8")
    meta, body = parse_frontmatter(original)
    meta["status"] = target_status
    if norm_stage == "done" and not meta.get("readDate"):
        meta["readDate"] = date.today().isoformat()

    updated = _dump_frontmatter(meta) + body
    target.write_text(updated, encoding="utf-8")
    return {
        "ok": True,
        "slug": slug,
        "stage": norm_stage,
        "status": target_status,
        "rel_path": target.relative_to(vault).as_posix(),
        "content": updated,
    }


def scan_paper_concepts(vault_path: str | Path, slug: str, limit: int = 12) -> dict[str, Any]:
    """Scan a paper's note and indexed PDF text for relevant existing Knowledge Graph concepts & projects."""
    vault = Path(vault_path).resolve()
    dirs = resolve_vault_dirs(vault)
    paper, target = _resolve_paper_file(vault, slug)

    raw_note = target.read_text(encoding="utf-8")
    meta, body = parse_frontmatter(raw_note)

    linked_concepts = [_unwrap_wikilink(c) for c in (meta.get("concepts") or []) if str(c).strip()]
    linked_projects = [_unwrap_wikilink(p) for p in (meta.get("projects") or []) if str(p).strip()]
    linked_lc = {c.lower() for c in linked_concepts} | {p.lower() for p in linked_projects}

    # Gather searchable text from note + title + description + indexed spatial PDF blocks
    text_parts = [
        paper.title or "",
        str(meta.get("description") or ""),
        str(meta.get("why") or ""),
        " ".join(str(t) for t in (meta.get("tags") or [])),
        body,
    ]
    spatial_json = dirs["curated"] / f"{paper.slug}.json"
    if spatial_json.exists():
        try:
            data = json.loads(spatial_json.read_text(encoding="utf-8"))
            blocks = data.get("blocks") or []
            # Cap at ~25k chars for fast scanning
            pdf_chunks: list[str] = []
            total_len = 0
            for blk in blocks:
                t = str(blk.get("text") or "").strip()
                if t:
                    pdf_chunks.append(t)
                    total_len += len(t)
                    if total_len > 25000:
                        break
            text_parts.append("\n".join(pdf_chunks))
        except Exception:
            pass

    haystack = "\n".join(text_parts)
    haystack_lc = haystack.lower()

    # Collect all graph concepts & projects
    graph = build_knowledge_graph(vault)
    candidates: list[dict[str, Any]] = []
    seen_names: set[str] = set()

    for node in graph["nodes"]:
        kind = node.get("kind")
        if kind not in ("concept", "project", "chapter"):
            continue
        label = str(node.get("label") or "").strip()
        if not label or len(label) < 3:
            continue
        label_lc = label.lower()
        if label_lc in linked_lc or label_lc in seen_names:
            continue

        # Whole-word / phrase match against haystack
        pattern = re.compile(rf"(?<![a-z0-9]){re.escape(label_lc)}(?![a-z0-9])", re.I)
        matches = pattern.findall(haystack_lc)
        if not matches:
            continue

        seen_names.add(label_lc)
        in_note = bool(pattern.search(body.lower()) or pattern.search((paper.title or "").lower()))
        score = len(matches) + (5 if in_note else 0) + (2 if kind == "concept" else 1)
        candidates.append(
            {
                "name": label,
                "kind": "project" if kind in ("project", "chapter") else "concept",
                "exists_in_graph": True,
                "matches": len(matches),
                "reason": "Mentioned in notes/title" if in_note else f"Found {len(matches)}× in paper",
                "_score": score,
            }
        )

    # Also suggest frontmatter tags that aren't linked yet as potential new concepts
    for raw_tag in (meta.get("tags") or []):
        tag_str = str(raw_tag).strip()
        if not tag_str or tag_str.lower() in ("home", "paper", "to-read", "reading", "done"):
            continue
        pretty = tag_str.replace("-", " ").replace("_", " ").strip()
        if len(pretty) < 3 or pretty.lower() in linked_lc or pretty.lower() in seen_names:
            continue
        seen_names.add(pretty.lower())
        candidates.append(
            {
                "name": pretty.title() if pretty.islower() else pretty,
                "kind": "concept",
                "exists_in_graph": False,
                "matches": 1,
                "reason": "Paper tag (new concept)",
                "_score": 2,
            }
        )

    candidates.sort(key=lambda c: (-c["_score"], c["name"].lower()))
    suggestions = [{k: v for k, v in c.items() if k != "_score"} for c in candidates[:limit]]

    return {
        "slug": paper.slug,
        "linked_concepts": linked_concepts,
        "linked_projects": linked_projects,
        "suggestions": suggestions,
    }


def link_paper_concept(
    vault_path: str | Path,
    slug: str,
    concept: str,
    kind: str = "concept",
    create_note: bool = True,
) -> dict[str, Any]:
    """Immediately add a [[Concept]] or [[Project]] link to a paper's frontmatter (and optionally create concept note)."""
    clean = _unwrap_wikilink(concept).strip()
    if not clean:
        raise ValueError("Concept name must not be empty.")

    vault = Path(vault_path).resolve()
    _, target = _resolve_paper_file(vault, slug)
    original = target.read_text(encoding="utf-8")
    meta, body = parse_frontmatter(original)

    field = "projects" if kind == "project" else "concepts"
    existing_raw = meta.get(field) or []
    if not isinstance(existing_raw, list):
        existing_raw = [existing_raw]
    existing_unwrapped = {_unwrap_wikilink(x).lower() for x in existing_raw}

    if clean.lower() not in existing_unwrapped:
        existing_raw.append(f"[[{clean}]]")
        meta[field] = existing_raw

    updated = _dump_frontmatter(meta) + body
    target.write_text(updated, encoding="utf-8")

    created_concept_path: str | None = None
    if field == "concepts" and create_note:
        try:
            res = create_markdown_note(vault, "Concepts", clean)
            created_concept_path = res.get("rel_path")
        except FileExistsError:
            pass
        except Exception:
            pass

    return {
        "ok": True,
        "slug": slug,
        "concept": clean,
        "kind": kind,
        "created_concept_path": created_concept_path,
        "rel_path": target.relative_to(vault).as_posix(),
        "content": updated,
    }


def unlink_paper_concept(
    vault_path: str | Path,
    slug: str,
    concept: str,
    kind: str = "concept",
) -> dict[str, Any]:
    """Immediately remove a [[Concept]] or [[Project]] link from a paper's frontmatter."""
    clean = _unwrap_wikilink(concept).strip()
    if not clean:
        raise ValueError("Concept name must not be empty.")

    vault = Path(vault_path).resolve()
    _, target = _resolve_paper_file(vault, slug)
    original = target.read_text(encoding="utf-8")
    meta, body = parse_frontmatter(original)

    field = "projects" if kind == "project" else "concepts"
    existing_raw = meta.get(field) or []
    if isinstance(existing_raw, list):
        meta[field] = [x for x in existing_raw if _unwrap_wikilink(x).lower() != clean.lower()]

    updated = _dump_frontmatter(meta) + body
    target.write_text(updated, encoding="utf-8")
    return {
        "ok": True,
        "slug": slug,
        "concept": clean,
        "kind": kind,
        "rel_path": target.relative_to(vault).as_posix(),
        "content": updated,
    }
