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


def _events_path() -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    return CACHE_DIR / "synaptic_events.json"


def _load_events() -> list[dict[str, Any]]:
    path = _events_path()
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _append_event(event: dict[str, Any]) -> None:
    events = _load_events()
    events.append(event)
    if len(events) > 500:
        events = events[-500:]
    _events_path().write_text(json.dumps(events, indent=2, ensure_ascii=False), encoding="utf-8")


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
    reason: str = "plasticity",
    label: str = "",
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
    _append_event(
        {
            "ts": now,
            "reason": reason,
            "label": label or f"{u} ↔ {v}",
            "delta": round(next_w - cur_eff, 3),
            "edges_touched": 1,
        }
    )
    return updated


def reinforce_subgraph_for_nodes(
    node_ids: set[str],
    edges: list[dict[str, Any]],
    delta: float,
    *,
    grade: str | None = None,
    reason: str = "plasticity",
    label: str = "",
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
        _append_event(
            {
                "ts": now,
                "reason": reason,
                "label": label or next(iter(node_ids), ""),
                "delta": round(delta, 3),
                "edges_touched": updated_count,
            }
        )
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


def _paper_attr(paper: Any, name: str, default: Any = None) -> Any:
    if isinstance(paper, dict):
        return paper.get(name, default)
    return getattr(paper, name, default)


def compute_synaptic_pulse(
    enriched_graph: dict[str, Any],
    papers: list[Any],
    due_cards: int = 0,
    now: float | None = None,
) -> dict[str, Any]:
    """Compute a 7-day synaptic vitality & learning growth pulse across reads, graph, and FSRS."""
    from datetime import date, datetime, timedelta

    ts_now = now if now is not None else time.time()
    cutoff_7d = ts_now - 7 * 86400.0
    today_dt = datetime.fromtimestamp(ts_now).date()
    week_start_iso = (today_dt - timedelta(days=6)).isoformat()

    nodes = enriched_graph.get("nodes") or []
    edges = enriched_graph.get("edges") or []
    weights = _load_weights()
    events = _load_events()

    # 1. Reads & concepts linked in the last 7 days
    reads_this_week = 0
    concepts_7d: set[str] = set()
    latest_activity_ts = 0.0

    for p in papers:
        raw_rd = str(_paper_attr(p, "readDate", "") or "").strip()[:10]
        if re.match(r"^\d{4}-\d{2}-\d{2}$", raw_rd):
            try:
                rd_date = date.fromisoformat(raw_rd)
                rd_ts = datetime(rd_date.year, rd_date.month, rd_date.day, 12, 0).timestamp()
                if rd_ts > latest_activity_ts:
                    latest_activity_ts = rd_ts
            except Exception:
                pass
            if week_start_iso <= raw_rd <= today_dt.isoformat():
                reads_this_week += 1
                for c in (_paper_attr(p, "concepts", []) or []):
                    cs = str(c).strip()
                    if cs:
                        concepts_7d.add(cs)

    concepts_linked_this_week = len(concepts_7d)

    # 2. Synaptic events in the last 7 days
    events_7d = [ev for ev in events if float(ev.get("ts") or 0) >= cutoff_7d]
    for ev in events:
        ets = float(ev.get("ts") or 0)
        if ets > latest_activity_ts:
            latest_activity_ts = ets

    edges_strengthened_7d = 0
    sum_delta_7d = 0.0
    for ev in events_7d:
        d = float(ev.get("delta") or 0.0)
        touched = int(ev.get("edges_touched") or 0)
        if d > 0:
            edges_strengthened_7d += touched
        sum_delta_7d += d * max(1, min(touched, 4))

    # Fall back to recent timestamps in synaptic_weights.json if events log is still empty
    if not events_7d:
        for rec in weights.values():
            lr = float(rec.get("last_reinforced") or 0.0)
            if lr >= cutoff_7d and int(rec.get("reinforcements") or 0) > 0:
                edges_strengthened_7d += 1
                sum_delta_7d += max(0.05, float(rec.get("weight", BASELINE_WEIGHT)) - BASELINE_WEIGHT)

    for rec in weights.values():
        lr = float(rec.get("last_reinforced") or 0.0)
        if lr > latest_activity_ts:
            latest_activity_ts = lr

    if sum_delta_7d > 0:
        net_strength_pct_7d = round(min(250.0, sum_delta_7d * 18.0), 1)
    elif reads_this_week > 0 and concepts_linked_this_week > 0:
        net_strength_pct_7d = round(min(120.0, (reads_this_week * 4.5) + (concepts_linked_this_week * 1.2)), 1)
    else:
        net_strength_pct_7d = 0.0

    # 3. Decay / cooling inspection across stored weights
    decaying_edges_count = 0
    decay_drops: list[float] = []
    decaying_node_ids: set[str] = set()
    for key, rec in weights.items():
        raw_w = float(rec.get("weight", BASELINE_WEIGHT))
        eff_w = compute_effective_strength(raw_w, rec.get("last_reinforced"), now=ts_now)
        drop = raw_w - eff_w
        if drop >= 0.025:
            decaying_edges_count += 1
            decay_drops.append(drop)
            parts = key.split("||")
            if len(parts) == 2:
                decaying_node_ids.add(parts[0])
                decaying_node_ids.add(parts[1])

    decay_loss_pct = round((sum(decay_drops) / len(decay_drops)) * 100.0, 1) if decay_drops else 0.0

    # 4. Aggregate graph counts
    strong_synapses_count = sum(1 for e in edges if float(e.get("strength", BASELINE_WEIGHT)) >= 0.55)
    reinforced_edges_count = sum(1 for e in edges if int(e.get("reinforcements", 0)) > 0)

    if latest_activity_ts > 0:
        days_since_last_activity = max(0, int((ts_now - latest_activity_ts) // 86400))
    else:
        days_since_last_activity = 7

    # 5. Hot & fading nodes
    hot_candidates = [
        {
            "id": str(n.get("id") or ""),
            "label": str(n.get("label") or ""),
            "kind": str(n.get("kind") or ""),
            "avg_strength": round(float(n.get("avg_strength", BASELINE_WEIGHT)), 3),
        }
        for n in nodes
        if float(n.get("avg_strength", BASELINE_WEIGHT)) > 0.35
    ]
    hot_candidates.sort(key=lambda x: x["avg_strength"], reverse=True)
    hot_nodes = hot_candidates[:4]

    fading_candidates: list[dict[str, Any]] = []
    for n in nodes:
        nid = str(n.get("id") or "")
        lbl = str(n.get("label") or "")
        kind = str(n.get("kind") or "")
        avg_s = round(float(n.get("avg_strength", BASELINE_WEIGHT)), 3)
        n_due = int(n.get("due_cards_count") or 0)
        is_decaying = nid in decaying_node_ids
        is_cold_done = kind == "paper" and n.get("status") == "done" and avg_s <= 0.30
        if n_due > 0 or is_decaying or is_cold_done:
            reason_txt = (
                f"{n_due} FSRS due"
                if n_due > 0
                else "Synapse cooling"
                if is_decaying
                else "Unreviewed"
            )
            fading_candidates.append(
                {
                    "id": nid,
                    "label": lbl,
                    "kind": kind,
                    "due_cards_count": n_due,
                    "avg_strength": avg_s,
                    "reason": reason_txt,
                }
            )
    fading_candidates.sort(
        key=lambda x: (-x["due_cards_count"], x["avg_strength"])
    )
    fading_nodes = fading_candidates[:4]

    recent_activity = [
        {
            "ts": float(ev.get("ts") or 0),
            "reason": str(ev.get("reason") or "plasticity"),
            "label": str(ev.get("label") or ""),
            "delta": round(float(ev.get("delta") or 0.0), 3),
            "edges_touched": int(ev.get("edges_touched") or 0),
        }
        for ev in reversed(events[-5:])
    ]

    # 6. Vitality state & playful neuro-inspired copy
    if reads_this_week >= 3 or edges_strengthened_7d >= 10:
        state = "thriving"
        tone = "teal"
        if edges_strengthened_7d > 0:
            headline = (
                f"Synapses firing — {reads_this_week} reads & "
                f"{edges_strengthened_7d} connections strengthened this week"
            )
        else:
            headline = (
                f"Graph thriving — {reads_this_week} reads wove "
                f"{concepts_linked_this_week} concept links this week"
            )
        subtext = (
            f"Net synaptic plasticity +{net_strength_pct_7d}% · {strong_synapses_count} strong pathways active."
            + (f" {due_cards} FSRS card{'s' if due_cards != 1 else ''} ready to lock in." if due_cards > 0 else " Great momentum for a cross-paper synthesis.")
        )
        cta_label = "Review Due Cards" if due_cards > 0 else "Explore Graph"
        cta_href = "/quiz" if due_cards > 0 else "/graph"
    elif reads_this_week >= 1 or edges_strengthened_7d >= 1:
        state = "growing"
        tone = "teal"
        if edges_strengthened_7d > 0:
            headline = f"Graph growing — strengthened {edges_strengthened_7d} synapses (+{net_strength_pct_7d}%) this week"
        else:
            headline = f"Graph growing — {reads_this_week} read added {concepts_linked_this_week} live concept links"
        subtext = (
            f"{strong_synapses_count} strong pathways across {len(nodes)} nodes."
            + (f" {due_cards} FSRS card{'s' if due_cards != 1 else ''} due." if due_cards > 0 else " Add a quote or Socratic link to wire another bridge.")
        )
        cta_label = "Review Due Cards" if due_cards > 0 else "Open Graph"
        cta_href = "/quiz" if due_cards > 0 else "/graph"
    elif days_since_last_activity <= 3:
        state = "steady"
        tone = "slate"
        headline = "Synapses holding steady — one quote or quick recall keeps LTP warm"
        subtext = (
            f"{strong_synapses_count} strong pathways · {len(nodes)} nodes & {len(edges)} edges in your vault."
        )
        cta_label = "Review Due Cards" if due_cards > 0 else "Continue Reading"
        cta_href = "/quiz" if due_cards > 0 else "/reads?tab=reading"
    elif decaying_edges_count > 0 or due_cards > 0:
        state = "fading"
        tone = "amber"
        cooling_n = decaying_edges_count or due_cards
        loss_n = decay_loss_pct or 2.5
        headline = f"Synaptic drift — {cooling_n} connections cooled (-{loss_n}%) after {days_since_last_activity} quiet days"
        subtext = "Ebbinghaus decay is gently thinning unused links. A 2-minute recall or quote re-fires them."
        cta_label = "Re-fire in Quiz" if due_cards > 0 else "Re-fire Fading Cluster"
        cta_href = "/quiz" if due_cards > 0 else "/graph"
    else:
        state = "dormant"
        tone = "amber"
        headline = f"Quiet cortex ({days_since_last_activity}d) — connections are cooling; 1 paper or quick recall wakes the graph"
        subtext = f"{len(nodes)} nodes & {len(edges)} edges waiting for a fresh link or FSRS check."
        cta_label = "Open a Paper"
        cta_href = "/reads?tab=reading"

    return {
        "state": state,
        "tone": tone,
        "headline": headline,
        "subtext": subtext,
        "cta_label": cta_label,
        "cta_href": cta_href,
        "reads_this_week": reads_this_week,
        "concepts_linked_this_week": concepts_linked_this_week,
        "edges_strengthened_7d": edges_strengthened_7d,
        "net_strength_pct_7d": net_strength_pct_7d,
        "decaying_edges_count": decaying_edges_count,
        "decay_loss_pct": decay_loss_pct,
        "strong_synapses_count": strong_synapses_count,
        "reinforced_edges_count": reinforced_edges_count,
        "total_nodes": len(nodes),
        "total_edges": len(edges),
        "due_cards": due_cards,
        "days_since_last_activity": days_since_last_activity,
        "hot_nodes": hot_nodes,
        "fading_nodes": fading_nodes,
        "recent_activity": recent_activity,
    }
