"""Hebbian synaptic plasticity model for Knowledge Graph edge strength & retrieval decay."""

from __future__ import annotations

import json
import math
import re
import time
from pathlib import Path
from typing import Any

from .config import CACHE_DIR

BASELINE_WEIGHT = 0.30
FLOOR_WEIGHT = 0.18
MAX_WEIGHT = 1.0
HALF_LIFE_DAYS = 45.0


def _store_path() -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    return CACHE_DIR / "synaptic_weights.json"


def edge_key(u: str, v: str) -> str:
    a, b = sorted((u.strip(), v.strip()))
    return f"{a}||{b}"


def _load_weights() -> dict[str, dict[str, Any]]:
    path = _store_path()
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_weights(weights: dict[str, dict[str, Any]]) -> None:
    path = _store_path()
    path.write_text(json.dumps(weights, indent=2, ensure_ascii=False), encoding="utf-8")


def compute_effective_strength(raw_weight: float, last_reinforced: float | None, now: float | None = None) -> float:
    """Apply gentle Ebbinghaus/synaptic decay toward FLOOR_WEIGHT over HALF_LIFE_DAYS."""
    w = max(FLOOR_WEIGHT, min(MAX_WEIGHT, float(raw_weight)))
    if not last_reinforced:
        return round(w, 3)
    ts_now = now if now is not None else time.time()
    elapsed_days = max(0.0, (ts_now - float(last_reinforced)) / 86400.0)
    decayed = FLOOR_WEIGHT + (w - FLOOR_WEIGHT) * math.pow(2.0, -elapsed_days / HALF_LIFE_DAYS)
    return round(max(FLOOR_WEIGHT, min(MAX_WEIGHT, decayed)), 3)


def grade_to_delta(grade: str) -> float:
    """Convert a quiz grade/verdict into a synaptic weight update (LTP or gentle LTD)."""
    g = (grade or "").strip().lower()
    if not g:
        return 0.10

    # Percentage e.g. "92%"
    pct_m = re.search(r"(\d+(?:\.\d+)?)\s*%", g)
    if pct_m:
        val = float(pct_m.group(1))
        if val >= 85:
            return 0.25
        if val >= 70:
            return 0.15
        if val >= 55:
            return 0.05
        return -0.08

    # Fraction e.g. "4/5"
    frac_m = re.search(r"(\d+(?:\.\d+)?)\s*/\s*(\d+(?:\.\d+)?)", g)
    if frac_m and float(frac_m.group(2)) > 0:
        ratio = float(frac_m.group(1)) / float(frac_m.group(2))
        if ratio >= 0.85:
            return 0.25
        if ratio >= 0.70:
            return 0.15
        if ratio >= 0.50:
            return 0.05
        return -0.08

    if re.match(r"^a[+-]?$", g) or any(k in g for k in ("excellent", "strong", "mastered", "great")):
        return 0.25
    if re.match(r"^b[+-]?$", g) or any(k in g for k in ("solid", "good", "pass")):
        return 0.15
    if re.match(r"^c[+-]?$", g) or any(k in g for k in ("partial", "mixed", "ok", "fair")):
        return 0.05
    if re.match(r"^[df][+-]?$", g) or any(k in g for k in ("weak", "gap", "needs review", "review", "fail")):
        return -0.08
    return 0.12


def reinforce_edge(
    u: str,
    v: str,
    delta: float,
    *,
    grade: str | None = None,
    min_target: float | None = None,
) -> dict[str, Any]:
    """Strengthen (LTP) or weaken (LTD) a single undirected edge."""
    if not u or not v or u == v:
        return {}
    weights = _load_weights()
    now = time.time()
    key = edge_key(u, v)
    rec = weights.get(key) or {}
    cur_eff = compute_effective_strength(
        float(rec.get("weight", BASELINE_WEIGHT)),
        rec.get("last_reinforced"),
        now=now,
    )
    next_w = max(FLOOR_WEIGHT, min(MAX_WEIGHT, cur_eff + delta))
    if min_target is not None:
        next_w = max(next_w, min(MAX_WEIGHT, float(min_target)))
    reinf_count = int(rec.get("reinforcements", 0)) + (1 if delta > 0 else 0)
    updated = {
        "weight": round(next_w, 3),
        "reinforcements": reinf_count,
        "last_reinforced": now,
        "last_grade": grade if grade is not None else rec.get("last_grade"),
    }
    weights[key] = updated
    _save_weights(weights)
    return updated


def reinforce_subgraph_for_nodes(
    node_ids: set[str],
    edges: list[dict[str, Any]],
    delta: float,
    *,
    grade: str | None = None,
) -> int:
    """Hebbian update: edges between two co-activated nodes get full delta; incident edges get 0.6x."""
    if not node_ids or not edges:
        return 0
    weights = _load_weights()
    now = time.time()
    updated_count = 0

    for e in edges:
        src = str(e.get("source") or "")
        dst = str(e.get("target") or "")
        in_src = src in node_ids
        in_dst = dst in node_ids
        if not (in_src or in_dst):
            continue

        applied_delta = delta if (in_src and in_dst) else (delta * 0.6)
        key = edge_key(src, dst)
        rec = weights.get(key) or {}
        cur_eff = compute_effective_strength(
            float(rec.get("weight", BASELINE_WEIGHT)),
            rec.get("last_reinforced"),
            now=now,
        )
        next_w = max(FLOOR_WEIGHT, min(MAX_WEIGHT, cur_eff + applied_delta))
        weights[key] = {
            "weight": round(next_w, 3),
            "reinforcements": int(rec.get("reinforcements", 0)) + (1 if applied_delta > 0 else 0),
            "last_reinforced": now,
            "last_grade": grade if grade is not None else rec.get("last_grade"),
        }
        updated_count += 1

    if updated_count > 0:
        _save_weights(weights)
    return updated_count


def enrich_graph_with_plasticity(
    graph: dict[str, Any],
    node_grades: dict[str, dict[str, Any]] | None = None,
    due_by_label: dict[str, int] | None = None,
) -> dict[str, Any]:
    """Attach live synaptic strength, quiz mastery, and FSRS due-card counts to graph edges & nodes."""
    weights = _load_weights()
    now = time.time()
    edges = graph.get("edges") or []
    nodes = graph.get("nodes") or []

    node_incident_strengths: dict[str, list[float]] = {}
    enriched_edges: list[dict[str, Any]] = []

    for e in edges:
        src = str(e.get("source") or "")
        dst = str(e.get("target") or "")
        rec = weights.get(edge_key(src, dst))
        if rec:
            strength = compute_effective_strength(
                float(rec.get("weight", BASELINE_WEIGHT)),
                rec.get("last_reinforced"),
                now=now,
            )
            reinf = int(rec.get("reinforcements", 0))
            last_grade = rec.get("last_grade")
        else:
            strength = BASELINE_WEIGHT
            reinf = 0
            last_grade = None

        enriched_edges.append(
            {
                **e,
                "strength": strength,
                "reinforcements": reinf,
                "last_grade": last_grade,
            }
        )
        node_incident_strengths.setdefault(src, []).append(strength)
        node_incident_strengths.setdefault(dst, []).append(strength)

    grades_map = node_grades or {}
    due_map = due_by_label or {}
    enriched_nodes: list[dict[str, Any]] = []
    for n in nodes:
        nid = str(n.get("id") or "")
        lbl = str(n.get("label") or "")
        strengths = node_incident_strengths.get(nid) or []
        avg_s = round(sum(strengths) / len(strengths), 3) if strengths else BASELINE_WEIGHT
        grade_info = grades_map.get(lbl)
        due_cnt = int(due_map.get(nid, 0)) + int(due_map.get(lbl.lower(), 0))
        enriched_nodes.append(
            {
                **n,
                "avg_strength": avg_s,
                "quiz_grade": grade_info.get("grade") if grade_info else None,
                "due_cards_count": due_cnt,
            }
        )

    return {
        **graph,
        "nodes": enriched_nodes,
        "edges": enriched_edges,
    }
