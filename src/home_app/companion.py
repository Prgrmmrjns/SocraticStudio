"""Per-slug Companion Hub, SQLite session state, interactive Visual Blackboard storage, and inbox."""

from __future__ import annotations

import base64
from collections import deque
import html as html_lib
import json
import re
import sqlite3
import textwrap
import time
from pathlib import Path
from typing import Any

from fastapi import WebSocket
from pydantic import BaseModel, Field

from .config import CACHE_DIR, load_settings
from .vault import _assert_safe_path, resolve_vault_dirs

VALID_STAGES = ("blank", "reading", "socratic", "done", "map", "probe", "visualize", "embed")


class VisualItem(BaseModel):
    visual_id: str
    title: str
    caption: str = ""
    html: str
    linked_page: int | None = None
    linked_block_id: str | None = None
    created_at: float = Field(default_factory=time.time)


class InboxItem(BaseModel):
    id: str
    slug: str
    kind: str  # "crop" | "selection" | "reply"
    page: int | None = None
    text: str = ""
    crop_path: str | None = None
    created_at: float = Field(default_factory=time.time)


def _get_conn() -> sqlite3.Connection:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(CACHE_DIR / "index.db"), check_same_thread=False)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS companion_state (
            slug TEXT PRIMARY KEY,
            state_json TEXT NOT NULL,
            updated_at REAL NOT NULL
        )
        """
    )
    conn.commit()
    return conn


def _default_state() -> dict[str, Any]:
    return {
        "stage": "map",
        "pointers": [],
        "visuals": [],
        "messages": [],
        "embeddings": [],
        "summary_points": [],
        "inbox": [],
    }


class CompanionHub:
    def __init__(self) -> None:
        self._connections: dict[str, list[WebSocket]] = {}

    def get_state(
        self,
        slug: str,
        vault_path: str | Path | None = None,
        hydrate_saved: bool = True,
    ) -> dict[str, Any]:
        conn = _get_conn()
        row = conn.execute(
            "SELECT state_json FROM companion_state WHERE slug = ?", (slug,)
        ).fetchone()
        base = _default_state()
        if row:
            try:
                data = json.loads(row[0])
                if isinstance(data, dict):
                    base.update(data)
            except Exception:
                base = _default_state()
        if hydrate_saved and not base.get("visuals"):
            try:
                vp = vault_path if vault_path is not None else load_settings().vault_path
                saved = hydrate_saved_visuals(vp, slug)
                if saved:
                    base["visuals"] = saved
            except Exception:
                pass
        return base

    def _save_state(self, slug: str, state: dict[str, Any]) -> None:
        conn = _get_conn()
        with conn:
            conn.execute(
                "INSERT OR REPLACE INTO companion_state (slug, state_json, updated_at) VALUES (?, ?, ?)",
                (slug, json.dumps(state), time.time()),
            )

    async def connect(self, slug: str, ws: WebSocket) -> None:
        await ws.accept()
        self._connections.setdefault(slug, []).append(ws)
        state = self.get_state(slug)
        await ws.send_json({"type": "companion_sync", "state": state})

    def disconnect(self, slug: str, ws: WebSocket) -> None:
        conns = self._connections.get(slug)
        if not conns:
            return
        self._connections[slug] = [c for c in conns if c is not ws]

    def client_count(self, slug: str) -> int:
        return len(self._connections.get(slug, []))

    async def broadcast(self, slug: str, event: dict[str, Any]) -> None:
        conns = list(self._connections.get(slug, []))
        dead: list[WebSocket] = []
        for ws in conns:
            try:
                await ws.send_json(event)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(slug, ws)

    def add_pointer(self, slug: str, ptr: dict[str, Any]) -> dict[str, Any]:
        state = self.get_state(slug, hydrate_saved=False)
        if not ptr.get("pin_id"):
            ptr["pin_id"] = f"Q{len(state['pointers']) + 1}"
        state["pointers"].append(ptr)
        self._save_state(slug, state)
        return ptr

    def add_visual(
        self,
        slug: str,
        title: str,
        html: str,
        caption: str = "",
        linked_page: int | None = None,
        linked_block_id: str | None = None,
    ) -> VisualItem:
        state = self.get_state(slug, hydrate_saved=False)
        vid = f"V{len(state['visuals']) + 1}"
        item = VisualItem(
            visual_id=vid,
            title=title,
            caption=caption,
            html=html,
            linked_page=linked_page,
            linked_block_id=linked_block_id,
        )
        state["visuals"].append(item.model_dump())
        self._save_state(slug, state)
        return item

    def add_message(
        self,
        slug: str,
        role: str,
        text: str,
        pointer_id: str | None = None,
        visual_id: str | None = None,
    ) -> dict[str, Any]:
        state = self.get_state(slug, hydrate_saved=False)
        msg = {
            "id": f"M{len(state['messages']) + 1}-{int(time.time() * 1000)}",
            "role": role,
            "text": text,
            "pointer_id": pointer_id,
            "visual_id": visual_id,
            "created_at": time.time(),
        }
        state["messages"].append(msg)
        self._save_state(slug, state)
        return msg

    def add_embedding(self, slug: str, emb: dict[str, Any]) -> dict[str, Any]:
        state = self.get_state(slug, hydrate_saved=False)
        state["embeddings"].append(emb)
        self._save_state(slug, state)
        return emb

    def add_summary_point(self, slug: str, point: str) -> str:
        state = self.get_state(slug, hydrate_saved=False)
        if point not in state["summary_points"]:
            state["summary_points"].append(point)
        self._save_state(slug, state)
        return point

    def add_inbox_item(
        self,
        slug: str,
        kind: str,
        text: str = "",
        page: int | None = None,
        image_jpeg_b64: str | None = None,
    ) -> InboxItem:
        crop_path: str | None = None
        if image_jpeg_b64:
            inbox_dir = CACHE_DIR / "inbox"
            inbox_dir.mkdir(parents=True, exist_ok=True)
            safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", slug)
            fname = f"{safe_slug}_{int(time.time() * 1000)}.jpg"
            out_file = inbox_dir / fname
            out_file.write_bytes(base64.b64decode(image_jpeg_b64))
            crop_path = str(out_file)

        state = self.get_state(slug, hydrate_saved=False)
        item = InboxItem(
            id=f"IN{len(state['inbox']) + 1}",
            slug=slug,
            kind=kind,
            page=page,
            text=text,
            crop_path=crop_path,
        )
        state["inbox"].append(item.model_dump())
        self._save_state(slug, state)
        return item

    def set_stage(self, slug: str, stage: str) -> str:
        cleaned = stage.strip().lower()
        if cleaned not in VALID_STAGES:
            raise ValueError(f"Invalid stage '{stage}'. Expected one of: {', '.join(VALID_STAGES)}")
        state = self.get_state(slug, hydrate_saved=False)
        state["stage"] = cleaned
        self._save_state(slug, state)
        return cleaned

    def clear_state(self, slug: str) -> None:
        self._save_state(slug, _default_state())


def build_annotated_figure_html(
    image_jpeg_b64: str,
    title: str,
    caption: str,
    callouts: list[dict[str, Any]],
) -> str:
    """Build a self-contained interactive HTML+SVG figure callout visual."""
    safe_title = html_lib.escape(title or "Annotated Figure")
    safe_caption = html_lib.escape(caption or "")
    items_json = json.dumps(
        [
            {
                "idx": i + 1,
                "x": max(0.02, min(0.98, float(c.get("x", 0.5)))),
                "y": max(0.02, min(0.98, float(c.get("y", 0.5)))),
                "label": str(c.get("label") or f"Point {i + 1}"),
                "detail": str(c.get("detail") or ""),
                "color": "#D95F38" if i % 2 == 0 else "#0D9488",
            }
            for i, c in enumerate(callouts)
        ]
    )
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{safe_title}</title>
<style>
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; padding: 14px; background: #FAFAF8; color: #1E293B; font-family: -apple-system, BlinkMacSystemFont, "Inter", sans-serif; }}
  .wrap {{ max-width: 100%; }}
  .hdr {{ margin-bottom: 10px; }}
  .hdr h3 {{ margin: 0 0 3px 0; font-size: 14px; font-weight: 600; color: #1E3A5F; }}
  .hdr p {{ margin: 0; font-size: 12px; color: #64748B; }}
  .fig-box {{ position: relative; width: 100%; border-radius: 12px; overflow: hidden; border: 1px solid #E2E8F0; background: #FFFFFF; box-shadow: 0 1px 3px rgba(15,23,42,0.06); }}
  .fig-box img {{ display: block; width: 100%; height: auto; user-select: none; }}
  .overlay {{ position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }}
  .pin {{ position: absolute; transform: translate(-50%, -50%); width: 26px; height: 26px; border-radius: 999px; color: #fff; font-size: 11px; font-weight: 700; border: 2px solid #fff; cursor: pointer; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 8px rgba(0,0,0,0.22); transition: transform 0.18s ease, box-shadow 0.18s ease; pointer-events: auto; }}
  .pin::after {{ content: ""; position: absolute; inset: -5px; border-radius: 999px; border: 2px solid currentColor; opacity: 0.35; animation: pulse 2s infinite; }}
  .pin.active {{ transform: translate(-50%, -50%) scale(1.18); box-shadow: 0 0 0 4px rgba(13,148,136,0.22); }}
  @keyframes pulse {{ 0% {{ transform: scale(0.95); opacity: 0.55; }} 70% {{ transform: scale(1.3); opacity: 0; }} 100% {{ transform: scale(0.95); opacity: 0; }} }}
  .legend {{ margin-top: 12px; display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 8px; }}
  .card {{ background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 10px; padding: 10px 12px; cursor: pointer; transition: border-color 0.15s ease, box-shadow 0.15s ease; }}
  .card.active {{ border-color: #0D9488; box-shadow: 0 0 0 3px rgba(13,148,136,0.12); }}
  .card-top {{ display: flex; align-items: center; gap: 7px; margin-bottom: 4px; }}
  .badge {{ width: 20px; height: 20px; border-radius: 999px; color: #fff; font-size: 11px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }}
  .card-title {{ font-size: 12.5px; font-weight: 600; color: #0F172A; }}
  .card-detail {{ font-size: 12px; line-height: 1.45; color: #475569; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="hdr">
    <h3>{safe_title}</h3>
    {f'<p>{safe_caption}</p>' if safe_caption else ''}
  </div>
  <div class="fig-box" id="figBox">
    <img src="data:image/jpeg;base64,{image_jpeg_b64}" alt="{safe_title}" />
    <svg class="overlay" viewBox="0 0 1000 1000" preserveAspectRatio="none" id="leaderSvg"></svg>
  </div>
  <div class="legend" id="legend"></div>
</div>
<script>
(function() {{
  const callouts = {items_json};
  const figBox = document.getElementById("figBox");
  const svg = document.getElementById("leaderSvg");
  const legend = document.getElementById("legend");
  let activeIdx = callouts.length ? 1 : null;

  function render() {{
    figBox.querySelectorAll(".pin").forEach(el => el.remove());
    svg.innerHTML = "";
    legend.innerHTML = "";

    callouts.forEach(c => {{
      const px = c.x * 1000;
      const py = c.y * 1000;
      const lx = c.x > 0.72 ? px - 95 : px + 95;
      const ly = c.y < 0.2 ? py + 70 : py - 70;

      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", px);
      line.setAttribute("y1", py);
      line.setAttribute("x2", lx);
      line.setAttribute("y2", ly);
      line.setAttribute("stroke", c.color);
      line.setAttribute("stroke-width", activeIdx === c.idx ? "3.5" : "2");
      line.setAttribute("stroke-dasharray", "6 4");
      line.setAttribute("opacity", activeIdx === c.idx ? "0.95" : "0.55");
      svg.appendChild(line);

      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("cx", lx);
      dot.setAttribute("cy", ly);
      dot.setAttribute("r", "6");
      dot.setAttribute("fill", c.color);
      svg.appendChild(dot);

      const pin = document.createElement("button");
      pin.className = "pin" + (activeIdx === c.idx ? " active" : "");
      pin.style.left = (c.x * 100) + "%";
      pin.style.top = (c.y * 100) + "%";
      pin.style.background = c.color;
      pin.style.color = "#fff";
      pin.textContent = String(c.idx);
      pin.title = c.label;
      pin.onclick = () => {{ activeIdx = c.idx; render(); }};
      figBox.appendChild(pin);

      const card = document.createElement("div");
      card.className = "card" + (activeIdx === c.idx ? " active" : "");
      card.onclick = () => {{ activeIdx = c.idx; render(); }};
      card.innerHTML = `
        <div class="card-top">
          <span class="badge" style="background:${{c.color}}">${{c.idx}}</span>
          <span class="card-title"></span>
        </div>
        <div class="card-detail"></div>
      `;
      card.querySelector(".card-title").textContent = c.label;
      card.querySelector(".card-detail").textContent = c.detail;
      legend.appendChild(card);
    }});
  }}
  render();
}})();
</script>
</body>
</html>"""


def _split_layer_rows(items: list[str]) -> list[list[str]]:
    """Wrap a topological layer into balanced rows of at most 3 nodes."""
    n = len(items)
    if n <= 3:
        return [items] if items else []
    if n == 4:
        return [items[:2], items[2:]]
    return [items[i : i + 3] for i in range(0, n, 3)]


def build_dependency_tree_html(
    title: str,
    caption: str,
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
) -> str:
    """Build a self-contained Distill-style interactive SVG+HTML Dependency Tree DAG."""
    safe_title = html_lib.escape(title or "Dependency Tree")
    safe_caption = html_lib.escape(caption or "")

    valid_statuses = {"held", "current", "goal"}
    norm_nodes: list[dict[str, Any]] = []
    node_map: dict[str, dict[str, Any]] = {}
    orig_idx: dict[str, int] = {}

    for idx, raw in enumerate(nodes or []):
        if not isinstance(raw, dict):
            continue
        nid = str(raw.get("id") or f"node_{idx + 1}").strip()
        if not nid or nid in node_map:
            continue
        label = str(raw.get("label") or nid).strip() or nid
        raw_status = str(raw.get("status") or "held").strip().lower()
        status = raw_status if raw_status in valid_statuses else "held"
        detail = str(raw.get("detail") or "").strip()
        rec = {"id": nid, "label": label, "status": status, "detail": detail}
        norm_nodes.append(rec)
        node_map[nid] = rec
        orig_idx[nid] = len(orig_idx)

    norm_edges: list[dict[str, str]] = []
    seen_edges: set[tuple[str, str]] = set()
    for raw in edges or []:
        if not isinstance(raw, dict):
            continue
        src_val = raw.get("from") if raw.get("from") is not None else raw.get("source")
        dst_val = raw.get("to") if raw.get("to") is not None else raw.get("target")
        src = str(src_val or "").strip()
        dst = str(dst_val or "").strip()
        if not src or not dst or src == dst:
            continue
        if src not in node_map or dst not in node_map:
            continue
        key = (src, dst)
        if key in seen_edges:
            continue
        seen_edges.add(key)
        norm_edges.append({"from": src, "to": dst, "why": str(raw.get("why") or "").strip()})

    order = [n["id"] for n in norm_nodes]
    out_adj: dict[str, list[str]] = {nid: [] for nid in order}
    in_adj: dict[str, list[str]] = {nid: [] for nid in order}
    in_deg: dict[str, int] = {nid: 0 for nid in order}
    for e in norm_edges:
        out_adj[e["from"]].append(e["to"])
        in_adj[e["to"]].append(e["from"])
        in_deg[e["to"]] += 1

    # Kahn's algorithm with longest-path layering + graceful cycle resolution
    layer: dict[str, int] = {nid: 0 for nid in order}
    rem_deg = dict(in_deg)
    queue: deque[str] = deque([nid for nid in order if rem_deg[nid] == 0])
    visited: set[str] = set()

    while queue:
        u = queue.popleft()
        visited.add(u)
        for v in out_adj[u]:
            if layer[u] + 1 > layer[v]:
                layer[v] = layer[u] + 1
            rem_deg[v] -= 1
            if rem_deg[v] == 0:
                queue.append(v)

    # Resolve any nodes trapped in cycles without looping infinitely
    while len(visited) < len(order):
        unvisited = [nid for nid in order if nid not in visited]
        seed = min(unvisited, key=lambda nid: (rem_deg[nid], orig_idx[nid]))
        pred_layers = [layer[p] for p in in_adj[seed] if p in visited]
        layer[seed] = (max(pred_layers) + 1) if pred_layers else 0
        visited.add(seed)
        sub_q: deque[str] = deque([seed])
        while sub_q:
            curr = sub_q.popleft()
            for v in out_adj[curr]:
                if v not in visited:
                    if layer[curr] + 1 > layer[v]:
                        layer[v] = layer[curr] + 1
                    rem_deg[v] -= 1
                    if rem_deg[v] <= 0:
                        visited.add(v)
                        sub_q.append(v)

    # Push terminal goal nodes to the bottom layer so targets anchor the tree cleanly
    max_layer = max(layer.values(), default=0)
    if max_layer > 0:
        for nid in order:
            if node_map[nid]["status"] == "goal" and not out_adj[nid]:
                layer[nid] = max_layer

    # Group into topological layers, order by predecessor barycenter, wrap >3 nodes/row
    layers_grouped: dict[int, list[str]] = {}
    for nid in order:
        layers_grouped.setdefault(layer[nid], []).append(nid)

    rows: list[list[str]] = []
    x_rank: dict[str, float] = {}
    for l_idx in sorted(layers_grouped.keys()):
        group = layers_grouped[l_idx]
        if l_idx > 0:
            def _bary(nid: str) -> tuple[float, int]:
                preds = [x_rank[p] for p in in_adj[nid] if p in x_rank]
                return (sum(preds) / len(preds) if preds else float(orig_idx[nid]), orig_idx[nid])
            group.sort(key=_bary)
        for sub_row in _split_layer_rows(group):
            rows.append(sub_row)
            count = len(sub_row)
            for pos, nid in enumerate(sub_row):
                x_rank[nid] = (pos + 0.5) / max(1, count)

    # Compute responsive top-to-bottom SVG coordinates (crisp at 460px AND 700px+)
    canvas_w = 560.0
    gap_x = 16.0
    gap_y = 54.0
    pad_top = 20.0
    pad_bottom = 24.0

    layout_nodes: list[dict[str, Any]] = []
    pos_map: dict[str, dict[str, Any]] = {}
    cur_y = pad_top

    for r_idx, row in enumerate(rows):
        k = len(row)
        node_w = 276.0 if k == 1 else (248.0 if k == 2 else 160.0)
        max_chars = 30 if k == 1 else (26 if k == 2 else 17)
        total_w = k * node_w + (k - 1) * gap_x
        start_x = (canvas_w - total_w) / 2.0

        wrapped_per_node: list[list[str]] = []
        heights: list[float] = []
        for nid in row:
            lbl = node_map[nid]["label"]
            lines = textwrap.wrap(
                lbl,
                width=max_chars,
                break_long_words=True,
                break_on_hyphens=True,
            ) or [lbl]
            if len(lines) > 4:
                tail = lines[3][: max(3, max_chars - 1)].rstrip() + "…"
                lines = lines[:3] + [tail]
            wrapped_per_node.append(lines)
            heights.append(max(74.0, 36.0 + len(lines) * 16.5 + 12.0))

        row_h = max(heights) if heights else 74.0
        for col_idx, nid in enumerate(row):
            x = start_x + col_idx * (node_w + gap_x)
            rec = {
                **node_map[nid],
                "x": round(x, 1),
                "y": round(cur_y, 1),
                "w": round(node_w, 1),
                "h": round(row_h, 1),
                "cx": round(x + node_w / 2.0, 1),
                "cy": round(cur_y + row_h / 2.0, 1),
                "row": r_idx,
                "lines": wrapped_per_node[col_idx],
            }
            layout_nodes.append(rec)
            pos_map[nid] = rec
        cur_y += row_h + gap_y

    canvas_h = max(140.0, cur_y - gap_y + pad_bottom) if rows else 140.0

    # Compute smooth cubic Bezier curves & midpoint label coords for each edge
    layout_edges: list[dict[str, Any]] = []
    for e_idx, e in enumerate(norm_edges):
        u = pos_map[e["from"]]
        v = pos_map[e["to"]]
        is_back = False

        if v["row"] > u["row"]:
            x1, y1 = u["cx"], u["y"] + u["h"]
            x2, y2 = v["cx"], v["y"] - 5.0
            span = v["row"] - u["row"]
            if span > 1 and abs(x1 - x2) < 95.0:
                bow = -64.0 if (x1 + x2) / 2.0 < canvas_w / 2.0 else 64.0
                cx1, cy1 = x1 + bow, y1 + (y2 - y1) * 0.34
                cx2, cy2 = x2 + bow, y2 - (y2 - y1) * 0.34
            else:
                dy = max(24.0, (y2 - y1) * 0.5)
                cx1, cy1 = x1, y1 + dy
                cx2, cy2 = x2, y2 - dy
            path_d = (
                f"M {x1:.1f} {y1:.1f} "
                f"C {cx1:.1f} {cy1:.1f}, {cx2:.1f} {cy2:.1f}, {x2:.1f} {y2:.1f}"
            )
            mx = 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2
            my = 0.125 * y1 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y2
        elif v["row"] == u["row"]:
            if v["cx"] >= u["cx"]:
                x1, y1 = u["x"] + u["w"], u["cy"]
                x2, y2 = v["x"] - 5.0, v["cy"]
            else:
                x1, y1 = u["x"], u["cy"]
                x2, y2 = v["x"] + v["w"] + 5.0, v["cy"]
            arc_y = min(u["y"], v["y"]) - 22.0 if abs(v["cx"] - u["cx"]) > u["w"] + gap_x + 12 else u["cy"]
            cx1, cy1 = (x1 + x2) / 2.0, arc_y
            cx2, cy2 = (x1 + x2) / 2.0, arc_y
            path_d = (
                f"M {x1:.1f} {y1:.1f} "
                f"C {cx1:.1f} {cy1:.1f}, {cx2:.1f} {cy2:.1f}, {x2:.1f} {y2:.1f}"
            )
            mx = 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2
            my = 0.125 * y1 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y2
        else:
            # Back-edge (cycle): smooth dashed side arc
            is_back = True
            go_right = (u["cx"] + v["cx"]) / 2.0 >= canvas_w / 2.0
            if go_right:
                x1, y1 = u["x"] + u["w"], u["cy"]
                x2, y2 = v["x"] + v["w"] + 5.0, v["cy"]
                ctrl_x = min(canvas_w - 8.0, max(x1, x2) + 46.0)
            else:
                x1, y1 = u["x"], u["cy"]
                x2, y2 = v["x"] - 5.0, v["cy"]
                ctrl_x = max(8.0, min(x1, x2) - 46.0)
            cx1, cy1 = ctrl_x, y1
            cx2, cy2 = ctrl_x, y2
            path_d = (
                f"M {x1:.1f} {y1:.1f} "
                f"C {cx1:.1f} {cy1:.1f}, {cx2:.1f} {cy2:.1f}, {x2:.1f} {y2:.1f}"
            )
            mx = 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2
            my = 0.125 * y1 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y2

        layout_edges.append(
            {
                "idx": e_idx,
                "from": e["from"],
                "to": e["to"],
                "why": e["why"],
                "d": path_d,
                "mx": round(mx, 1),
                "my": round(my, 1),
                "is_back": is_back,
            }
        )

    # Default selection: first "current" node, else first "goal", else first node
    default_id = next(
        (n["id"] for n in layout_nodes if n["status"] == "current"),
        next(
            (n["id"] for n in layout_nodes if n["status"] == "goal"),
            layout_nodes[0]["id"] if layout_nodes else None,
        ),
    )

    graph_payload = json.dumps(
        {
            "width": canvas_w,
            "height": round(canvas_h, 1),
            "nodes": layout_nodes,
            "edges": layout_edges,
            "defaultId": default_id,
        },
        ensure_ascii=False,
    ).replace("</", "<\\/")

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{safe_title}</title>
<style>
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    padding: 14px;
    background: #FAFAF8;
    color: #1E293B;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
  }}
  .wrap {{ max-width: 720px; margin: 0 auto; }}
  .hdr {{ display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 10px; }}
  .hdr-text {{ min-width: 0; flex: 1; }}
  .hdr h3 {{ margin: 0 0 3px 0; font-size: 14.5px; font-weight: 650; color: #1E3A5F; letter-spacing: -0.01em; }}
  .hdr p {{ margin: 0; font-size: 12px; color: #64748B; line-height: 1.4; }}
  .legend-bar {{ display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }}
  .leg-pill {{
    display: inline-flex; align-items: center; gap: 5px;
    font-size: 10.5px; font-weight: 600; padding: 3px 8px; border-radius: 999px;
    border: 1px solid transparent; letter-spacing: 0.01em;
  }}
  .leg-pill .dot {{ width: 7px; height: 7px; border-radius: 999px; flex-shrink: 0; }}
  .leg-held {{ background: #E6F6F4; color: #0F766E; border-color: #99E2D8; }}
  .leg-held .dot {{ background: #0D9488; }}
  .leg-current {{ background: #FFF1EC; color: #C2410C; border-color: #F6BFA9; }}
  .leg-current .dot {{ background: #D95F38; }}
  .leg-goal {{ background: #EDF2F7; color: #1E3A5F; border-color: #CBD5E1; }}
  .leg-goal .dot {{ background: #1E3A5F; }}
  .stage-card {{
    position: relative;
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 14px;
    padding: 8px 6px;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
    overflow: hidden;
  }}
  svg#dagSvg {{ width: 100%; height: auto; display: block; overflow: visible; }}
  .dag-node {{ cursor: pointer; transition: opacity 0.18s ease; }}
  .dag-node .node-box {{ transition: filter 0.18s ease, stroke-width 0.18s ease; }}
  .dag-node:hover .node-box {{ filter: drop-shadow(0 3px 8px rgba(15, 23, 42, 0.10)); }}
  .dag-node.selected .node-box {{ filter: drop-shadow(0 4px 12px rgba(30, 58, 95, 0.16)); stroke-width: 2.4; }}
  .dag-node.dimmed {{ opacity: 0.34; }}
  .pulse-ring {{
    fill: none;
    stroke: #D95F38;
    stroke-width: 2;
    pointer-events: none;
    animation: probePulse 2.2s ease-out infinite;
  }}
  @keyframes probePulse {{
    0% {{ opacity: 0.65; stroke-width: 2; }}
    65% {{ opacity: 0.08; stroke-width: 6; }}
    100% {{ opacity: 0.65; stroke-width: 2; }}
  }}
  .dag-edge {{ transition: opacity 0.18s ease; cursor: pointer; }}
  .dag-edge.dimmed {{ opacity: 0.20; }}
  .edge-path {{ fill: none; transition: stroke 0.18s ease, stroke-width 0.18s ease; }}
  .edge-hit {{ fill: none; stroke: transparent; stroke-width: 16; }}
  .edge-pill {{ cursor: pointer; transition: opacity 0.18s ease; }}
  .edge-pill rect {{ transition: fill 0.15s ease, stroke 0.15s ease; }}
  .edge-tooltip {{
    position: absolute;
    z-index: 10;
    pointer-events: none;
    background: #1E293B;
    color: #FAFAF8;
    font-size: 11.5px;
    line-height: 1.35;
    padding: 6px 10px;
    border-radius: 8px;
    max-width: 260px;
    box-shadow: 0 6px 18px rgba(15, 23, 42, 0.22);
    opacity: 0;
    transform: translate(-50%, -115%);
    transition: opacity 0.14s ease;
  }}
  .edge-tooltip.visible {{ opacity: 1; }}
  .detail-card {{
    margin-top: 12px;
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 12px;
    padding: 13px 15px;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
  }}
  .detail-top {{ display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }}
  .detail-title-row {{ display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }}
  .status-badge {{
    display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
    font-size: 10.5px; font-weight: 700; letter-spacing: 0.02em;
  }}
  .badge-held {{ background: #E6F6F4; color: #0D9488; border: 1px solid #0D9488; }}
  .badge-current {{ background: #FFF1EC; color: #D95F38; border: 1px solid #D95F38; }}
  .badge-goal {{ background: #EDF2F7; color: #1E3A5F; border: 1px solid #1E3A5F; }}
  .badge-edge {{ background: #F1F5F9; color: #475569; border: 1px solid #CBD5E1; }}
  .detail-title {{ font-size: 13.5px; font-weight: 650; color: #0F172A; }}
  .reset-btn {{
    background: #FAFAF8; border: 1px solid #E2E8F0; color: #475569;
    font-size: 11px; font-weight: 500; padding: 3px 9px; border-radius: 999px; cursor: pointer;
  }}
  .reset-btn:hover {{ background: #F1F5F9; color: #0F172A; }}
  .detail-body {{ font-size: 12.5px; line-height: 1.55; color: #334155; margin: 0; white-space: pre-wrap; }}
  .detail-muted {{ color: #94A3B8; font-style: italic; }}
  .rel-section {{ margin-top: 10px; padding-top: 9px; border-top: 1px solid #F1F5F9; display: flex; flex-direction: column; gap: 6px; }}
  .rel-row {{ display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 11.5px; }}
  .rel-lbl {{ color: #64748B; font-weight: 600; font-size: 11px; min-width: 74px; }}
  .rel-chip {{
    display: inline-flex; align-items: center; gap: 5px;
    background: #FAFAF8; border: 1px solid #E2E8F0; border-radius: 8px;
    padding: 3px 8px; font-size: 11.5px; color: #1E293B; cursor: pointer;
    transition: border-color 0.14s ease, background 0.14s ease;
  }}
  .rel-chip:hover {{ border-color: #0D9488; background: #F0FDFA; }}
  .rel-why {{ color: #64748B; font-size: 11px; }}
  .empty {{ padding: 28px 16px; text-align: center; color: #64748B; font-size: 12.5px; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="hdr">
    <div class="hdr-text">
      <h3>{safe_title}</h3>
      {f'<p>{safe_caption}</p>' if safe_caption else ''}
    </div>
    <div class="legend-bar" aria-label="Node statuses">
      <span class="leg-pill leg-held"><span class="dot"></span>Held</span>
      <span class="leg-pill leg-current"><span class="dot"></span>Active Probe</span>
      <span class="leg-pill leg-goal"><span class="dot"></span>Target</span>
    </div>
  </div>
  <div class="stage-card" id="stageCard">
    <svg id="dagSvg" viewBox="0 0 {int(canvas_w)} {int(round(canvas_h))}" xmlns="http://www.w3.org/2000/svg"></svg>
    <div class="edge-tooltip" id="edgeTooltip"></div>
  </div>
  <div class="detail-card" id="detailCard"></div>
</div>
<script>
(function() {{
  const DATA = {graph_payload};
  const SVG_NS = "http://www.w3.org/2000/svg";
  const STATUS_META = {{
    held:    {{ fill: "#E6F6F4", stroke: "#0D9488", text: "#0F766E", badgeText: "Held",         badgeClass: "badge-held" }},
    current: {{ fill: "#FFF1EC", stroke: "#D95F38", text: "#C2410C", badgeText: "Active Probe", badgeClass: "badge-current" }},
    goal:    {{ fill: "#EDF2F7", stroke: "#1E3A5F", text: "#1E3A5F", badgeText: "Target",       badgeClass: "badge-goal" }}
  }};

  const svg = document.getElementById("dagSvg");
  const stageCard = document.getElementById("stageCard");
  const tooltip = document.getElementById("edgeTooltip");
  const detailCard = document.getElementById("detailCard");

  const nodeById = new Map(DATA.nodes.map(n => [n.id, n]));
  let selectedNodeId = DATA.defaultId;
  let selectedEdgeIdx = null;
  let focusMode = true;

  function el(tag, attrs) {{
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {{
      Object.keys(attrs).forEach(k => node.setAttribute(k, String(attrs[k])));
    }}
    return node;
  }}

  function showTooltip(text, clientX, clientY) {{
    if (!text) return;
    const rect = stageCard.getBoundingClientRect();
    tooltip.textContent = text;
    tooltip.style.left = Math.max(80, Math.min(rect.width - 80, clientX - rect.left)) + "px";
    tooltip.style.top = Math.max(28, clientY - rect.top) + "px";
    tooltip.classList.add("visible");
  }}

  function hideTooltip() {{
    tooltip.classList.remove("visible");
  }}

  function render() {{
    svg.innerHTML = "";
    if (!DATA.nodes.length) {{
      svg.setAttribute("viewBox", "0 0 560 90");
      detailCard.innerHTML = '<div class="empty">No dependency nodes provided yet.</div>';
      return;
    }}

    svg.setAttribute("viewBox", "0 0 " + DATA.width + " " + DATA.height);

    // Arrowhead markers
    const defs = el("defs");
    [
      ["arrow-muted", "#94A3B8"],
      ["arrow-teal", "#0D9488"],
      ["arrow-coral", "#D95F38"],
      ["arrow-navy", "#1E3A5F"]
    ].forEach(([id, color]) => {{
      const m = el("marker", {{
        id, viewBox: "0 0 10 10", refX: "8.5", refY: "5",
        markerWidth: "6.5", markerHeight: "6.5", orient: "auto-start-reverse"
      }});
      const p = el("path", {{ d: "M 1 1.5 L 9 5 L 1 8.5 z", fill: color }});
      m.appendChild(p);
      defs.appendChild(m);
    }});
    svg.appendChild(defs);

    // Clicking empty background toggles path dimming off
    const bgRect = el("rect", {{ x: 0, y: 0, width: DATA.width, height: DATA.height, fill: "transparent" }});
    bgRect.addEventListener("click", () => {{
      selectedEdgeIdx = null;
      focusMode = false;
      render();
    }});
    svg.appendChild(bgRect);

    // Compute active neighbor set when a node or edge is focused
    const activeNodes = new Set();
    const activeEdges = new Set();
    if (focusMode && selectedEdgeIdx !== null) {{
      const ed = DATA.edges[selectedEdgeIdx];
      if (ed) {{
        activeEdges.add(selectedEdgeIdx);
        activeNodes.add(ed.from);
        activeNodes.add(ed.to);
      }}
    }} else if (focusMode && selectedNodeId) {{
      activeNodes.add(selectedNodeId);
      DATA.edges.forEach(ed => {{
        if (ed.from === selectedNodeId || ed.to === selectedNodeId) {{
          activeEdges.add(ed.idx);
          activeNodes.add(ed.from);
          activeNodes.add(ed.to);
        }}
      }});
    }}

    // Draw edges first (behind nodes)
    const edgeLayer = el("g");
    const pillLayer = el("g");

    DATA.edges.forEach(ed => {{
      const isActive = !focusMode || activeEdges.has(ed.idx);
      const isSelectedEdge = selectedEdgeIdx === ed.idx;
      const isOutgoing = selectedNodeId && ed.from === selectedNodeId;
      const isIncoming = selectedNodeId && ed.to === selectedNodeId;

      let stroke = "#94A3B8";
      let marker = "url(#arrow-muted)";
      let sw = 1.6;
      if (isSelectedEdge || isOutgoing) {{
        stroke = "#D95F38";
        marker = "url(#arrow-coral)";
        sw = 2.4;
      }} else if (isIncoming) {{
        stroke = "#0D9488";
        marker = "url(#arrow-teal)";
        sw = 2.4;
      }}

      const g = el("g", {{ class: "dag-edge" + (focusMode && !isActive ? " dimmed" : "") }});
      const pathAttrs = {{
        d: ed.d,
        class: "edge-path",
        stroke,
        "stroke-width": sw,
        "marker-end": marker
      }};
      if (ed.is_back) {{
        pathAttrs["stroke-dasharray"] = "5 4";
      }}
      g.appendChild(el("path", pathAttrs));

      const hit = el("path", {{ d: ed.d, class: "edge-hit" }});
      g.appendChild(hit);

      g.addEventListener("mouseenter", evt => {{
        if (ed.why) showTooltip(ed.why, evt.clientX, evt.clientY);
      }});
      g.addEventListener("mousemove", evt => {{
        if (ed.why) showTooltip(ed.why, evt.clientX, evt.clientY);
      }});
      g.addEventListener("mouseleave", hideTooltip);
      g.addEventListener("click", evt => {{
        evt.stopPropagation();
        selectedEdgeIdx = ed.idx;
        focusMode = true;
        render();
      }});
      edgeLayer.appendChild(g);

      if (ed.why) {{
        const shortWhy = ed.why.length > 22 ? ed.why.slice(0, 20).trimEnd() + "…" : ed.why;
        const pillW = Math.min(148, Math.max(46, shortWhy.length * 5.8 + 16));
        const pillH = 19;
        const pg = el("g", {{ class: "edge-pill" + (focusMode && !isActive ? " dimmed" : "") }});
        pg.appendChild(el("rect", {{
          x: (ed.mx - pillW / 2).toFixed(1),
          y: (ed.my - pillH / 2).toFixed(1),
          width: pillW.toFixed(1),
          height: pillH,
          rx: 9.5,
          fill: isSelectedEdge ? "#FFF1EC" : "#FFFFFF",
          stroke: isSelectedEdge ? "#D95F38" : "#CBD5E1",
          "stroke-width": isSelectedEdge ? 1.4 : 1
        }}));
        const pt = el("text", {{
          x: ed.mx,
          y: ed.my + 3.5,
          "text-anchor": "middle",
          "font-size": "9.5",
          "font-weight": "550",
          fill: isSelectedEdge ? "#C2410C" : "#475569"
        }});
        pt.textContent = shortWhy;
        pg.appendChild(pt);
        pg.addEventListener("mouseenter", evt => showTooltip(ed.why, evt.clientX, evt.clientY));
        pg.addEventListener("mousemove", evt => showTooltip(ed.why, evt.clientX, evt.clientY));
        pg.addEventListener("mouseleave", hideTooltip);
        pg.addEventListener("click", evt => {{
          evt.stopPropagation();
          selectedEdgeIdx = ed.idx;
          focusMode = true;
          render();
        }});
        pillLayer.appendChild(pg);
      }}
    }});

    svg.appendChild(edgeLayer);
    svg.appendChild(pillLayer);

    // Draw nodes
    const nodeLayer = el("g");
    DATA.nodes.forEach(n => {{
      const meta = STATUS_META[n.status] || STATUS_META.held;
      const isSelected = selectedEdgeIdx === null && selectedNodeId === n.id;
      const isDimmed = focusMode && !activeNodes.has(n.id);

      const g = el("g", {{
        class: "dag-node" + (isSelected ? " selected" : "") + (isDimmed ? " dimmed" : ""),
        role: "button",
        tabindex: "0",
        "aria-label": n.label + " (" + meta.badgeText + ")"
      }});

      if (n.status === "current") {{
        g.appendChild(el("rect", {{
          x: n.x - 2,
          y: n.y - 2,
          width: n.w + 4,
          height: n.h + 4,
          rx: 13,
          class: "pulse-ring"
        }}));
      }}

      g.appendChild(el("rect", {{
        x: n.x,
        y: n.y,
        width: n.w,
        height: n.h,
        rx: 11,
        fill: meta.fill,
        stroke: meta.stroke,
        "stroke-width": isSelected ? 2.4 : 1.5,
        class: "node-box"
      }}));

      // Status pill badge inside top-left of card
      const badgeW = n.status === "current" ? 76 : (n.status === "goal" ? 50 : 42);
      g.appendChild(el("rect", {{
        x: n.x + 10,
        y: n.y + 9,
        width: badgeW,
        height: 17,
        rx: 8.5,
        fill: meta.stroke
      }}));
      const bt = el("text", {{
        x: n.x + 10 + badgeW / 2,
        y: n.y + 20.5,
        "text-anchor": "middle",
        "font-size": "9",
        "font-weight": "700",
        fill: "#FFFFFF"
      }});
      bt.textContent = meta.badgeText;
      g.appendChild(bt);

      // Wrapped multi-line label in lower area
      const textStartY = n.y + 42;
      n.lines.forEach((ln, idx) => {{
        const t = el("text", {{
          x: n.x + 12,
          y: textStartY + idx * 16.5,
          "font-size": "12.5",
          "font-weight": "600",
          fill: "#0F172A"
        }});
        t.textContent = ln;
        g.appendChild(t);
      }});

      const activate = evt => {{
        evt.stopPropagation();
        selectedNodeId = n.id;
        selectedEdgeIdx = null;
        focusMode = true;
        render();
      }};
      g.addEventListener("click", activate);
      g.addEventListener("keydown", evt => {{
        if (evt.key === "Enter" || evt.key === " ") {{
          evt.preventDefault();
          activate(evt);
        }}
      }});
      nodeLayer.appendChild(g);
    }});
    svg.appendChild(nodeLayer);

    renderDetailCard();
  }}

  function renderDetailCard() {{
    detailCard.innerHTML = "";
    if (selectedEdgeIdx !== null && DATA.edges[selectedEdgeIdx]) {{
      const ed = DATA.edges[selectedEdgeIdx];
      const src = nodeById.get(ed.from);
      const dst = nodeById.get(ed.to);

      const top = document.createElement("div");
      top.className = "detail-top";
      const left = document.createElement("div");
      left.className = "detail-title-row";
      const badge = document.createElement("span");
      badge.className = "status-badge badge-edge";
      badge.textContent = "Dependency Link";
      const ttl = document.createElement("span");
      ttl.className = "detail-title";
      ttl.textContent = (src ? src.label : ed.from) + " → " + (dst ? dst.label : ed.to);
      left.appendChild(badge);
      left.appendChild(ttl);
      top.appendChild(left);

      const resetBtn = document.createElement("button");
      resetBtn.className = "reset-btn";
      resetBtn.textContent = "Show all";
      resetBtn.onclick = () => {{ selectedEdgeIdx = null; focusMode = false; render(); }};
      top.appendChild(resetBtn);
      detailCard.appendChild(top);

      const body = document.createElement("p");
      body.className = "detail-body" + (ed.why ? "" : " detail-muted");
      body.textContent = ed.why || "Direct logical dependency between these steps.";
      detailCard.appendChild(body);
      return;
    }}

    const node = nodeById.get(selectedNodeId) || DATA.nodes[0];
    if (!node) return;
    const meta = STATUS_META[node.status] || STATUS_META.held;

    const top = document.createElement("div");
    top.className = "detail-top";
    const left = document.createElement("div");
    left.className = "detail-title-row";

    const badge = document.createElement("span");
    badge.className = "status-badge " + meta.badgeClass;
    badge.textContent = meta.badgeText;

    const ttl = document.createElement("span");
    ttl.className = "detail-title";
    ttl.textContent = node.label;

    left.appendChild(badge);
    left.appendChild(ttl);
    top.appendChild(left);

    if (focusMode) {{
      const resetBtn = document.createElement("button");
      resetBtn.className = "reset-btn";
      resetBtn.textContent = "Show all";
      resetBtn.onclick = () => {{ focusMode = false; render(); }};
      top.appendChild(resetBtn);
    }}
    detailCard.appendChild(top);

    const body = document.createElement("p");
    body.className = "detail-body" + (node.detail ? "" : " detail-muted");
    body.textContent = node.detail || "Click any node or link to inspect premises and transitions.";
    detailCard.appendChild(body);

    const incoming = DATA.edges.filter(e => e.to === node.id);
    const outgoing = DATA.edges.filter(e => e.from === node.id);
    if (incoming.length || outgoing.length) {{
      const relSec = document.createElement("div");
      relSec.className = "rel-section";

      const addRelRow = (labelText, list, targetKey) => {{
        if (!list.length) return;
        const row = document.createElement("div");
        row.className = "rel-row";
        const lbl = document.createElement("span");
        lbl.className = "rel-lbl";
        lbl.textContent = labelText;
        row.appendChild(lbl);
        list.forEach(ed => {{
          const other = nodeById.get(ed[targetKey]);
          if (!other) return;
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "rel-chip";
          const nameSpan = document.createElement("span");
          nameSpan.textContent = other.label;
          chip.appendChild(nameSpan);
          if (ed.why) {{
            const whySpan = document.createElement("span");
            whySpan.className = "rel-why";
            whySpan.textContent = "· " + ed.why;
            chip.appendChild(whySpan);
          }}
          chip.onclick = () => {{
            selectedNodeId = other.id;
            selectedEdgeIdx = null;
            focusMode = true;
            render();
          }};
          row.appendChild(chip);
        }});
        relSec.appendChild(row);
      }};

      addRelRow("Depends on", incoming, "from");
      addRelRow("Leads to", outgoing, "to");
      detailCard.appendChild(relSec);
    }}
  }}

  render();
}})();
</script>
</body>
</html>"""


def build_comparison_matrix_html(
    title: str,
    caption: str,
    columns: list[dict[str, Any]],
    rows: list[dict[str, Any]],
) -> str:
    """Build a self-contained warm-light interactive Comparison Matrix visual."""
    safe_title = html_lib.escape(title or "Comparison Matrix")
    safe_caption = html_lib.escape(caption or "")

    norm_cols: list[dict[str, Any]] = []
    seen_col_ids: set[str] = set()
    for idx, raw in enumerate(columns or []):
        if not isinstance(raw, dict):
            continue
        cid = str(raw.get("id") or f"col_{idx + 1}").strip() or f"col_{idx + 1}"
        if cid in seen_col_ids:
            cid = f"{cid}_{idx + 1}"
        seen_col_ids.add(cid)
        label = str(raw.get("label") or cid).strip() or cid
        subtitle = str(raw.get("subtitle") or "").strip()
        highlight = bool(raw.get("highlight", False))
        norm_cols.append(
            {
                "id": cid,
                "label": label,
                "subtitle": subtitle,
                "highlight": highlight,
            }
        )

    norm_rows: list[dict[str, Any]] = []
    for idx, raw in enumerate(rows or []):
        if not isinstance(raw, dict):
            continue
        dim = str(raw.get("dimension") or f"Dimension {idx + 1}").strip()
        raw_vals = raw.get("values")
        val_map: dict[str, str] = {}
        if isinstance(raw_vals, dict):
            for col in norm_cols:
                val = raw_vals.get(col["id"])
                if val is None:
                    val = raw_vals.get(col["label"])
                val_map[col["id"]] = str(val or "").strip()
        elif isinstance(raw_vals, list):
            for c_idx, col in enumerate(norm_cols):
                val_map[col["id"]] = str(raw_vals[c_idx]).strip() if c_idx < len(raw_vals) else ""
        else:
            for col in norm_cols:
                val_map[col["id"]] = ""

        divergence = str(raw.get("divergence") or "").strip()
        takeaway = str(raw.get("takeaway") or "").strip()
        distinct_vals = {
            re.sub(r"\s+", " ", v.lower()).strip()
            for v in val_map.values()
            if v.strip()
        }
        has_diff = len(distinct_vals) > 1 or bool(divergence)
        norm_rows.append(
            {
                "idx": len(norm_rows),
                "dimension": dim,
                "values": val_map,
                "divergence": divergence,
                "takeaway": takeaway,
                "has_diff": has_diff,
            }
        )

    payload = json.dumps(
        {
            "columns": norm_cols,
            "rows": norm_rows,
        },
        ensure_ascii=False,
    ).replace("</", "<\\/")

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{safe_title}</title>
<style>
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    padding: 14px;
    background: #FAFAF8;
    color: #1E293B;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
  }}
  .wrap {{ max-width: 780px; margin: 0 auto; }}
  .hdr {{
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 11px;
  }}
  .hdr-text {{ min-width: 0; flex: 1; }}
  .hdr h3 {{ margin: 0 0 3px 0; font-size: 14.5px; font-weight: 650; color: #1E3A5F; letter-spacing: -0.01em; }}
  .hdr p {{ margin: 0; font-size: 12px; color: #64748B; line-height: 1.4; }}
  .diff-toggle {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: #FFFFFF;
    border: 1px solid #CBD5E1;
    color: #334155;
    font-size: 11px;
    font-weight: 600;
    padding: 5px 10px;
    border-radius: 999px;
    cursor: pointer;
    transition: all 0.15s ease;
    white-space: nowrap;
  }}
  .diff-toggle:hover {{ border-color: #0D9488; color: #0F766E; }}
  .diff-toggle.active {{
    background: #FFF1EC;
    border-color: #D95F38;
    color: #C2410C;
    box-shadow: 0 0 0 3px rgba(217, 95, 56, 0.12);
  }}
  .toggle-dot {{
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: #94A3B8;
    transition: background 0.15s ease;
  }}
  .diff-toggle.active .toggle-dot {{ background: #D95F38; }}
  .table-card {{
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 14px;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
    overflow: hidden;
  }}
  .table-scroll {{
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
  }}
  table {{
    width: 100%;
    border-collapse: collapse;
    min-width: 420px;
  }}
  thead th {{
    text-align: left;
    padding: 11px 12px;
    background: #F8FAFC;
    border-bottom: 1px solid #E2E8F0;
    vertical-align: top;
  }}
  thead th.dim-col {{
    width: 24%;
    min-width: 118px;
    font-size: 10.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #64748B;
  }}
  thead th.col-hl {{
    background: #F0FDFA;
    border-top: 2.5px solid #0D9488;
  }}
  .col-label {{
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 650;
    color: #1E3A5F;
  }}
  .col-hl .col-label {{ color: #0F766E; }}
  .hl-tag {{
    font-size: 9.5px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    background: #0D9488;
    color: #FFFFFF;
    letter-spacing: 0.02em;
  }}
  .col-sub {{
    display: block;
    margin-top: 2px;
    font-size: 10.5px;
    font-weight: 450;
    color: #64748B;
    line-height: 1.3;
  }}
  tbody tr {{
    cursor: pointer;
    border-bottom: 1px solid #F1F5F9;
    transition: background 0.14s ease, opacity 0.16s ease;
  }}
  tbody tr:last-child {{ border-bottom: none; }}
  tbody tr:hover {{ background: #F8FAFC; }}
  tbody tr.selected {{ background: #F0FDFA; }}
  tbody tr.selected td.dim-cell {{
    box-shadow: inset 3px 0 0 #0D9488;
    color: #0F766E;
  }}
  tbody tr.diff-dimmed {{ opacity: 0.42; }}
  tbody tr.diff-emphasized td.val-cell {{ background: rgba(255, 241, 236, 0.52); }}
  tbody tr.diff-emphasized.selected td.val-cell {{ background: rgba(255, 241, 236, 0.78); }}
  tbody td {{
    padding: 10px 12px;
    font-size: 12px;
    line-height: 1.45;
    vertical-align: top;
    color: #334155;
  }}
  tbody td.dim-cell {{
    font-weight: 600;
    color: #0F172A;
  }}
  .dim-wrap {{
    display: flex;
    align-items: center;
    gap: 6px;
  }}
  .diff-pip {{
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: #D95F38;
    flex-shrink: 0;
  }}
  tbody td.col-hl {{
    background: rgba(240, 253, 250, 0.55);
    color: #0F172A;
    font-weight: 500;
  }}
  .detail-card {{
    margin-top: 12px;
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 12px;
    padding: 13px 15px;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
  }}
  .detail-head {{
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }}
  .detail-title-wrap {{ display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }}
  .detail-dim {{ font-size: 13.5px; font-weight: 650; color: #0F172A; }}
  .pill {{
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.02em;
  }}
  .pill-diff {{ background: #FFF1EC; color: #C2410C; border: 1px solid #F6BFA9; }}
  .pill-same {{ background: #E6F6F4; color: #0F766E; border: 1px solid #99E2D8; }}
  .row-nav {{ display: inline-flex; align-items: center; gap: 4px; }}
  .nav-btn {{
    background: #FAFAF8;
    border: 1px solid #E2E8F0;
    color: #475569;
    font-size: 11px;
    font-weight: 550;
    padding: 3px 8px;
    border-radius: 8px;
    cursor: pointer;
  }}
  .nav-btn:hover:not(:disabled) {{ border-color: #0D9488; color: #0F766E; background: #F0FDFA; }}
  .nav-btn:disabled {{ opacity: 0.4; cursor: default; }}
  .detail-grid {{
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 10px;
  }}
  .detail-box {{
    background: #FAFAF8;
    border: 1px solid #E2E8F0;
    border-radius: 10px;
    padding: 10px 12px;
  }}
  .detail-box.box-div {{ border-left: 3px solid #D95F38; }}
  .detail-box.box-take {{ border-left: 3px solid #0D9488; }}
  .box-lbl {{
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 4px;
  }}
  .box-div .box-lbl {{ color: #C2410C; }}
  .box-take .box-lbl {{ color: #0F766E; }}
  .box-text {{
    margin: 0;
    font-size: 12px;
    line-height: 1.5;
    color: #334155;
    white-space: pre-wrap;
  }}
  .box-muted {{ color: #94A3B8; font-style: italic; }}
  .empty {{ padding: 26px 16px; text-align: center; color: #64748B; font-size: 12.5px; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="hdr">
    <div class="hdr-text">
      <h3>{safe_title}</h3>
      {f'<p>{safe_caption}</p>' if safe_caption else ''}
    </div>
    <button type="button" class="diff-toggle" id="diffToggle" aria-pressed="false">
      <span class="toggle-dot"></span>
      <span>Highlight diffs</span>
    </button>
  </div>
  <div class="table-card">
    <div class="table-scroll" id="tableWrap"></div>
  </div>
  <div class="detail-card" id="detailCard"></div>
</div>
<script>
(function() {{
  const DATA = {payload};
  const tableWrap = document.getElementById("tableWrap");
  const detailCard = document.getElementById("detailCard");
  const diffToggle = document.getElementById("diffToggle");
  let selectedIdx = DATA.rows.length ? 0 : -1;
  let highlightDiffs = false;

  diffToggle.addEventListener("click", () => {{
    highlightDiffs = !highlightDiffs;
    diffToggle.classList.toggle("active", highlightDiffs);
    diffToggle.setAttribute("aria-pressed", String(highlightDiffs));
    render();
  }});

  function render() {{
    tableWrap.innerHTML = "";
    detailCard.innerHTML = "";

    if (!DATA.columns.length || !DATA.rows.length) {{
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "No comparison dimensions provided yet.";
      tableWrap.appendChild(empty);
      detailCard.style.display = "none";
      return;
    }}
    detailCard.style.display = "";

    const table = document.createElement("table");
    const thead = document.createElement("thead");
    const htr = document.createElement("tr");

    const dimTh = document.createElement("th");
    dimTh.className = "dim-col";
    dimTh.textContent = "Dimension";
    htr.appendChild(dimTh);

    DATA.columns.forEach(col => {{
      const th = document.createElement("th");
      if (col.highlight) th.className = "col-hl";
      const lbl = document.createElement("div");
      lbl.className = "col-label";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = col.label;
      lbl.appendChild(nameSpan);
      if (col.highlight) {{
        const tag = document.createElement("span");
        tag.className = "hl-tag";
        tag.textContent = "Focus";
        lbl.appendChild(tag);
      }}
      th.appendChild(lbl);
      if (col.subtitle) {{
        const sub = document.createElement("span");
        sub.className = "col-sub";
        sub.textContent = col.subtitle;
        th.appendChild(sub);
      }}
      htr.appendChild(th);
    }});
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    DATA.rows.forEach((row, idx) => {{
      const tr = document.createElement("tr");
      tr.setAttribute("role", "button");
      tr.setAttribute("tabindex", "0");
      if (idx === selectedIdx) tr.classList.add("selected");
      if (highlightDiffs) {{
        tr.classList.add(row.has_diff ? "diff-emphasized" : "diff-dimmed");
      }}

      const dimTd = document.createElement("td");
      dimTd.className = "dim-cell";
      const dimWrap = document.createElement("div");
      dimWrap.className = "dim-wrap";
      if (highlightDiffs && row.has_diff) {{
        const pip = document.createElement("span");
        pip.className = "diff-pip";
        dimWrap.appendChild(pip);
      }}
      const dimTxt = document.createElement("span");
      dimTxt.textContent = row.dimension;
      dimWrap.appendChild(dimTxt);
      dimTd.appendChild(dimWrap);
      tr.appendChild(dimTd);

      DATA.columns.forEach(col => {{
        const td = document.createElement("td");
        td.className = "val-cell" + (col.highlight ? " col-hl" : "");
        td.textContent = (row.values && row.values[col.id]) || "—";
        tr.appendChild(td);
      }});

      const selectRow = () => {{
        selectedIdx = idx;
        render();
      }};
      tr.addEventListener("click", selectRow);
      tr.addEventListener("keydown", evt => {{
        if (evt.key === "Enter" || evt.key === " ") {{
          evt.preventDefault();
          selectRow();
        }}
      }});
      tbody.appendChild(tr);
    }});
    table.appendChild(tbody);
    tableWrap.appendChild(table);

    const row = DATA.rows[selectedIdx] || DATA.rows[0];
    const head = document.createElement("div");
    head.className = "detail-head";

    const titleWrap = document.createElement("div");
    titleWrap.className = "detail-title-wrap";
    const dimTitle = document.createElement("span");
    dimTitle.className = "detail-dim";
    dimTitle.textContent = row.dimension;
    const statusPill = document.createElement("span");
    statusPill.className = "pill " + (row.has_diff ? "pill-diff" : "pill-same");
    statusPill.textContent = row.has_diff ? "Key Divergence" : "Aligned";
    titleWrap.appendChild(dimTitle);
    titleWrap.appendChild(statusPill);
    head.appendChild(titleWrap);

    if (DATA.rows.length > 1) {{
      const nav = document.createElement("div");
      nav.className = "row-nav";
      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "nav-btn";
      prevBtn.textContent = "← Prev";
      prevBtn.disabled = selectedIdx <= 0;
      prevBtn.onclick = () => {{ selectedIdx = Math.max(0, selectedIdx - 1); render(); }};

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "nav-btn";
      nextBtn.textContent = "Next →";
      nextBtn.disabled = selectedIdx >= DATA.rows.length - 1;
      nextBtn.onclick = () => {{ selectedIdx = Math.min(DATA.rows.length - 1, selectedIdx + 1); render(); }};

      nav.appendChild(prevBtn);
      nav.appendChild(nextBtn);
      head.appendChild(nav);
    }}
    detailCard.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "detail-grid";

    const divBox = document.createElement("div");
    divBox.className = "detail-box box-div";
    const divLbl = document.createElement("div");
    divLbl.className = "box-lbl";
    divLbl.textContent = "Key Divergence";
    const divTxt = document.createElement("p");
    divTxt.className = "box-text" + (row.divergence ? "" : " box-muted");
    divTxt.textContent = row.divergence || "Click other rows to compare methodological trade-offs across columns.";
    divBox.appendChild(divLbl);
    divBox.appendChild(divTxt);

    const takeBox = document.createElement("div");
    takeBox.className = "detail-box box-take";
    const takeLbl = document.createElement("div");
    takeLbl.className = "box-lbl";
    takeLbl.textContent = "Thesis Takeaway";
    const takeTxt = document.createElement("p");
    takeTxt.className = "box-text" + (row.takeaway ? "" : " box-muted");
    takeTxt.textContent = row.takeaway || "No specific synthesis takeaway recorded for this dimension yet.";
    takeBox.appendChild(takeLbl);
    takeBox.appendChild(takeTxt);

    grid.appendChild(divBox);
    grid.appendChild(takeBox);
    detailCard.appendChild(grid);
  }}

  render();
}})();
</script>
</body>
</html>"""


def build_equation_explorer_html(
    title: str,
    caption: str,
    equation_text: str,
    terms: list[dict[str, Any]],
    intuition: str = "",
) -> str:
    """Build a self-contained warm-light interactive Equation Explorer visual."""
    safe_title = html_lib.escape(title or "Equation Explorer")
    safe_caption = html_lib.escape(caption or "")
    safe_intuition = html_lib.escape((intuition or "").strip())

    palette_order = ("teal", "coral", "navy", "amber")
    valid_colors = set(palette_order)
    norm_terms: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for idx, raw in enumerate(terms or []):
        if not isinstance(raw, dict):
            continue
        tid = str(raw.get("id") or f"term_{idx + 1}").strip() or f"term_{idx + 1}"
        if tid in seen_ids:
            tid = f"{tid}_{idx + 1}"
        seen_ids.add(tid)
        symbol = str(raw.get("symbol") or "").strip()
        name = str(raw.get("name") or symbol or tid).strip()
        raw_color = str(raw.get("color") or "").strip().lower()
        color = raw_color if raw_color in valid_colors else palette_order[idx % len(palette_order)]
        norm_terms.append(
            {
                "id": tid,
                "symbol": symbol or name,
                "name": name,
                "color": color,
                "intuition": str(raw.get("intuition") or "").strip(),
                "assumption": str(raw.get("assumption") or "").strip(),
                "failure_mode": str(raw.get("failure_mode") or "").strip(),
            }
        )

    payload = json.dumps(
        {
            "equation": str(equation_text or "").strip(),
            "terms": norm_terms,
            "defaultId": norm_terms[0]["id"] if norm_terms else None,
        },
        ensure_ascii=False,
    ).replace("</", "<\\/")

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>{safe_title}</title>
<style>
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    padding: 14px;
    background: #FAFAF8;
    color: #1E293B;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
    -webkit-font-smoothing: antialiased;
  }}
  .wrap {{ max-width: 740px; margin: 0 auto; }}
  .hdr {{ margin-bottom: 11px; }}
  .hdr h3 {{ margin: 0 0 3px 0; font-size: 14.5px; font-weight: 650; color: #1E3A5F; letter-spacing: -0.01em; }}
  .hdr p {{ margin: 0; font-size: 12px; color: #64748B; line-height: 1.4; }}
  .eq-card {{
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 14px;
    padding: 16px 16px 14px;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05);
  }}
  .eq-stage {{
    background: #FAFAF8;
    border: 1px solid #E2E8F0;
    border-radius: 12px;
    padding: 18px 16px;
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    text-align: center;
  }}
  .eq-line {{
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: center;
    gap: 2px;
    font-family: "STIX Two Math", "Cambria Math", Georgia, "Times New Roman", serif;
    font-size: 20px;
    line-height: 1.65;
    color: #0F172A;
    letter-spacing: 0.01em;
  }}
  .eq-plain {{ white-space: pre-wrap; }}
  .eq-token {{
    display: inline-block;
    font: inherit;
    line-height: 1.3;
    padding: 1px 6px;
    margin: 0 1px;
    border-radius: 7px;
    border: 1.5px solid transparent;
    cursor: pointer;
    transition: transform 0.14s ease, box-shadow 0.14s ease, opacity 0.14s ease;
  }}
  .eq-token:hover {{ transform: translateY(-1px); }}
  .eq-token.dimmed {{ opacity: 0.52; }}
  .eq-token.active {{
    transform: translateY(-1px);
    box-shadow: 0 3px 10px rgba(15, 23, 42, 0.12);
    opacity: 1;
  }}
  .eq-overview {{
    margin: 10px 2px 0;
    font-size: 12px;
    line-height: 1.5;
    color: #475569;
    text-align: center;
  }}
  .pill-bar {{
    margin-top: 13px;
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
  }}
  .term-pill {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: 999px;
    border: 1px solid #E2E8F0;
    background: #FAFAF8;
    color: #1E293B;
    font-size: 11.5px;
    font-weight: 550;
    cursor: pointer;
    transition: all 0.15s ease;
  }}
  .term-pill:hover {{ transform: translateY(-1px); }}
  .term-sym {{
    font-family: "STIX Two Math", "Cambria Math", Georgia, serif;
    font-size: 12.5px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
  }}
  .inspector {{
    margin-top: 12px;
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 14px;
    padding: 14px 16px;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
  }}
  .insp-head {{
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 12px;
    padding-bottom: 9px;
    border-bottom: 1px solid #F1F5F9;
  }}
  .insp-title-row {{ display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }}
  .insp-sym {{
    font-family: "STIX Two Math", "Cambria Math", Georgia, serif;
    font-size: 15px;
    font-weight: 700;
    padding: 3px 10px;
    border-radius: 9px;
  }}
  .insp-name {{ font-size: 14px; font-weight: 650; color: #0F172A; }}
  .step-nav {{ display: inline-flex; align-items: center; gap: 4px; }}
  .step-btn {{
    background: #FAFAF8;
    border: 1px solid #E2E8F0;
    color: #475569;
    font-size: 11px;
    font-weight: 550;
    padding: 3px 8px;
    border-radius: 8px;
    cursor: pointer;
  }}
  .step-btn:hover:not(:disabled) {{ border-color: #0D9488; color: #0F766E; background: #F0FDFA; }}
  .step-btn:disabled {{ opacity: 0.4; cursor: default; }}
  .insp-grid {{
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(195px, 1fr));
    gap: 10px;
  }}
  .sec-box {{
    background: #FAFAF8;
    border: 1px solid #E2E8F0;
    border-radius: 10px;
    padding: 10px 12px;
  }}
  .sec-int {{ border-top: 2.5px solid #0D9488; }}
  .sec-assump {{ border-top: 2.5px solid #1E3A5F; }}
  .sec-fail {{ border-top: 2.5px solid #D95F38; }}
  .sec-lbl {{
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 5px;
  }}
  .sec-int .sec-lbl {{ color: #0F766E; }}
  .sec-assump .sec-lbl {{ color: #1E3A5F; }}
  .sec-fail .sec-lbl {{ color: #C2410C; }}
  .sec-text {{
    margin: 0;
    font-size: 12px;
    line-height: 1.5;
    color: #334155;
    white-space: pre-wrap;
  }}
  .sec-muted {{ color: #94A3B8; font-style: italic; }}
  .empty {{ padding: 24px 12px; text-align: center; color: #64748B; font-size: 12.5px; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="hdr">
    <h3>{safe_title}</h3>
    {f'<p>{safe_caption}</p>' if safe_caption else ''}
  </div>
  <div class="eq-card">
    <div class="eq-stage">
      <div class="eq-line" id="eqLine"></div>
    </div>
    {f'<p class="eq-overview">{safe_intuition}</p>' if safe_intuition else ''}
    <div class="pill-bar" id="pillBar" role="tablist" aria-label="Equation terms"></div>
  </div>
  <div class="inspector" id="inspector"></div>
</div>
<script>
(function() {{
  const DATA = {payload};
  const COLORS = {{
    teal:  {{ main: "#0D9488", bg: "#E6F6F4", border: "#99E2D8", text: "#0F766E" }},
    coral: {{ main: "#D95F38", bg: "#FFF1EC", border: "#F6BFA9", text: "#C2410C" }},
    navy:  {{ main: "#1E3A5F", bg: "#EDF2F7", border: "#CBD5E1", text: "#1E3A5F" }},
    amber: {{ main: "#D97706", bg: "#FEF3C7", border: "#FCD34D", text: "#B45309" }}
  }};

  const eqLine = document.getElementById("eqLine");
  const pillBar = document.getElementById("pillBar");
  const inspector = document.getElementById("inspector");
  let selectedId = DATA.defaultId;

  function isAlpha(ch) {{
    return Boolean(ch && /[A-Za-z]/.test(ch));
  }}

  function tokenizeEquation(eq, terms) {{
    if (!eq) return [];
    const sorted = terms
      .filter(t => t.symbol && t.symbol.length > 0)
      .slice()
      .sort((a, b) => b.symbol.length - a.symbol.length);
    const out = [];
    let i = 0;
    let buf = "";

    while (i < eq.length) {{
      let matched = null;
      for (const t of sorted) {{
        const sym = t.symbol;
        if (eq.startsWith(sym, i)) {{
          if (sym.length === 1 && isAlpha(sym)) {{
            const prev = i > 0 ? eq[i - 1] : "";
            const next = i + 1 < eq.length ? eq[i + 1] : "";
            if (isAlpha(prev) || isAlpha(next)) continue;
          }}
          matched = t;
          break;
        }}
      }}
      if (matched) {{
        if (buf) {{
          out.push({{ type: "text", value: buf }});
          buf = "";
        }}
        out.push({{ type: "term", term: matched }});
        i += matched.symbol.length;
      }} else {{
        buf += eq[i];
        i += 1;
      }}
    }}
    if (buf) out.push({{ type: "text", value: buf }});
    return out;
  }}

  const tokens = tokenizeEquation(DATA.equation, DATA.terms);

  function render() {{
    eqLine.innerHTML = "";
    pillBar.innerHTML = "";
    inspector.innerHTML = "";

    if (!DATA.equation && !DATA.terms.length) {{
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "No equation or terms provided yet.";
      eqLine.appendChild(empty);
      inspector.style.display = "none";
      return;
    }}

    tokens.forEach(tok => {{
      if (tok.type === "text") {{
        const span = document.createElement("span");
        span.className = "eq-plain";
        span.textContent = tok.value;
        eqLine.appendChild(span);
      }} else {{
        const t = tok.term;
        const c = COLORS[t.color] || COLORS.teal;
        const isActive = t.id === selectedId;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "eq-token" + (isActive ? " active" : (selectedId ? " dimmed" : ""));
        btn.style.background = c.bg;
        btn.style.borderColor = isActive ? c.main : c.border;
        btn.style.color = c.text;
        btn.textContent = t.symbol;
        btn.title = t.name;
        btn.onclick = () => {{ selectedId = t.id; render(); }};
        eqLine.appendChild(btn);
      }}
    }});

    DATA.terms.forEach(t => {{
      const c = COLORS[t.color] || COLORS.teal;
      const isActive = t.id === selectedId;
      const pill = document.createElement("button");
      pill.type = "button";
      pill.role = "tab";
      pill.setAttribute("aria-selected", String(isActive));
      pill.className = "term-pill";
      pill.style.background = isActive ? c.bg : "#FAFAF8";
      pill.style.borderColor = isActive ? c.main : "#E2E8F0";
      pill.style.color = isActive ? c.text : "#1E293B";
      if (isActive) {{
        pill.style.boxShadow = "0 0 0 3px " + c.bg;
      }}

      const sym = document.createElement("span");
      sym.className = "term-sym";
      sym.style.background = isActive ? c.main : c.bg;
      sym.style.color = isActive ? "#FFFFFF" : c.text;
      sym.textContent = t.symbol;

      const name = document.createElement("span");
      name.textContent = t.name;

      pill.appendChild(sym);
      pill.appendChild(name);
      pill.onclick = () => {{ selectedId = t.id; render(); }};
      pillBar.appendChild(pill);
    }});

    const idx = Math.max(0, DATA.terms.findIndex(t => t.id === selectedId));
    const term = DATA.terms[idx];
    if (!term) {{
      inspector.style.display = "none";
      return;
    }}
    inspector.style.display = "";
    const c = COLORS[term.color] || COLORS.teal;

    const head = document.createElement("div");
    head.className = "insp-head";

    const titleRow = document.createElement("div");
    titleRow.className = "insp-title-row";

    const symBadge = document.createElement("span");
    symBadge.className = "insp-sym";
    symBadge.style.background = c.bg;
    symBadge.style.color = c.text;
    symBadge.style.border = "1px solid " + c.border;
    symBadge.textContent = term.symbol;

    const nameEl = document.createElement("span");
    nameEl.className = "insp-name";
    nameEl.textContent = term.name;

    titleRow.appendChild(symBadge);
    titleRow.appendChild(nameEl);
    head.appendChild(titleRow);

    if (DATA.terms.length > 1) {{
      const nav = document.createElement("div");
      nav.className = "step-nav";
      const prev = document.createElement("button");
      prev.type = "button";
      prev.className = "step-btn";
      prev.textContent = "← Prev";
      prev.disabled = idx <= 0;
      prev.onclick = () => {{ selectedId = DATA.terms[Math.max(0, idx - 1)].id; render(); }};

      const next = document.createElement("button");
      next.type = "button";
      next.className = "step-btn";
      next.textContent = "Next →";
      next.disabled = idx >= DATA.terms.length - 1;
      next.onclick = () => {{ selectedId = DATA.terms[Math.min(DATA.terms.length - 1, idx + 1)].id; render(); }};

      nav.appendChild(prev);
      nav.appendChild(next);
      head.appendChild(nav);
    }}
    inspector.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "insp-grid";

    const sections = [
      ["sec-int", "Intuition", term.intuition, "Click terms above to inspect their role in the equation."],
      ["sec-assump", "Hidden Assumption", term.assumption, "No hidden assumption recorded for this term."],
      ["sec-fail", "Failure Mode", term.failure_mode, "No specific failure mode recorded yet."]
    ];
    sections.forEach(([cls, label, bodyText, fallback]) => {{
      const box = document.createElement("div");
      box.className = "sec-box " + cls;
      const lbl = document.createElement("div");
      lbl.className = "sec-lbl";
      lbl.textContent = label;
      const txt = document.createElement("p");
      txt.className = "sec-text" + (bodyText ? "" : " sec-muted");
      txt.textContent = bodyText || fallback;
      box.appendChild(lbl);
      box.appendChild(txt);
      grid.appendChild(box);
    }});
    inspector.appendChild(grid);
  }}

  render();
}})();
</script>
</body>
</html>"""


def _extract_saved_visual_title(html_text: str, stem: str, slug: str) -> str:
    m_title = re.search(r"(?is)<title>(.*?)</title>", html_text)
    if m_title:
        cleaned = html_lib.unescape(m_title.group(1)).strip()
        if cleaned:
            return cleaned
    m_h3 = re.search(r"(?is)<h3[^>]*>(.*?)</h3>", html_text)
    if m_h3:
        plain = re.sub(r"<[^>]+>", "", m_h3.group(1))
        cleaned = html_lib.unescape(plain).strip()
        if cleaned:
            return cleaned
    trimmed = stem
    prefix = f"{slug}-"
    if trimmed.startswith(prefix):
        trimmed = trimmed[len(prefix) :]
    trimmed = re.sub(r"^v\d+-", "", trimmed, flags=re.I)
    return trimmed.replace("-", " ").replace("_", " ").strip().title() or "Saved Visual"


def hydrate_saved_visuals(vault_path: str | Path, slug: str) -> list[dict[str, Any]]:
    """Scan saved HTML visuals for a paper slug so fresh sessions restore them automatically."""
    raw_slug = (slug or "").strip()
    if not raw_slug or ".." in raw_slug or "/" in raw_slug or "\\" in raw_slug or "\x00" in raw_slug:
        return []
    vault = Path(vault_path)
    if not vault.exists():
        return []
    dirs = resolve_vault_dirs(vault)
    sources_dir = dirs["sources"]
    visuals_dir = sources_dir / "visuals"

    found_paths: list[Path] = []
    seen_resolved: set[Path] = set()
    for scan_dir in (visuals_dir, sources_dir):
        if not scan_dir.exists():
            continue
        for f in sorted(scan_dir.glob(f"{raw_slug}-*.html")):
            try:
                safe = _assert_safe_path(vault, f)
            except PermissionError:
                continue
            if safe not in seen_resolved and safe.is_file():
                seen_resolved.add(safe)
                found_paths.append(safe)

    found_paths.sort(key=lambda p: (p.stat().st_mtime, p.name))
    items: list[dict[str, Any]] = []
    for idx, fpath in enumerate(found_paths, start=1):
        try:
            html_text = fpath.read_text(encoding="utf-8")
        except Exception:
            continue
        title = _extract_saved_visual_title(html_text, fpath.stem, raw_slug)
        item = VisualItem(
            visual_id=f"saved-{idx}",
            title=title,
            caption="Saved visual",
            html=html_text,
            created_at=fpath.stat().st_mtime,
        )
        items.append(item.model_dump())
    return items


def save_visual_to_vault(vault_path: str | Path, slug: str, visual: dict[str, Any]) -> str:
    vault = Path(vault_path)
    visuals_dir = resolve_vault_dirs(vault)["sources"] / "visuals"
    visuals_dir.mkdir(parents=True, exist_ok=True)
    v_slug = re.sub(r"[^a-z0-9]+", "-", str(visual.get("title") or "visual").lower()).strip("-")[:40]
    vid = re.sub(r"[^a-z0-9]+", "", str(visual.get("visual_id") or "v1").lower())
    target = _assert_safe_path(vault, visuals_dir / f"{slug}-{vid}-{v_slug}.html")
    target.write_text(str(visual.get("html") or ""), encoding="utf-8")
    return target.relative_to(vault.resolve()).as_posix()


HUB = CompanionHub()
