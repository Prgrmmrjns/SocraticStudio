from __future__ import annotations

import base64
from pathlib import Path
import pytest

from home_app.companion import (
    CompanionHub,
    build_annotated_figure_html,
    build_comparison_matrix_html,
    build_dependency_tree_html,
    build_equation_explorer_html,
    hydrate_saved_visuals,
    save_visual_to_vault,
)
from home_app.mcp_server import TOOLS, handle_rpc


def test_companion_hub_and_visual_save(tmp_path: Path) -> None:
    hub = CompanionHub()
    slug = "test-companion-slug"
    hub.clear_state(slug)

    assert hub.get_state(slug)["stage"] == "map"
    assert hub.set_stage(slug, "probe") == "probe"
    assert hub.get_state(slug)["stage"] == "probe"
    with pytest.raises(ValueError):
        hub.set_stage(slug, "invalid_stage")

    ptr = hub.add_pointer(
        slug,
        {
            "page": 2,
            "box": {"x": 0.1, "y": 0.2, "width": 0.5, "height": 0.1},
            "rects": [],
            "matched_text": "do(T)",
            "question": "Why does graph surgery cut parents of T?",
        },
    )
    assert ptr["pin_id"] == "Q1"

    vis = hub.add_visual(
        slug=slug,
        title="Graph Surgery",
        html="<div>Animated DAG</div>",
        caption="P(Y|do(T)) vs P(Y|T)",
        linked_page=2,
    )
    assert vis.visual_id == "V1"

    # Annotated figure HTML builder
    fake_jpg = base64.b64encode(b"\xff\xd8\xff\xe0test").decode("ascii")
    fig_html = build_annotated_figure_html(
        fake_jpg,
        title="Fig 1 Architecture",
        caption="Parallel ODE + NN",
        callouts=[{"x": 0.3, "y": 0.4, "label": "ODE Core", "detail": "Mechanistic prior"}],
    )
    assert "Fig 1 Architecture" in fig_html
    assert "ODE Core" in fig_html
    assert "data:image/jpeg;base64," in fig_html

    # Save JPEG crop to inbox
    inbox_item = hub.add_inbox_item(
        slug=slug,
        kind="crop",
        page=2,
        text="Explain Fig 1",
        image_jpeg_b64=fake_jpg,
    )
    assert inbox_item.crop_path is not None
    assert Path(inbox_item.crop_path).exists()

    state = hub.get_state(slug)
    assert len(state["pointers"]) == 1
    assert len(state["visuals"]) == 1
    assert len(state["inbox"]) == 1

    # Save visual HTML to temp vault (Sources/visuals) and verify saved visual hydration
    (tmp_path / "Sources").mkdir(parents=True)
    rel = save_visual_to_vault(tmp_path, slug, vis.model_dump())
    assert rel.startswith("Sources/visuals/")
    assert (tmp_path / rel).exists()

    # Fresh session hydrates saved visuals automatically when SQLite visuals are empty
    hub.clear_state(slug)
    hydrated = hydrate_saved_visuals(tmp_path, slug)
    assert len(hydrated) == 1
    assert "Graph Surgery" in hydrated[0]["title"]
    fresh_state = hub.get_state(slug, vault_path=tmp_path)
    assert len(fresh_state["visuals"]) == 1
    assert fresh_state["visuals"][0]["html"] == "<div>Animated DAG</div>"

    # Clean up test cache state
    hub.clear_state(slug)
    if inbox_item.crop_path:
        Path(inbox_item.crop_path).unlink(missing_ok=True)


def test_mcp_server_rpc(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    init_resp = handle_rpc({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
    assert init_resp is not None
    assert init_resp["result"]["serverInfo"]["name"] == "home-mcp"
    caps = init_resp["result"]["capabilities"]
    assert "tools" in caps
    assert "resources" in caps

    list_resp = handle_rpc({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
    assert list_resp is not None
    tools = list_resp["result"]["tools"]
    assert len(tools) == 16
    by_name = {t["name"]: t for t in tools}
    names = set(by_name)
    expected_tools = {
        "open_home",
        "home_get_today_briefing",
        "home_sync_calendar",
        "home_list_papers",
        "home_get_paper_context",
        "home_point_to_pdf",
        "home_render_visual",
        "home_render_dependency_tree",
        "home_render_comparison_matrix",
        "home_render_equation_explorer",
        "home_annotate_figure",
        "home_set_stage",
        "home_get_user_inbox",
        "home_get_transfer_quiz_context",
        "home_propose_embedding",
        "home_stage_summary",
    }
    assert names == expected_tools

    # open_home MCP App metadata + Antigravity entrypoints
    open_tool = by_name["open_home"]
    assert open_tool["title"] == "Home"
    assert open_tool["_meta"]["ui"]["resourceUri"] == "ui://home/app.html"
    entrypoints = open_tool["_meta"]["com.google.antigravity/ui"]["entrypoints"]
    ep_types = {ep["type"] for ep in entrypoints}
    assert ep_types == {"aux_pane", "global"}
    assert all(ep["title"] == "Home" for ep in entrypoints)

    # tools/call open_home with {} (entrypoint launch)
    empty_call = handle_rpc(
        {
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "open_home", "arguments": {}},
        }
    )
    assert empty_call is not None
    assert empty_call["result"]["structuredContent"]["url"] == "http://127.0.0.1:3000/"
    assert empty_call["result"]["structuredContent"]["slug"] is None
    assert empty_call["result"]["structuredContent"]["path"] == "/"
    assert "http://127.0.0.1:3000/" in empty_call["result"]["content"][0]["text"]

    # tools/call open_home with {"slug": "demo"}
    slug_call = handle_rpc(
        {
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {"name": "open_home", "arguments": {"slug": "demo"}},
        }
    )
    assert slug_call is not None
    assert slug_call["result"]["structuredContent"]["url"] == "http://127.0.0.1:3000/paper/demo"
    assert slug_call["result"]["structuredContent"]["slug"] == "demo"

    # tools/call open_home with {"path": "/paper/custom"}
    path_call = handle_rpc(
        {
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {"name": "open_home", "arguments": {"path": "/paper/custom"}},
        }
    )
    assert path_call is not None
    assert path_call["result"]["structuredContent"]["url"] == "http://127.0.0.1:3000/paper/custom"
    assert path_call["result"]["structuredContent"]["path"] == "/paper/custom"

    # resources/list returns the SEP-1865 MCP App resource
    res_list = handle_rpc({"jsonrpc": "2.0", "id": 6, "method": "resources/list", "params": {}})
    assert res_list is not None
    resources = res_list["result"]["resources"]
    assert len(resources) == 1
    app_res = resources[0]
    assert app_res["uri"] == "ui://home/app.html"
    assert app_res["mimeType"] == "text/html;profile=mcp-app"
    csp = app_res["_meta"]["ui"]["csp"]
    assert "http://127.0.0.1:3000" in csp["frameDomains"]
    assert "http://127.0.0.1:8768" in csp["connectDomains"]

    # resources/read returns the single-file bundled MCP App shell
    res_read = handle_rpc(
        {
            "jsonrpc": "2.0",
            "id": 7,
            "method": "resources/read",
            "params": {"uri": "ui://home/app.html"},
        }
    )
    assert res_read is not None
    contents = res_read["result"]["contents"]
    assert len(contents) == 1
    item = contents[0]
    assert item["uri"] == "ui://home/app.html"
    assert item["mimeType"] == "text/html;profile=mcp-app"
    assert item["_meta"]["ui"]["prefersBorder"] is False
    html_text = item["text"]
    assert "<!doctype html>" in html_text.lower()
    assert 'id="studio-frame"' in html_text
    assert "home:bridge_ready" in html_text
    assert "socratic:bridge_ready" in html_text
    assert "<script src=" not in html_text.lower()
    assert "<link " not in html_text.lower()

    # Unknown resource URI returns JSON-RPC invalid params error
    bad_read = handle_rpc(
        {
            "jsonrpc": "2.0",
            "id": 8,
            "method": "resources/read",
            "params": {"uri": "ui://unknown/app.html"},
        }
    )
    assert bad_read is not None
    assert bad_read["error"]["code"] == -32602

    # HOME_MCP_APP_HTML env override works for fast UI iteration
    override_html = tmp_path / "override_app.html"
    override_html.write_text("<!doctype html><html><body>override-shell</body></html>", encoding="utf-8")
    monkeypatch.setenv("HOME_MCP_APP_HTML", str(override_html))
    override_read = handle_rpc(
        {
            "jsonrpc": "2.0",
            "id": 9,
            "method": "resources/read",
            "params": {"uri": "ui://home/app.html"},
        }
    )
    assert override_read is not None
    assert "override-shell" in override_read["result"]["contents"][0]["text"]

    # Ensure zero personal, Obsidian, Socratic, or gaming strings remain in MCP tool definitions
    for tool in TOOLS:
        desc = tool.get("description", "").lower()
        tname = tool.get("name", "").lower()
        assert "jonas" not in desc
        assert "obsidian" not in desc
        assert "socratic" not in desc
        assert "socratic" not in tname
        assert "gaming" not in desc


def test_build_dependency_tree_html_dag_cycles_and_escaping() -> None:
    html = build_dependency_tree_html(
        title='Proof of <Identifiability> & "Bounds"',
        caption="Premises -> Active Probe -> Target",
        nodes=[
            {
                "id": "p1",
                "label": "Known Mechanistic ODE f(y; theta)",
                "status": "held",
                "detail": "Assumes compartment mass conservation: dy/dt = f(y) + g(y).",
            },
            {
                "id": "p2",
                "label": "L2 Regularization on Residual phi",
                "status": "held",
                "detail": "Penalizes ||phi||_2^2 < eps so residual stays small.",
            },
            {
                "id": "c1",
                "label": "Orthogonality of Neural Residual",
                "status": "current",
                "detail": "Probe: what if g_NN absorbs theta? Check </script><script>alert(1)</script>.",
            },
            {
                "id": "g1",
                "label": "Parameter Identifiability Under Shift",
                "status": "goal",
                "detail": "Mechanistic parameters remain identifiable out-of-distribution.",
            },
        ],
        edges=[
            {"from": "p1", "to": "c1", "why": "Fixes mechanistic subspace"},
            {"source": "p2", "target": "c1", "why": "Shrinks residual norm"},
            {"from": "c1", "to": "g1", "why": "Prevents parameter stealing"},
        ],
    )

    assert "<!DOCTYPE html>" in html
    assert "Proof of &lt;Identifiability&gt; &amp; &quot;Bounds&quot;" in html
    assert "</script><script>alert(1)</script>" not in html
    assert "https://" not in html
    assert "<link " not in html
    assert 'viewBox="0 0 560' in html
    assert "#E6F6F4" in html and "#0D9488" in html
    assert "#FFF1EC" in html and "#D95F38" in html
    assert "#EDF2F7" in html and "#1E3A5F" in html
    assert "Held" in html and "Active Probe" in html and "Target" in html
    assert '"defaultId": "c1"' in html
    assert "Shrinks residual norm" in html

    # Graceful cycle handling (must not hang or crash)
    cycle_html = build_dependency_tree_html(
        title="Cyclic Feedback Loop",
        caption="",
        nodes=[
            {"id": "a", "label": "Node A", "status": "held"},
            {"id": "b", "label": "Node B", "status": "current"},
            {"id": "c", "label": "Node C", "status": "goal"},
        ],
        edges=[
            {"from": "a", "to": "b", "why": "step 1"},
            {"from": "b", "to": "c", "why": "step 2"},
            {"from": "c", "to": "a", "why": "feedback"},
        ],
    )
    assert "Node A" in cycle_html and "Node C" in cycle_html
    assert '"is_back": true' in cycle_html

    # Wide root layer (>3 nodes) wraps cleanly into sub-rows
    wide_html = build_dependency_tree_html(
        title="Wide Layer",
        caption="",
        nodes=[{"id": f"r{i}", "label": f"Premise {i}"} for i in range(5)]
        + [{"id": "t", "label": "Goal", "status": "goal"}],
        edges=[{"from": f"r{i}", "to": "t"} for i in range(5)],
    )
    assert "Premise 4" in wide_html and "Goal" in wide_html

    # Empty graph renders cleanly
    empty_html = build_dependency_tree_html(title="Empty", caption="", nodes=[], edges=[])
    assert "No dependency nodes" in empty_html


def test_build_comparison_matrix_html_and_escaping() -> None:
    html = build_comparison_matrix_html(
        title='Causal Estimators <2026> & "Tradeoffs"',
        caption="Zero-shot PFN vs Classical Doubly Robust",
        columns=[
            {"id": "dopfn", "label": "DoPFN", "subtitle": "Amortized ICL", "highlight": True},
            {"id": "dr", "label": "DR-Learner", "subtitle": "Cross-fitted MLP"},
        ],
        rows=[
            {
                "dimension": "Confounding Adjustment",
                "values": {"dopfn": "Prior-amortized graph surgery", "dr": "Explicit propensity + outcome"},
                "divergence": "DoPFN encodes adjustment in synthetic prior; DR fits per-dataset. </script><script>x()</script>",
                "takeaway": "Audit prior support before deploying DoPFN on clinical cohorts.",
            },
            {
                "dimension": "Inference Latency",
                "values": ["<40 ms forward pass", "Seconds-to-minutes cross-fit"],
                "divergence": "Single pass vs k-fold refitting.",
                "takeaway": "Ideal for interactive clinical exploration.",
            },
        ],
    )
    assert "<!DOCTYPE html>" in html
    assert "<title>Causal Estimators &lt;2026&gt; &amp; &quot;Tradeoffs&quot;</title>" in html
    assert "</script><script>x()</script>" not in html
    assert "https://" not in html
    assert "<link " not in html
    assert "Highlight diffs" in html
    assert "Key Divergence" in html
    assert "Thesis Takeaway" in html
    assert "Prior-amortized graph surgery" in html
    assert "<40 ms forward pass" in html

    empty_html = build_comparison_matrix_html(title="Empty Matrix", caption="", columns=[], rows=[])
    assert "No comparison dimensions" in empty_html


def test_build_equation_explorer_html_and_escaping() -> None:
    html = build_equation_explorer_html(
        title='Hybrid ODE <Residual> & "Loss"',
        caption="Eq. 1 + Eq. 2 decomposition",
        equation_text="dy/dt = f_mech(y, u; theta) + g_NN(y, u; phi)",
        intuition="Separates known physical conservation laws from learned residual dynamics.",
        terms=[
            {
                "id": "mech",
                "symbol": "f_mech(y, u; theta)",
                "name": "Mechanistic Core",
                "color": "teal",
                "intuition": "Encodes known physiological compartment dynamics.",
                "assumption": "Structural equations are correctly specified up to residual.",
                "failure_mode": "Misspecified compartment count biases theta. Check </script><script>alert(1)</script>.",
            },
            {
                "id": "res",
                "symbol": "g_NN(y, u; phi)",
                "name": "Neural Residual",
                "color": "coral",
                "intuition": "Captures unmodeled nonlinear perturbations.",
                "assumption": "L2 penalty keeps residual orthogonal to f_mech.",
                "failure_mode": "Parameter stealing degrades OOD rollout stability.",
            },
        ],
    )
    assert "<!DOCTYPE html>" in html
    assert "<title>Hybrid ODE &lt;Residual&gt; &amp; &quot;Loss&quot;</title>" in html
    assert "</script><script>alert(1)</script>" not in html
    assert "https://" not in html
    assert "<link " not in html
    assert "Hidden Assumption" in html
    assert "Failure Mode" in html
    assert "Mechanistic Core" in html
    assert "Neural Residual" in html
    assert '"defaultId": "mech"' in html

    empty_html = build_equation_explorer_html(title="Empty Eq", caption="", equation_text="", terms=[])
    assert "No equation or terms" in empty_html
