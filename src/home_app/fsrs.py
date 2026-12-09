"""Zero-dependency FSRS-4.5 spaced repetition scheduler & local flashcard store for Socratic Studio."""

from __future__ import annotations

import json
import math
import time
import uuid
from pathlib import Path
from typing import Any

from .config import CACHE_DIR

# Standard FSRS-4.5 default parameters (17 weights)
FSRS_W = (
    0.4072, 1.1829, 3.1262, 15.4722,  # initial stabilities for Again, Hard, Good, Easy
    7.2102, 0.5316, 1.0651, 0.0234,   # difficulty params
    1.616, 0.1544, 1.0824, 1.9813,    # recall stability params
    0.0953, 0.2975, 2.2042, 0.2407,   # forget stability params
    2.9466,                            # hard penalty / easy bonus scale
)
REQUEST_RETENTION = 0.90
FACTOR = 19.0 / 81.0
DECAY = -0.5


def _store_path() -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    return CACHE_DIR / "fsrs_cards.json"


def _load_cards() -> list[dict[str, Any]]:
    path = _store_path()
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_cards(cards: list[dict[str, Any]]) -> None:
    path = _store_path()
    path.write_text(json.dumps(cards, indent=2, ensure_ascii=False), encoding="utf-8")


def retrievability(elapsed_days: float, stability: float) -> float:
    """FSRS power-law forgetting curve: R(t, S) = (1 + FACTOR * t / S)^DECAY."""
    if stability <= 0:
        return 0.0
    t = max(0.0, float(elapsed_days))
    return math.pow(1.0 + FACTOR * t / stability, DECAY)


def next_interval_days(stability: float, target_r: float = REQUEST_RETENTION) -> float:
    """Solve R(t, S) = target_r for t in days."""
    if stability <= 0:
        return 1.0
    ivl = (stability / FACTOR) * (math.pow(target_r, 1.0 / DECAY) - 1.0)
    return max(1.0, round(ivl, 1))


def format_interval_label(days: float) -> str:
    if days < 1.0 / 24.0:
        mins = max(1, round(days * 24 * 60))
        return f"{mins}m"
    if days < 1.0:
        hrs = max(1, round(days * 24))
        return f"{hrs}h"
    if days < 30:
        d = max(1, round(days))
        return f"{d}d"
    if days < 365:
        mo = round(days / 30.0, 1)
        return f"{mo:g}mo"
    yr = round(days / 365.0, 1)
    return f"{yr:g}y"


def simulate_fsrs_step(
    card: dict[str, Any],
    rating: int,
    now: float | None = None,
) -> dict[str, Any]:
    """Compute next FSRS state (stability, difficulty, due_at, interval_days) for rating 1..4."""
    r = max(1, min(4, int(rating)))
    ts_now = now if now is not None else time.time()
    reps = int(card.get("reps") or 0)
    lapses = int(card.get("lapses") or 0)
    cur_s = float(card.get("stability") or 0.0)
    cur_d = float(card.get("difficulty") or 5.0)
    last_rev = card.get("last_reviewed_at")

    if reps == 0 or cur_s <= 0:
        # First review: initialize stability & difficulty
        next_s = FSRS_W[r - 1]
        next_d = FSRS_W[4] - math.exp(FSRS_W[5] * (r - 1)) + 1.0
        next_d = max(1.0, min(10.0, next_d))
        if r == 1:
            ivl_days = 10.0 / (24.0 * 60.0)  # 10 minutes
            next_state = "learning"
            lapses += 1
        elif r == 2:
            ivl_days = max(0.5, min(1.0, next_s))
            next_state = "learning"
        else:
            ivl_days = next_interval_days(next_s)
            next_state = "review"
    else:
        elapsed = max(0.0, (ts_now - float(last_rev or ts_now)) / 86400.0)
        ret = retrievability(elapsed, cur_s)
        # Update difficulty with mean reversion toward D0(Good)
        d0_good = FSRS_W[4] - math.exp(FSRS_W[5] * 2) + 1.0
        next_d = cur_d - FSRS_W[6] * (r - 3)
        next_d = FSRS_W[7] * d0_good + (1.0 - FSRS_W[7]) * next_d
        next_d = max(1.0, min(10.0, next_d))

        if r == 1:
            # Lapse (Again)
            next_s = (
                FSRS_W[11]
                * math.pow(next_d, -FSRS_W[12])
                * (math.pow(cur_s + 1.0, FSRS_W[13]) - 1.0)
                * math.exp(FSRS_W[14] * (1.0 - ret))
            )
            next_s = max(0.2, min(cur_s, next_s))
            ivl_days = 10.0 / (24.0 * 60.0)  # 10 minutes relearning
            next_state = "relearning"
            lapses += 1
        else:
            hard_penalty = FSRS_W[15] if r == 2 else 1.0
            easy_bonus = FSRS_W[16] if r == 4 else 1.0
            inc = (
                math.exp(FSRS_W[8])
                * (11.0 - next_d)
                * math.pow(cur_s, -FSRS_W[9])
                * (math.exp(FSRS_W[10] * (1.0 - ret)) - 1.0)
                * hard_penalty
                * easy_bonus
            )
            next_s = max(0.5, cur_s * (1.0 + inc))
            ivl_days = next_interval_days(next_s)
            if r == 2:
                ivl_days = max(1.0, round(ivl_days * 0.8, 1))
            elif r == 4:
                ivl_days = max(ivl_days + 1.0, round(ivl_days * 1.25, 1))
            next_state = "review"

    return {
        "stability": round(next_s, 3),
        "difficulty": round(next_d, 3),
        "reps": reps + 1,
        "lapses": lapses,
        "state": next_state,
        "interval_days": round(ivl_days, 4),
        "interval_label": format_interval_label(ivl_days),
        "last_reviewed_at": ts_now,
        "due_at": ts_now + ivl_days * 86400.0,
    }


def rating_to_synapse_delta(rating: int) -> float:
    return {1: -0.10, 2: 0.04, 3: 0.14, 4: 0.22}.get(int(rating), 0.10)


def _decorate_card(card: dict[str, Any], now: float) -> dict[str, Any]:
    previews = {
        str(r): simulate_fsrs_step(card, r, now=now)["interval_label"]
        for r in (1, 2, 3, 4)
    }
    due_at = float(card.get("due_at") or 0.0)
    is_due = card.get("status") == "active" and due_at <= now
    cur_s = float(card.get("stability") or 0.0)
    last_rev = card.get("last_reviewed_at")
    ret = (
        round(retrievability((now - float(last_rev)) / 86400.0, cur_s), 3)
        if (cur_s > 0 and last_rev)
        else None
    )
    return {
        **card,
        "is_due": is_due,
        "retrievability": ret,
        "interval_previews": previews,
    }


def list_flashcards() -> dict[str, Any]:
    now = time.time()
    cards = [_decorate_card(c, now) for c in _load_cards()]
    proposed = [c for c in cards if c.get("status") == "proposed"]
    active = [c for c in cards if c.get("status") == "active"]
    due = sorted(
        [c for c in active if c["is_due"]],
        key=lambda c: float(c.get("due_at") or 0.0),
    )
    upcoming = sorted(
        [c for c in active if not c["is_due"]],
        key=lambda c: float(c.get("due_at") or 0.0),
    )

    # Count due cards per paper slug & concept label (for Graph fading-synapse halo)
    due_by_label: dict[str, int] = {}
    for c in due:
        slug = str(c.get("source_slug") or "").strip()
        if slug:
            due_by_label[f"paper:{slug}"] = due_by_label.get(f"paper:{slug}", 0) + 1
        for lbl in c.get("concept_labels") or []:
            key = str(lbl).strip().lower()
            if key:
                due_by_label[key] = due_by_label.get(key, 0) + 1

    return {
        "due_cards": due,
        "proposed_cards": proposed,
        "upcoming_cards": upcoming,
        "stats": {
            "due_count": len(due),
            "proposed_count": len(proposed),
            "total_active": len(active),
        },
        "due_by_label": due_by_label,
    }


def create_flashcard(
    *,
    front: str,
    back: str,
    source_slug: str = "",
    source_page: int | None = None,
    concept_labels: list[str] | None = None,
    status: str = "active",
    origin: str = "manual",
) -> dict[str, Any]:
    clean_front = (front or "").strip()
    clean_back = (back or "").strip()
    if not clean_front or not clean_back:
        raise ValueError("Flashcard front and back must not be empty.")

    now = time.time()
    cards = _load_cards()
    card = {
        "id": uuid.uuid4().hex[:10],
        "front": clean_front,
        "back": clean_back,
        "source_slug": (source_slug or "").strip(),
        "source_page": int(source_page) if source_page else None,
        "concept_labels": [str(c).strip() for c in (concept_labels or []) if str(c).strip()],
        "status": "proposed" if status == "proposed" else "active",
        "origin": origin,
        "state": "new",
        "stability": 0.0,
        "difficulty": 5.0,
        "reps": 0,
        "lapses": 0,
        "created_at": now,
        "last_reviewed_at": None,
        "due_at": now,
    }
    cards.insert(0, card)
    _save_cards(cards)
    return {"ok": True, "card": _decorate_card(card, now)}


def accept_flashcard(
    card_id: str,
    *,
    front: str | None = None,
    back: str | None = None,
    concept_labels: list[str] | None = None,
) -> dict[str, Any]:
    cards = _load_cards()
    now = time.time()
    for idx, c in enumerate(cards):
        if c.get("id") == card_id:
            updated = {
                **c,
                "status": "active",
                "due_at": now,
            }
            if front is not None and front.strip():
                updated["front"] = front.strip()
            if back is not None and back.strip():
                updated["back"] = back.strip()
            if concept_labels is not None:
                updated["concept_labels"] = [str(x).strip() for x in concept_labels if str(x).strip()]
            cards[idx] = updated
            _save_cards(cards)
            return {"ok": True, "card": _decorate_card(updated, now)}
    raise FileNotFoundError(f"Flashcard not found: {card_id}")


def review_flashcard(card_id: str, rating: int) -> dict[str, Any]:
    cards = _load_cards()
    now = time.time()
    for idx, c in enumerate(cards):
        if c.get("id") == card_id:
            step = simulate_fsrs_step(c, rating, now=now)
            updated = {
                **c,
                "status": "active",
                "stability": step["stability"],
                "difficulty": step["difficulty"],
                "reps": step["reps"],
                "lapses": step["lapses"],
                "state": step["state"],
                "last_reviewed_at": step["last_reviewed_at"],
                "due_at": step["due_at"],
            }
            cards[idx] = updated
            _save_cards(cards)
            return {
                "ok": True,
                "card": _decorate_card(updated, now),
                "interval_label": step["interval_label"],
                "synapse_delta": rating_to_synapse_delta(rating),
            }
    raise FileNotFoundError(f"Flashcard not found: {card_id}")


def delete_flashcard(card_id: str) -> dict[str, Any]:
    cards = _load_cards()
    next_cards = [c for c in cards if c.get("id") != card_id]
    _save_cards(next_cards)
    return {"ok": True, "deleted": len(cards) - len(next_cards) > 0}
