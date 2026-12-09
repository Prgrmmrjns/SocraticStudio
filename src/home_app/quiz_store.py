"""Lightweight local Quiz history & mastery store for Socratic Studio."""

from __future__ import annotations

import json
import time
import uuid
from pathlib import Path
from typing import Any

from .config import CACHE_DIR


def _quiz_store_path() -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    return CACHE_DIR / "quiz_history.json"


def _load_raw() -> list[dict[str, Any]]:
    path = _quiz_store_path()
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_raw(entries: list[dict[str, Any]]) -> None:
    path = _quiz_store_path()
    path.write_text(json.dumps(entries, indent=2, ensure_ascii=False), encoding="utf-8")


def list_quiz_history() -> dict[str, Any]:
    entries = _load_raw()
    entries.sort(key=lambda e: float(e.get("created_at") or 0), reverse=True)

    # Aggregate open improvements and latest grade per node/concept
    recent_improvements: list[dict[str, str]] = []
    seen_imp: set[str] = set()
    node_grades: dict[str, dict[str, Any]] = {}

    for item in entries:
        grade = str(item.get("grade") or "").strip()
        ts = item.get("created_at") or 0
        topic = str(item.get("topic") or "").strip()
        for label in item.get("node_labels") or []:
            lbl = str(label).strip()
            if lbl and lbl not in node_grades:
                node_grades[lbl] = {"grade": grade, "updated_at": ts, "topic": topic}
        for imp in item.get("improvements") or []:
            clean = str(imp).strip()
            if clean and clean.lower() not in seen_imp:
                seen_imp.add(clean.lower())
                recent_improvements.append(
                    {
                        "text": clean,
                        "topic": topic,
                        "quiz_id": str(item.get("id") or ""),
                    }
                )

    return {
        "quizzes": entries,
        "node_grades": node_grades,
        "recent_improvements": recent_improvements[:12],
    }


def record_quiz_result(
    *,
    topic: str,
    scope: str = "whole_graph",
    node_labels: list[str] | None = None,
    grade: str = "",
    strengths: list[str] | None = None,
    improvements: list[str] | None = None,
    summary: str = "",
    quiz_id: str | None = None,
) -> dict[str, Any]:
    entries = _load_raw()
    clean_topic = (topic or "").strip() or "Knowledge Graph Quiz"
    clean_grade = (grade or "").strip() or "Completed"
    clean_nodes = [str(n).strip() for n in (node_labels or []) if str(n).strip()]
    clean_strengths = [str(s).strip() for s in (strengths or []) if str(s).strip()]
    clean_improvements = [str(i).strip() for i in (improvements or []) if str(i).strip()]

    if quiz_id:
        for idx, existing in enumerate(entries):
            if existing.get("id") == quiz_id:
                updated = {
                    **existing,
                    "topic": clean_topic,
                    "scope": scope,
                    "node_labels": clean_nodes,
                    "grade": clean_grade,
                    "strengths": clean_strengths,
                    "improvements": clean_improvements,
                    "summary": (summary or "").strip(),
                    "updated_at": time.time(),
                }
                entries[idx] = updated
                _save_raw(entries)
                return {"ok": True, "quiz": updated}

    entry = {
        "id": uuid.uuid4().hex[:10],
        "topic": clean_topic,
        "scope": scope,
        "node_labels": clean_nodes,
        "grade": clean_grade,
        "strengths": clean_strengths,
        "improvements": clean_improvements,
        "summary": (summary or "").strip(),
        "created_at": time.time(),
    }
    entries.insert(0, entry)
    _save_raw(entries)
    return {"ok": True, "quiz": entry}


def delete_quiz_result(quiz_id: str) -> dict[str, Any]:
    entries = _load_raw()
    next_entries = [e for e in entries if e.get("id") != quiz_id]
    _save_raw(next_entries)
    return {"ok": True, "deleted": len(entries) - len(next_entries) > 0}
