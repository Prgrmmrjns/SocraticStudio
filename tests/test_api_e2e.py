from __future__ import annotations

import json
import shutil
from pathlib import Path

import pymupdf
import pytest
from fastapi.testclient import TestClient

from home_app import cli, config, server
from home_app.companion import HUB

DEMO_DIR = Path(__file__).resolve().parents[1] / "demo_workspace"


@pytest.fixture()
def isolated_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, Path]:
    cfg_dir = tmp_path / "cfg"
    monkeypatch.setattr(config, "CONFIG_DIR", cfg_dir)
    monkeypatch.setattr(config, "SETTINGS_PATH", cfg_dir / "settings.json")

    vault_copy = tmp_path / "demo_copy"
    shutil.copytree(DEMO_DIR, vault_copy)
    monkeypatch.setattr(config, "DEFAULT_VAULT_PATH", str(vault_copy))
    monkeypatch.setattr(server, "DEFAULT_VAULT_PATH", str(vault_copy))

    config.save_settings(config.StudioSettings(vault_path=str(vault_copy)))
    HUB.clear_state("Hybrid_Neural_ODEs")
    client = TestClient(server.app)
    return client, vault_copy


def test_e2e_demo_settings_stage_annotate_export_and_notes(
    isolated_client: tuple[TestClient, Path],
) -> None:
    client, vault_copy = isolated_client

    # Health & Settings
    h = client.get("/api/health")
    assert h.status_code == 200
    assert h.json()["ok"] is True
    assert h.json()["vault_exists"] is True

    # Switch to demo workspace & back
    r_demo = client.post("/api/settings/use-demo", json={"demo": True})
    assert r_demo.status_code == 200
    assert Path(r_demo.json()["settings"]["vault_path"]).name == "demo_workspace"

    r_back = client.post("/api/settings/use-demo", json={"demo": False})
    assert r_back.status_code == 200
    assert Path(r_back.json()["settings"]["vault_path"]) == vault_copy

    # Papers & Graph
    papers_resp = client.get("/api/papers")
    assert papers_resp.status_code == 200
    assert len(papers_resp.json()["papers"]) >= 2

    graph_resp = client.get("/api/graph")
    assert graph_resp.status_code == 200
    assert any(n["id"] == "paper:Hybrid_Neural_ODEs" for n in graph_resp.json()["nodes"])

    # Prepare spatial index
    prep = client.post("/api/papers/Hybrid_Neural_ODEs/prepare")
    assert prep.status_code == 200
    assert prep.json()["has_pdf"] is True
    assert prep.json()["blocks"] >= 1

    # 4-stage session progress
    st_resp = client.post(
        "/api/companion/Hybrid_Neural_ODEs/push",
        json={"action": "set_stage", "payload": {"stage": "visualize"}},
    )
    assert st_resp.status_code == 200
    assert st_resp.json()["stage"] == "visualize"
    assert client.get("/api/companion/Hybrid_Neural_ODEs/state").json()["stage"] == "visualize"

    # Point to PDF (creates Q1 pin)
    ptr_resp = client.post(
        "/api/companion/Hybrid_Neural_ODEs/push",
        json={
            "action": "point_to_pdf",
            "payload": {"page": 1, "question": "Why regularize phi with L2?"},
        },
    )
    assert ptr_resp.status_code == 200
    assert ptr_resp.json()["pointer"]["pin_id"] == "Q1"

    # Annotate figure
    ann_resp = client.post(
        "/api/companion/Hybrid_Neural_ODEs/push",
        json={
            "action": "annotate_figure",
            "payload": {
                "page": 1,
                "box": {"x": 0.05, "y": 0.05, "width": 0.9, "height": 0.45},
                "title": "Figure 1 Annotated",
                "caption": "Parallel ODE + NN",
                "callouts": [
                    {"x": 0.25, "y": 0.4, "label": "Mechanistic Core", "detail": "Known physics ODE"},
                    {"x": 0.75, "y": 0.6, "label": "Neural Residual", "detail": "L2-regularized correction"},
                ],
            },
        },
    )
    assert ann_resp.status_code == 200
    vis = ann_resp.json()["visual"]
    assert "Figure 1 Annotated" in vis["html"]
    assert "Mechanistic Core" in vis["html"]
    assert "data:image/jpeg;base64," in vis["html"]

    # Export Annotated PDF
    exp = client.get("/api/papers/Hybrid_Neural_ODEs/export-pdf")
    assert exp.status_code == 200
    assert exp.headers["content-type"] == "application/pdf"
    assert "attachment" in exp.headers.get("content-disposition", "")
    assert exp.content.startswith(b"%PDF")

    doc = pymupdf.open(stream=exp.content, filetype="pdf")
    try:
        annots = list(doc[0].annots() or [])
        assert len(annots) >= 1
    finally:
        doc.close()

    # GET / PUT /api/notes
    note_get = client.get("/api/notes", params={"path": "Papers/Hybrid_Neural_ODEs.md"})
    assert note_get.status_code == 200
    orig_content = note_get.json()["content"]
    assert "Hybrid Neural Ordinary Differential Equations" in orig_content

    updated = orig_content + "\n- E2E verified note.\n"
    note_put = client.put("/api/notes", json={"path": "Papers/Hybrid_Neural_ODEs.md", "content": updated})
    assert note_put.status_code == 200
    assert "E2E verified note." in client.get("/api/notes", params={"path": "Papers/Hybrid_Neural_ODEs.md"}).json()["content"]

    HUB.clear_state("Hybrid_Neural_ODEs")


def test_dependency_tree_transfer_context_note_create_and_cli(
    isolated_client: tuple[TestClient, Path],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, vault_copy = isolated_client

    try:
        # 1. Dependency Tree visual push action
        tree_resp = client.post(
            "/api/companion/Hybrid_Neural_ODEs/push",
            json={
                "action": "render_dependency_tree",
                "payload": {
                    "title": "Hybrid ODE Identifiability Chain",
                    "caption": "Premises -> Active Probe -> Goal",
                    "linked_page": 1,
                    "nodes": [
                        {"id": "a", "label": "Mechanistic ODE Prior", "status": "held", "detail": "Known physiology."},
                        {"id": "b", "label": "Residual Penalty", "status": "current", "detail": "Why L2 over L1?"},
                        {"id": "c", "label": "OOD Extrapolation", "status": "goal", "detail": "Stable rollout."},
                    ],
                    "edges": [
                        {"from": "a", "to": "b", "why": "Constrains residual"},
                        {"source": "b", "target": "c", "why": "Bounds drift"},
                    ],
                },
            },
        )
        assert tree_resp.status_code == 200
        vis = tree_resp.json()["visual"]
        assert vis["title"] == "Hybrid ODE Identifiability Chain"
        assert vis["linked_page"] == 1
        assert "<svg" in vis["html"]
        assert "Active Probe" in vis["html"]
        assert "Constrains residual" in vis["html"]

        state = client.get("/api/companion/Hybrid_Neural_ODEs/state").json()
        assert any(v["visual_id"] == vis["visual_id"] for v in state["visuals"])

        # 2. Cross-paper transfer quiz context API
        t_resp = client.get("/api/graph/transfer-context", params={"topic": "Hybrid", "limit": 3})
        assert t_resp.status_code == 200
        t_data = t_resp.json()
        assert t_data["topic"] == "Hybrid"
        assert "shared_concepts" in t_data
        assert "shared_projects" in t_data
        assert len(t_data["papers"]) >= 1
        assert t_data["papers"][0]["slug"] == "Hybrid_Neural_ODEs"
        assert len(t_data["papers"][0]["notes_excerpt"]) <= 600

        # 3. Quick-create local Markdown note API
        create_c = client.post(
            "/api/notes/create",
            json={"folder": "Concepts", "title": "Causal Graph Surgery"},
        )
        assert create_c.status_code == 200
        c_payload = create_c.json()
        assert c_payload["ok"] is True
        assert c_payload["node_id"] == "concept:Causal Graph Surgery"
        assert c_payload["rel_path"] == "Concepts/Causal Graph Surgery.md"

        # Immediately present in graph and readable via /api/notes
        g_nodes = {n["id"] for n in client.get("/api/graph").json()["nodes"]}
        assert c_payload["node_id"] in g_nodes
        r_note = client.get("/api/notes", params={"path": c_payload["rel_path"]})
        assert r_note.status_code == 200
        assert "# Causal Graph Surgery" in r_note.json()["content"]

        # Duplicate creation -> 409 Conflict
        dup_resp = client.post(
            "/api/notes/create",
            json={"folder": "Concepts", "title": "Causal Graph Surgery"},
        )
        assert dup_resp.status_code == 409

        # Project creation -> 200 and matches graph node_id
        create_p = client.post(
            "/api/notes/create",
            json={"folder": "Projects", "title": "Transfer Study"},
        )
        assert create_p.status_code == 200
        p_payload = create_p.json()
        assert p_payload["node_id"] == "proj:Transfer Study"
        g_nodes_after = {n["id"] for n in client.get("/api/graph").json()["nodes"]}
        assert p_payload["node_id"] in g_nodes_after

        # Path-traversal rejection -> 403 Forbidden
        trav_1 = client.post(
            "/api/notes/create",
            json={"folder": "Concepts", "title": "../../Docs/passwords"},
        )
        assert trav_1.status_code == 403
        trav_2 = client.post(
            "/api/notes/create",
            json={"folder": "Projects", "title": "../escape"},
        )
        assert trav_2.status_code == 403

        # Invalid folder / empty title -> 400 Bad Request
        bad_folder = client.post(
            "/api/notes/create",
            json={"folder": "InvalidFolder", "title": "Test"},
        )
        assert bad_folder.status_code == 400
        empty_title = client.post(
            "/api/notes/create",
            json={"folder": "Concepts", "title": "   "},
        )
        assert empty_title.status_code == 400

        # 4. CLI launcher argument parsing + --demo / --workspace with mocked uvicorn
        captured: dict[str, object] = {}

        def _fake_uvicorn_run(app_str: str, host: str, port: int, reload: bool) -> None:
            captured["app"] = app_str
            captured["host"] = host
            captured["port"] = port
            captured["reload"] = reload

        monkeypatch.setattr(cli.uvicorn, "run", _fake_uvicorn_run)
        cli.main(["--demo", "--backend-only", "--api-port", "8799"])
        assert captured == {
            "app": "home_app.server:app",
            "host": "127.0.0.1",
            "port": 8799,
            "reload": False,
        }
        assert Path(config.load_settings().vault_path) == config.DEMO_VAULT_PATH

        custom_ws = tmp_path / "custom_ws"
        custom_ws.mkdir()
        cli.main(["--workspace", str(custom_ws), "--backend-only", "--api-port", "8798"])
        assert captured["port"] == 8798
        assert Path(config.load_settings().vault_path) == custom_ws.resolve()
        assert Path(vault_copy).exists()
    finally:
        HUB.clear_state("Hybrid_Neural_ODEs")


def test_quotes_highlights_backlinks_visual_templates_saved_hydration_and_init_mcp(
    isolated_client: tuple[TestClient, Path],
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    client, vault_copy = isolated_client
    slug = "DoPFN_Causal_ICL"
    HUB.clear_state(slug)

    try:
        # 1. PaperSummary includes rel_path
        p_resp = client.get(f"/api/papers/{slug}")
        assert p_resp.status_code == 200
        assert p_resp.json()["paper"]["rel_path"] == "Papers/DoPFN_Causal_ICL.md"

        # 2. POST /api/papers/{slug}/quote
        q_resp = client.post(
            f"/api/papers/{slug}/quote",
            json={
                "quote": "DoPFN bridges this gap by pre-training explicitly on interventional pairs.",
                "page": 1,
                "note": "Core amortized causal claim",
            },
        )
        assert q_resp.status_code == 200
        q_data = q_resp.json()
        assert q_data["ok"] is True
        assert q_data["rel_path"] == "Papers/DoPFN_Causal_ICL.md"
        assert '> "DoPFN bridges this gap by pre-training explicitly on interventional pairs." — *p. 1*' in q_data["content"]
        assert "> Core amortized causal claim" in q_data["content"]
        assert q_data["content"].index("Core amortized causal claim") < q_data["content"].index("# Socratic Dialogue Summary")

        # 3. User highlight via push action -> persists & exports into annotated PDF
        hl_resp = client.post(
            f"/api/companion/{slug}/push",
            json={
                "action": "add_user_highlight",
                "payload": {
                    "page": 2,
                    "box": {"x": 0.12, "y": 0.2, "width": 0.65, "height": 0.08},
                    "rects": [{"x": 0.12, "y": 0.2, "width": 0.65, "height": 0.04}],
                    "text": "Incoming arrow Z -> T severed under graph surgery.",
                    "note": "Check backdoor criterion",
                },
            },
        )
        assert hl_resp.status_code == 200
        hl_ptr = hl_resp.json()["pointer"]
        assert hl_ptr["pin_type"] == "highlight"
        assert hl_ptr["page"] == 2
        assert hl_ptr["question"] == "Check backdoor criterion"

        exp = client.get(f"/api/papers/{slug}/export-pdf")
        assert exp.status_code == 200
        doc = pymupdf.open(stream=exp.content, filetype="pdf")
        try:
            assert len(doc) == 3
            annots_p2 = list(doc[1].annots() or [])
            assert len(annots_p2) >= 1
        finally:
            doc.close()

        # 4. GET /api/notes/backlinks
        bl_resp = client.get("/api/notes/backlinks", params={"path": "Concepts/Structural_Causal_Models.md"})
        assert bl_resp.status_code == 200
        bl_data = bl_resp.json()
        assert bl_data["node_id"] == "concept:Structural_Causal_Models"
        assert any(b["id"] == "paper:DoPFN_Causal_ICL" for b in bl_data["backlinks"])
        assert any(b["id"] == "proj:Causal_Tabular_FMs" for b in bl_data["backlinks"])

        bad_bl = client.get("/api/notes/backlinks", params={"path": "../../etc/passwd"})
        assert bad_bl.status_code == 403

        # 5. render_comparison_matrix & render_equation_explorer push actions
        cm_resp = client.post(
            f"/api/companion/{slug}/push",
            json={
                "action": "render_comparison_matrix",
                "payload": {
                    "title": "DoPFN vs DR-Learner",
                    "caption": "Estimator comparison",
                    "linked_page": 3,
                    "columns": [
                        {"id": "dopfn", "label": "DoPFN", "highlight": True},
                        {"id": "dr", "label": "DR-Learner"},
                    ],
                    "rows": [
                        {
                            "dimension": "PEHE (IHDP)",
                            "values": {"dopfn": "0.71", "dr": "0.96"},
                            "divergence": "Zero-shot prior amortization reduces variance on small n.",
                            "takeaway": "Promising for small clinical trials.",
                        }
                    ],
                },
            },
        )
        assert cm_resp.status_code == 200
        cm_vis = cm_resp.json()["visual"]
        assert "DoPFN vs DR-Learner" in cm_vis["html"]
        assert "Highlight diffs" in cm_vis["html"]

        eq_resp = client.post(
            f"/api/companion/{slug}/push",
            json={
                "action": "render_equation_explorer",
                "payload": {
                    "title": "Backdoor Adjustment Formula",
                    "caption": "Eq. 1",
                    "linked_page": 1,
                    "equation_text": "P(Y | do(T = t), X) = sum_z P(Y | T = t, X, Z = z) P(Z = z | X)",
                    "intuition": "Reweights outcomes by the marginal confounder distribution.",
                    "terms": [
                        {
                            "id": "do_t",
                            "symbol": "do(T = t)",
                            "name": "Graph Surgery Intervention",
                            "color": "teal",
                            "intuition": "Severs arrows into treatment T.",
                            "assumption": "No unmeasured confounders between T and Y.",
                            "failure_mode": "Hidden confounders leave residual backdoor bias.",
                        }
                    ],
                },
            },
        )
        assert eq_resp.status_code == 200
        eq_vis = eq_resp.json()["visual"]
        assert "Backdoor Adjustment Formula" in eq_vis["html"]
        assert "Hidden Assumption" in eq_vis["html"]

        # 6. Persistent Saved Visuals: save -> clear SQLite state -> GET state hydrates from Sources/visuals
        save_resp = client.post(f"/api/companion/{slug}/visuals/{eq_vis['visual_id']}/save")
        assert save_resp.status_code == 200
        saved_rel = save_resp.json()["rel_path"]
        assert saved_rel.startswith("Sources/visuals/")
        assert (vault_copy / saved_rel).exists()

        HUB.clear_state(slug)
        reloaded_state = client.get(f"/api/companion/{slug}/state").json()
        assert len(reloaded_state["visuals"]) == 1
        assert reloaded_state["visuals"][0]["title"] == "Backdoor Adjustment Formula"

        # 7. CLI init-mcp print & safe merge --write
        capsys.readouterr()
        cli.main(["init-mcp", "--client", "antigravity"])
        out_json = json.loads(capsys.readouterr().out)
        assert "home" in out_json["mcpServers"]
        assert "home-mcp" in out_json["mcpServers"]["home"]["command"]

        cfg_file = tmp_path / "mcp_config.json"
        cfg_file.write_text(
            json.dumps({"mcpServers": {"existing-tool": {"command": "/usr/bin/echo", "args": []}}, "theme": "light"}),
            encoding="utf-8",
        )
        cli.main(["init-mcp", "--client", "cursor", "--write", "--config-path", str(cfg_file)])
        merged = json.loads(cfg_file.read_text(encoding="utf-8"))
        assert merged["theme"] == "light"
        assert "existing-tool" in merged["mcpServers"]
        assert "home" in merged["mcpServers"]

        # 8. CLI install-plugin generates valid Antigravity plugin bundle
        plugin_dir = tmp_path / "plugins" / "home"
        capsys.readouterr()
        cli.main(["install-plugin", "--dir", str(plugin_dir)])
        install_out = capsys.readouterr().out
        assert "Home" in install_out
        assert "side pane" in install_out.lower()

        plugin_json = json.loads((plugin_dir / "plugin.json").read_text(encoding="utf-8"))
        assert plugin_json["name"] == "home"
        assert "Antigravity chat bridge" in plugin_json["description"]
        assert plugin_json["logo"] == "assets/logo.svg"

        plugin_mcp = json.loads((plugin_dir / "mcp_config.json").read_text(encoding="utf-8"))
        assert "home" in plugin_mcp["mcpServers"]
        assert "home-mcp" in plugin_mcp["mcpServers"]["home"]["command"]
        assert plugin_mcp["mcpServers"]["home"]["args"] == []

        logo_svg = (plugin_dir / "assets" / "logo.svg").read_text(encoding="utf-8")
        assert "<svg" in logo_svg
        assert "</svg>" in logo_svg
    finally:
        HUB.clear_state(slug)
