from __future__ import annotations

import os
from pathlib import Path
import pytest

from home_app.vault import (
    ProjectEmbeddingInput,
    VaultCommitRequest,
    WIKILINK_RE,
    append_paper_quote,
    apply_vault_commit,
    build_knowledge_graph,
    build_transfer_quiz_context,
    create_markdown_note,
    get_note_backlinks,
    list_papers,
    list_projects_and_chapters,
    preview_vault_commit,
    read_markdown_note,
    write_markdown_note,
)

_TEST_WS_ENV = (
    os.environ.get("HOME_TEST_WORKSPACE", "").strip()
    or os.environ.get("SOCRATIC_TEST_WORKSPACE", "").strip()
)
REAL_VAULT = Path(_TEST_WS_ENV) if _TEST_WS_ENV else None


def test_real_vault_papers_and_thesis_graph() -> None:
    if REAL_VAULT is None or not REAL_VAULT.exists():
        pytest.skip("Optional external test workspace not configured")
    papers = list_papers(REAL_VAULT)
    assert len(papers) >= 60
    assert any(p.slug == "gottweis-2026-coscientist" for p in papers)

    projects = list_projects_and_chapters(REAL_VAULT)
    ids = {p.id for p in projects}
    for req_id in ("Dissertation", "Chapter 1", "Chapter 2", "Chapter 3", "Chapter 5", "Chapter 7"):
        assert req_id in ids

    graph = build_knowledge_graph(REAL_VAULT)
    node_ids = {n["id"] for n in graph["nodes"]}
    assert "proj:Dissertation" in node_ids
    assert "proj:Chapter 5" in node_ids
    assert "paper:gottweis-2026-coscientist" in node_ids
    assert len(graph["edges"]) > 50


def test_non_destructive_vault_commit_and_privacy_guard(tmp_path: Path) -> None:
    (tmp_path / "Wiki" / "Papers").mkdir(parents=True)
    (tmp_path / "Projects" / "Dissertation").mkdir(parents=True)
    (tmp_path / "Docs").mkdir(parents=True)

    paper_md = tmp_path / "Wiki" / "Papers" / "demo-2026-paper.md"
    paper_md.write_text(
        "---\nstatus: to-read\ntitle: Demo Paper\n---\n\n# Notes\n\nMy precious highlight.\n\n# Socratic Dialogue Summary\n\nOld summary.\n",
        encoding="utf-8",
    )
    ch5_md = tmp_path / "Projects" / "Dissertation" / "Chapter 5.md"
    ch5_md.write_text(
        "# Summary\n\nDOCAS chapter.\n\n## Curated Knowledge Graph\n\n<!-- project-graph:start -->\nkeep\n<!-- project-graph:end -->\n",
        encoding="utf-8",
    )
    handoff_md = tmp_path / "Docs" / "Handoff.md"
    handoff_md.write_text(
        "# How this works\n\nAdd entry at top of `# Log`.\n\n# Log\n\n- 2026-12-01 old\n",
        encoding="utf-8",
    )
    (tmp_path / "Docs" / "passwords.md").write_text("secret", encoding="utf-8")

    req = VaultCommitRequest(
        paper_slug="demo-2026-paper",
        mark_done=True,
        read_date="2026-12-07",
        summary_markdown="- New Socratic insight.",
        embeddings=[
            ProjectEmbeddingInput(
                target_note="Chapter 5",
                insight="Connects ICE alignment to demo.",
                concept_links=["alignment error"],
            )
        ],
        handoff_note="Debriefed demo-2026-paper.",
        run_sync=False,
    )

    preview = preview_vault_commit(tmp_path, req)
    assert len(preview.files) == 3
    assert all(f.changed for f in preview.files)

    apply_vault_commit(tmp_path, req)

    updated_paper = paper_md.read_text(encoding="utf-8")
    assert "status: done" in updated_paper
    assert "My precious highlight." in updated_paper
    assert "New Socratic insight." in updated_paper

    updated_ch5 = ch5_md.read_text(encoding="utf-8")
    assert "## Embedded Paper Insights" in updated_ch5
    assert updated_ch5.index("## Embedded Paper Insights") < updated_ch5.index("<!-- project-graph:start -->")

    updated_handoff = handoff_md.read_text(encoding="utf-8")
    assert "Add entry at top of `# Log`." in updated_handoff
    assert "# Log\n\n- 2026-" in updated_handoff

    # Privacy guard
    with pytest.raises(PermissionError):
        preview_vault_commit(
            tmp_path,
            VaultCommitRequest(paper_slug="../../Docs/passwords", run_sync=False),
        )
    with pytest.raises(PermissionError):
        read_markdown_note(tmp_path, "Docs/passwords.md")

    # Local Markdown note read/write
    note = read_markdown_note(tmp_path, "Wiki/Papers/demo-2026-paper.md")
    assert "New Socratic insight." in note["content"]
    write_markdown_note(tmp_path, "Wiki/Papers/demo-2026-paper.md", note["content"] + "\nExtra line.\n")
    assert "Extra line." in read_markdown_note(tmp_path, "Wiki/Papers/demo-2026-paper.md")["content"]


def test_demo_workspace_dual_layout_and_graph() -> None:
    demo_dir = Path(__file__).resolve().parents[1] / "demo_workspace"
    assert demo_dir.exists()

    papers = list_papers(demo_dir)
    slugs = {p.slug for p in papers}
    assert slugs == {
        "DoPFN_Causal_ICL",
        "Hybrid_Neural_ODEs",
        "Conformal_Tabular_FMs",
        "Shortcut_Learning_Medical_AI",
    }
    assert all(p.has_pdf for p in papers)
    assert all(p.rel_path == f"Papers/{p.slug}.md" for p in papers)

    projects = list_projects_and_chapters(demo_dir)
    proj_ids = {pr.id for pr in projects}
    assert proj_ids == {
        "Causal_Tabular_FMs",
        "Hybrid_Neural_ODEs_Benchmark",
        "Trustworthy_Clinical_AI",
    }

    graph = build_knowledge_graph(demo_dir)
    nodes_by_id = {n["id"]: n for n in graph["nodes"]}
    assert len(graph["nodes"]) == 15
    assert graph["stats"]["total_nodes"] == 15
    assert graph["stats"]["papers"] == 4
    assert graph["stats"]["projects_and_chapters"] == 3
    concept_nodes = [n for n in graph["nodes"] if n["kind"] == "concept"]
    assert len(concept_nodes) == 8

    assert "paper:DoPFN_Causal_ICL" in nodes_by_id
    assert "paper:Hybrid_Neural_ODEs" in nodes_by_id
    assert "proj:Causal_Tabular_FMs" in nodes_by_id
    assert "proj:Hybrid_Neural_ODEs_Benchmark" in nodes_by_id
    assert "proj:Trustworthy_Clinical_AI" in nodes_by_id
    assert "concept:Structural_Causal_Models" in nodes_by_id
    assert "concept:Hybrid_Modeling" in nodes_by_id

    paper_node = nodes_by_id["paper:Hybrid_Neural_ODEs"]
    assert paper_node["rel_path"] == "Papers/Hybrid_Neural_ODEs.md"
    assert paper_node["degree"] >= 2
    assert "bridge_score" in paper_node
    assert len(graph["edges"]) >= 20

    # Zero broken wikilinks anywhere in demo_workspace
    all_stems = {p.stem for p in demo_dir.rglob("*.md")}
    all_rel_no_ext = {p.relative_to(demo_dir).as_posix()[:-3] for p in demo_dir.rglob("*.md")}
    for md in demo_dir.rglob("*.md"):
        txt = md.read_text(encoding="utf-8")
        for m in WIKILINK_RE.finditer(txt):
            target = m.group(1).strip()
            if target.lower().endswith(".pdf"):
                assert (demo_dir / target).exists(), f"Broken PDF link in {md}: {target}"
            else:
                short = target.split("/")[-1]
                assert target in all_rel_no_ext or short in all_stems, f"Broken link in {md}: {target}"

    # Rich cross-paper transfer context across the demo workspace
    transfer = build_transfer_quiz_context(demo_dir, topic="", limit=3)
    assert len(transfer["papers"]) == 3
    assert len(transfer["shared_concepts"]) >= 2
    assert len(transfer["shared_projects"]) >= 1
    assert "Shortcut_Learning_Medical_AI" not in {p["slug"] for p in transfer["papers"]}


def test_transfer_quiz_context_overlap_fallback_and_topic(tmp_path: Path) -> None:
    papers_dir = tmp_path / "Papers"
    papers_dir.mkdir(parents=True)

    long_notes = "A" * 850
    (papers_dir / "p1.md").write_text(
        "---\ntitle: Hybrid ODE Priors\nstatus: done\nyear: 2025\nvenue: ICML\n"
        "projects: ['[[ProjA]]']\nconcepts: ['[[Hybrid_Modeling]]', '[[Identifiability]]']\n---\n\n"
        f"# Notes\n\n{long_notes}\n\n# Socratic Dialogue Summary\n\n- L2 residual penalty preserves theta.\n",
        encoding="utf-8",
    )
    (papers_dir / "p2.md").write_text(
        "---\ntitle: Physics Residual Networks\nstatus: done\nyear: 2025\nvenue: NeurIPS\n"
        "projects: ['[[ProjA]]']\nconcepts: ['[[Hybrid_Modeling]]', '[[Identifiability]]']\n---\n\n"
        "# Notes\n\nResidual decomposition under shift.\n\n# Socratic Dialogue Summary\n\n- Orthogonality check.\n",
        encoding="utf-8",
    )
    (papers_dir / "p3.md").write_text(
        "---\ntitle: Hybrid Calibration Bounds\nstatus: done\nyear: 2026\nvenue: ICLR\n"
        "projects: ['[[ProjA]]']\nconcepts: ['[[Hybrid_Modeling]]', '[[Conformal]]']\n---\n\n"
        "# Notes\n\nSplit conformal intervals.\n",
        encoding="utf-8",
    )
    (papers_dir / "p4_unrelated.md").write_text(
        "---\ntitle: Unrelated Graph Compression\nstatus: done\nyear: 2024\nvenue: KDD\n"
        "projects: ['[[ProjZ]]']\nconcepts: ['[[Compression]]']\n---\n\n# Notes\n\nCompression notes.\n",
        encoding="utf-8",
    )
    (papers_dir / "p5_reading.md").write_text(
        "---\ntitle: Active Conformal Transfer\nstatus: reading\nyear: 2026\nvenue: AISTATS\n"
        "projects: ['[[ProjA]]']\nconcepts: ['[[Conformal]]']\n---\n\n# Notes\n\nReading note.\n",
        encoding="utf-8",
    )
    (papers_dir / "p6_unread.md").write_text(
        "---\ntitle: Unread Conformal Future\nstatus: to-read\nyear: 2026\n"
        "projects: ['[[ProjA]]']\nconcepts: ['[[Conformal]]']\n---\n\n# Notes\n\nDo not spoil.\n",
        encoding="utf-8",
    )

    # Default picks 3 done papers with highest shared concept/project overlap
    ctx = build_transfer_quiz_context(tmp_path, topic="", limit=3)
    slugs = [p["slug"] for p in ctx["papers"]]
    assert len(slugs) == 3
    assert set(slugs) == {"p1", "p2", "p3"}
    assert "Hybrid_Modeling" in ctx["shared_concepts"]
    assert "ProjA" in ctx["shared_projects"]

    p1 = next(p for p in ctx["papers"] if p["slug"] == "p1")
    assert len(p1["notes_excerpt"]) <= 600
    assert "L2 residual penalty" in p1["socratic_summary"]

    # Zero gamification fields
    forbidden = {"score", "scores", "xp", "streak", "streaks", "rating", "ratings"}
    assert not (forbidden & set(ctx.keys()))
    for p in ctx["papers"]:
        assert not (forbidden & set(p.keys()))

    # Topic filter prioritizes matching papers (including reading when fewer than limit done match)
    ctx_topic = build_transfer_quiz_context(tmp_path, topic="conformal", limit=2)
    topic_slugs = [p["slug"] for p in ctx_topic["papers"]]
    assert "p3" in topic_slugs
    assert "p5_reading" in topic_slugs
    assert "p6_unread" not in topic_slugs

    # Fallback to reading when fewer than limit done papers exist
    small_vault = tmp_path / "small"
    (small_vault / "Papers").mkdir(parents=True)
    (small_vault / "Papers" / "done1.md").write_text(
        "---\ntitle: Done Paper\nstatus: done\nconcepts: ['[[C1]]']\n---\n", encoding="utf-8"
    )
    (small_vault / "Papers" / "read1.md").write_text(
        "---\ntitle: Reading Paper\nstatus: reading\nconcepts: ['[[C1]]']\n---\n", encoding="utf-8"
    )
    (small_vault / "Papers" / "unread1.md").write_text(
        "---\ntitle: Unread Paper\nstatus: to-read\nconcepts: ['[[C1]]']\n---\n", encoding="utf-8"
    )
    small_ctx = build_transfer_quiz_context(small_vault, limit=3)
    assert {p["slug"] for p in small_ctx["papers"]} == {"done1", "read1"}
    assert small_ctx["shared_concepts"] == ["C1"]


def test_create_markdown_note_flat_and_wiki_layouts(tmp_path: Path) -> None:
    # 1. Flat layout
    flat = tmp_path / "flat_ws"
    (flat / "Papers").mkdir(parents=True)
    (flat / "Projects").mkdir(parents=True)
    (flat / "Concepts").mkdir(parents=True)

    c_res = create_markdown_note(flat, "Concepts", "Causal Graph Surgery")
    assert c_res["ok"] is True
    assert c_res["rel_path"] == "Concepts/Causal Graph Surgery.md"
    assert c_res["node_id"] == "concept:Causal Graph Surgery"
    assert (flat / c_res["rel_path"]).exists()

    p_res = create_markdown_note(flat, "Projects", "Hybrid Benchmark")
    assert p_res["rel_path"] == "Projects/Hybrid Benchmark.md"
    assert p_res["node_id"] == "proj:Hybrid Benchmark"

    paper_res = create_markdown_note(flat, "Papers", "new-2026-study")
    assert paper_res["rel_path"] == "Papers/new-2026-study.md"
    assert paper_res["node_id"] == "paper:new-2026-study"

    graph = build_knowledge_graph(flat)
    g_ids = {n["id"] for n in graph["nodes"]}
    assert c_res["node_id"] in g_ids
    assert p_res["node_id"] in g_ids
    assert paper_res["node_id"] in g_ids

    # Duplicate raises FileExistsError
    with pytest.raises(FileExistsError):
        create_markdown_note(flat, "Concepts", "Causal Graph Surgery")

    # Invalid folder raises ValueError
    with pytest.raises(ValueError):
        create_markdown_note(flat, "RandomFolder", "Foo")

    # Empty title raises ValueError
    with pytest.raises(ValueError):
        create_markdown_note(flat, "Concepts", "   ")

    # Path traversal raises PermissionError
    for bad_title in ("../escape", "../../Docs/passwords", "sub/dir", "foo\\bar"):
        with pytest.raises(PermissionError):
            create_markdown_note(flat, "Concepts", bad_title)

    # 2. Wiki layout (with >25 legacy isolated concepts to verify newly created studio concept still appears)
    wiki = tmp_path / "wiki_ws"
    (wiki / "Wiki" / "Concepts").mkdir(parents=True)
    (wiki / "Wiki" / "Papers").mkdir(parents=True)
    (wiki / "Projects").mkdir(parents=True)
    for i in range(30):
        (wiki / "Wiki" / "Concepts" / f"Legacy_{i}.md").write_text(f"# Legacy {i}\n", encoding="utf-8")

    wc_res = create_markdown_note(wiki, "Concepts", "Identifiability Gap")
    assert wc_res["rel_path"] == "Wiki/Concepts/Identifiability Gap.md"
    assert wc_res["node_id"] == "concept:Identifiability Gap"

    wiki_graph = build_knowledge_graph(wiki)
    wiki_ids = {n["id"] for n in wiki_graph["nodes"]}
    assert wc_res["node_id"] in wiki_ids
    assert "concept:Legacy_0" not in wiki_ids


def test_append_paper_quote_and_note_backlinks(tmp_path: Path) -> None:
    (tmp_path / "Wiki" / "Papers").mkdir(parents=True)
    (tmp_path / "Wiki" / "Concepts").mkdir(parents=True)
    (tmp_path / "Projects").mkdir(parents=True)
    (tmp_path / "Docs").mkdir(parents=True)
    (tmp_path / "Docs" / "passwords.md").write_text("secret", encoding="utf-8")

    # Case 1: Paper with existing # Notes followed by # Socratic Dialogue Summary and protected graph markers
    p1 = tmp_path / "Wiki" / "Papers" / "causal-2025.md"
    p1.write_text(
        "---\ntitle: Causal ICL\nstatus: reading\nprojects: ['[[ProjA]]']\nconcepts: ['[[SCM]]']\n---\n\n"
        "# Notes\n\nExisting user note.\n\n"
        "# Socratic Dialogue Summary\n\nKeep summary intact.\n\n"
        "<!-- project-graph:start -->\nprotected-block\n<!-- project-graph:end -->\n",
        encoding="utf-8",
    )

    # Case 2: Paper with NO # Notes section, but WITH a protected project-graph block
    p2 = tmp_path / "Wiki" / "Papers" / "no-notes-2025.md"
    p2.write_text(
        "---\ntitle: No Notes Paper\nstatus: to-read\n---\n\n# Summary\n\nBrief abstract.\n\n"
        "<!-- project-graph:start -->\nprotected-p2\n<!-- project-graph:end -->\n",
        encoding="utf-8",
    )

    (tmp_path / "Wiki" / "Concepts" / "SCM.md").write_text(
        "---\ntitle: SCM\n---\n\n# Definition\n\nStructural Causal Model.\n\n- [[Wiki/Papers/causal-2025]]\n",
        encoding="utf-8",
    )
    (tmp_path / "Projects" / "ProjA.md").write_text(
        "---\ntitle: Project A\n---\n\n# Overview\n\nUses [[causal-2025]] and [[SCM]].\n",
        encoding="utf-8",
    )

    papers = list_papers(tmp_path)
    p1_summary = next(p for p in papers if p.slug == "causal-2025")
    assert p1_summary.rel_path == "Wiki/Papers/causal-2025.md"

    # Append quote with optional note under existing # Notes
    res1 = append_paper_quote(
        tmp_path,
        slug="causal-2025",
        quote="Graph surgery   deletes incoming edges\ninto treatment T.",
        page=2,
        note="Key assumption for Theorem 1.",
    )
    assert res1["ok"] is True
    assert res1["rel_path"] == "Wiki/Papers/causal-2025.md"
    content1 = p1.read_text(encoding="utf-8")
    assert "Existing user note." in content1
    assert '> "Graph surgery deletes incoming edges into treatment T." — *p. 2*' in content1
    assert "> Key assumption for Theorem 1." in content1
    assert content1.index("Existing user note.") < content1.index("Graph surgery deletes")
    assert content1.index("Graph surgery deletes") < content1.index("# Socratic Dialogue Summary")
    assert "<!-- project-graph:start -->\nprotected-block\n<!-- project-graph:end -->" in content1

    # Append quote to paper without # Notes -> creates # Notes strictly before project-graph:start
    res2 = append_paper_quote(tmp_path, slug="no-notes-2025", quote="Finite sample bound.", page=4)
    assert res2["ok"] is True
    content2 = p2.read_text(encoding="utf-8")
    assert "# Notes" in content2
    assert '> "Finite sample bound." — *p. 4*' in content2
    assert content2.index("# Notes") < content2.index("<!-- project-graph:start -->")
    assert "<!-- project-graph:start -->\nprotected-p2\n<!-- project-graph:end -->" in content2

    # Validation & path guards
    with pytest.raises(ValueError):
        append_paper_quote(tmp_path, slug="causal-2025", quote="   ", page=1)
    with pytest.raises(PermissionError):
        append_paper_quote(tmp_path, slug="../../Docs/passwords", quote="x", page=1)
    with pytest.raises(FileNotFoundError):
        append_paper_quote(tmp_path, slug="nonexistent-slug", quote="x", page=1)

    # Note backlinks & outlinks
    bl = get_note_backlinks(tmp_path, "Wiki/Concepts/SCM.md")
    assert bl["rel_path"] == "Wiki/Concepts/SCM.md"
    assert bl["node_id"] == "concept:SCM"
    backlink_ids = {item["id"] for item in bl["backlinks"]}
    assert "paper:causal-2025" in backlink_ids
    assert "proj:ProjA" in backlink_ids
    paper_bl = next(item for item in bl["backlinks"] if item["id"] == "paper:causal-2025")
    assert paper_bl["slug"] == "causal-2025"
    assert paper_bl["rel_path"] == "Wiki/Papers/causal-2025.md"
    assert any(item["id"] == "paper:causal-2025" for item in bl["outlinks"])

    with pytest.raises(PermissionError):
        get_note_backlinks(tmp_path, "Docs/passwords.md")
    with pytest.raises(FileNotFoundError):
        get_note_backlinks(tmp_path, "Wiki/Concepts/Missing.md")
