"""Google Tasks (gtasks CLI) and Hybrid Google Calendar (.ics + MCP snapshot) for Home."""

from __future__ import annotations

import json
import shutil
import subprocess
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx
import icalendar
import recurring_ical_events

from . import config

ICS_CACHE_TTL_SEC = 300.0
_ICS_CACHE: dict[str, tuple[float, bytes]] = {}


def clear_ics_cache() -> None:
    _ICS_CACHE.clear()


# ---------------------------------------------------------------------------
# Google Tasks (`gtasks` CLI bridge)
# ---------------------------------------------------------------------------


def _find_gtasks_bin() -> str | None:
    found = shutil.which("gtasks")
    if found:
        return found
    local_bin = Path.home() / ".local" / "bin" / "gtasks"
    if local_bin.is_file():
        return str(local_bin)
    return None


def list_google_tasks() -> dict[str, Any]:
    gtasks_bin = _find_gtasks_bin()
    if not gtasks_bin:
        return {"available": False, "lists": [], "tasks": []}

    try:
        lists_proc = subprocess.run(
            [gtasks_bin, "lists", "--json"],
            capture_output=True,
            text=True,
            timeout=12,
        )
        if lists_proc.returncode != 0:
            return {"available": False, "lists": [], "tasks": []}
        raw_lists = json.loads(lists_proc.stdout or "[]")

        tasks_proc = subprocess.run(
            [gtasks_bin, "tasks", "--json"],
            capture_output=True,
            text=True,
            timeout=12,
        )
        if tasks_proc.returncode != 0:
            return {"available": False, "lists": [], "tasks": []}
        raw_tasks = json.loads(tasks_proc.stdout or "{}")
    except Exception:
        return {"available": False, "lists": [], "tasks": []}

    lists_out: list[dict[str, str]] = []
    title_to_id: dict[str, str] = {}
    if isinstance(raw_lists, list):
        for item in raw_lists:
            if not isinstance(item, dict):
                continue
            lid = str(item.get("id") or "").strip()
            ltitle = str(item.get("title") or "").strip()
            if lid or ltitle:
                lists_out.append({"id": lid, "title": ltitle})
                if ltitle:
                    title_to_id[ltitle] = lid

    tasks_out: list[dict[str, Any]] = []

    def _append_task(t: dict[str, Any], default_list_title: str = "") -> None:
        status = str(t.get("status") or "needsAction")
        if status.lower() == "completed":
            return
        ltitle = str(t.get("list_title") or default_list_title or "").strip()
        lid = str(t.get("list_id") or title_to_id.get(ltitle, "")).strip()
        tid = str(t.get("id") or "").strip()
        title = str(t.get("title") or "").strip()
        if not tid and not title:
            return
        due_raw = t.get("due")
        due_str = str(due_raw).strip() if due_raw else None
        tasks_out.append(
            {
                "id": tid,
                "list_id": lid,
                "list_title": ltitle,
                "title": title,
                "notes": str(t.get("notes") or ""),
                "due": due_str,
                "status": status,
                "parent": str(t.get("parent")).strip() if t.get("parent") else None,
            }
        )

    if isinstance(raw_tasks, dict):
        for ltitle, items in raw_tasks.items():
            if not isinstance(items, list):
                continue
            for item in items:
                if isinstance(item, dict):
                    _append_task(item, default_list_title=str(ltitle))
    elif isinstance(raw_tasks, list):
        for item in raw_tasks:
            if isinstance(item, dict):
                _append_task(item)

    return {
        "available": True,
        "lists": lists_out,
        "tasks": tasks_out,
    }


def create_google_task(
    list_name: str,
    title: str,
    due: str | None = None,
    notes: str | None = None,
) -> dict[str, Any]:
    clean_title = (title or "").strip()
    if not clean_title:
        raise ValueError("Task title must not be empty")

    gtasks_bin = _find_gtasks_bin()
    if not gtasks_bin:
        raise RuntimeError("gtasks CLI is not available on this machine")

    target_list = (list_name or "").strip()
    if not target_list:
        cur = list_google_tasks()
        if cur["lists"]:
            target_list = cur["lists"][0]["title"]
        else:
            target_list = "My Tasks"

    cmd = [gtasks_bin, "add", clean_title, "--list", target_list]
    if due and due.strip():
        cmd.extend(["--due", due.strip()[:10]])
    if notes and notes.strip():
        cmd.extend(["--notes", notes.strip()])

    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        timeout=12,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or f"gtasks add failed (code {proc.returncode})").strip()
        raise RuntimeError(err)

    created_task: dict[str, Any] = {
        "id": "",
        "list_id": "",
        "list_title": target_list,
        "title": clean_title,
        "notes": (notes or "").strip(),
        "due": due.strip()[:10] if due and due.strip() else None,
        "status": "needsAction",
        "parent": None,
    }
    # Try to pick up the real assigned ID from the refreshed list.
    try:
        refreshed = list_google_tasks()
        for t in refreshed.get("tasks", []):
            if t["title"] == clean_title and (
                t["list_title"] == target_list or t["list_id"] == target_list
            ):
                created_task = t
                break
    except Exception:
        pass

    return {
        "ok": True,
        "task": created_task,
        "message": (proc.stdout or "Task added.").strip(),
    }


def complete_google_task(list_name: str, task_id: str) -> dict[str, Any]:
    clean_id = (task_id or "").strip()
    if not clean_id:
        raise ValueError("Task ID must not be empty")

    gtasks_bin = _find_gtasks_bin()
    if not gtasks_bin:
        raise RuntimeError("gtasks CLI is not available on this machine")

    target_list = (list_name or "").strip()
    if not target_list:
        cur = list_google_tasks()
        for t in cur.get("tasks", []):
            if t["id"] == clean_id:
                target_list = t["list_title"] or t["list_id"]
                break
    if not target_list:
        raise ValueError("Task list name is required to complete a task")

    proc = subprocess.run(
        [gtasks_bin, "done", clean_id, "--list", target_list],
        capture_output=True,
        text=True,
        timeout=12,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or f"gtasks done failed (code {proc.returncode})").strip()
        raise RuntimeError(err)

    return {
        "ok": True,
        "message": (proc.stdout or "Task completed.").strip(),
    }


# ---------------------------------------------------------------------------
# Hybrid Google Calendar (.ics private feed + MCP Sync Snapshot)
# ---------------------------------------------------------------------------


def _snapshot_path() -> Path:
    return config.CACHE_DIR / "calendar_snapshot.json"


def _local_tz():
    return datetime.now().astimezone().tzinfo or timezone.utc


def parse_ics_events(
    ics_bytes: bytes,
    days: int = 7,
    reference_now: datetime | None = None,
) -> list[dict[str, Any]]:
    """Parse raw .ics bytes and expand recurring VEVENTs in local system timezone."""
    cal = icalendar.Calendar.from_ical(ics_bytes)
    local_tz = _local_tz()
    now_local = reference_now.astimezone(local_tz) if reference_now else datetime.now(local_tz)
    start_local = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
    window_days = max(1, min(int(days), 60))
    end_local = start_local + timedelta(days=window_days)

    cal_name = str(cal.get("X-WR-CALNAME") or "Google Calendar").strip()
    components = recurring_ical_events.of(cal).between(start_local, end_local)

    rows: list[tuple[datetime, int, str, dict[str, Any]]] = []
    seen: set[tuple[str, str]] = set()

    for comp in components:
        if getattr(comp, "name", "") != "VEVENT":
            continue
        dtstart_prop = comp.get("DTSTART")
        if dtstart_prop is None:
            continue
        dtstart = dtstart_prop.dt

        dtend_prop = comp.get("DTEND")
        dtend = dtend_prop.dt if dtend_prop is not None else None
        if dtend is None:
            dur_prop = comp.get("DURATION")
            if dur_prop is not None and isinstance(dur_prop.dt, timedelta):
                dtend = dtstart + dur_prop.dt

        is_all_day = isinstance(dtstart, date) and not isinstance(dtstart, datetime)
        if is_all_day:
            start_str = dtstart.isoformat()
            if isinstance(dtend, datetime):
                end_str = dtend.date().isoformat()
            elif isinstance(dtend, date):
                end_str = dtend.isoformat()
            else:
                end_str = (dtstart + timedelta(days=1)).isoformat()
            sort_dt = datetime(dtstart.year, dtstart.month, dtstart.day, 0, 0, tzinfo=local_tz)
        else:
            assert isinstance(dtstart, datetime)
            s_local = dtstart.astimezone(local_tz) if dtstart.tzinfo else dtstart.replace(tzinfo=local_tz)
            if isinstance(dtend, datetime):
                e_local = dtend.astimezone(local_tz) if dtend.tzinfo else dtend.replace(tzinfo=local_tz)
            else:
                e_local = s_local + timedelta(hours=1)
            start_str = s_local.isoformat()
            end_str = e_local.isoformat()
            sort_dt = s_local

        uid = str(comp.get("UID") or "").strip()
        summary = str(comp.get("SUMMARY") or "Untitled Event").strip()
        location = str(comp.get("LOCATION") or "").strip()
        event_id = f"{uid}:{start_str}" if uid else f"{summary}:{start_str}"

        dedup_key = (event_id, start_str)
        if dedup_key in seen:
            continue
        seen.add(dedup_key)

        item = {
            "id": event_id,
            "title": summary,
            "start": start_str,
            "end": end_str,
            "all_day": is_all_day,
            "location": location,
            "calendar": cal_name,
        }
        rows.append((sort_dt, 0 if is_all_day else 1, summary.lower(), item))

    rows.sort(key=lambda r: (r[0], r[1], r[2]))
    return [r[3] for r in rows]


def _fetch_ics_bytes(url: str, force_refresh: bool = False) -> tuple[bytes, float]:
    now = time.time()
    cached = _ICS_CACHE.get(url)
    if not force_refresh and cached is not None:
        ts, data = cached
        if now - ts < ICS_CACHE_TTL_SEC:
            return data, ts
    with httpx.Client(timeout=10.0, follow_redirects=True) as client:
        resp = client.get(url)
        resp.raise_for_status()
        raw = resp.content
    _ICS_CACHE[url] = (now, raw)
    return raw, now


def _normalize_event_dict(raw: dict[str, Any], idx: int = 0) -> dict[str, Any] | None:
    title = str(raw.get("title") or raw.get("summary") or "").strip()
    if not title:
        return None

    def _extract_time(val: Any) -> tuple[str, bool]:
        if isinstance(val, dict):
            if val.get("dateTime"):
                return str(val["dateTime"]).strip(), False
            if val.get("date"):
                return str(val["date"]).strip(), True
            return "", False
        s = str(val or "").strip()
        is_date_only = len(s) == 10 and s[4:5] == "-" and s[7:8] == "-"
        return s, is_date_only

    start_str, inferred_all_day = _extract_time(raw.get("start"))
    if not start_str:
        return None
    end_str, _ = _extract_time(raw.get("end"))
    if not end_str:
        end_str = start_str

    all_day = bool(raw["all_day"]) if "all_day" in raw else inferred_all_day
    event_id = str(raw.get("id") or f"mcp-{idx}-{start_str}").strip()
    location = str(raw.get("location") or "").strip()
    calendar = str(raw.get("calendar") or raw.get("calendar_name") or "Google Calendar").strip()

    return {
        "id": event_id,
        "title": title,
        "start": start_str,
        "end": end_str,
        "all_day": all_day,
        "location": location,
        "calendar": calendar,
    }


def _event_sort_key(ev: dict[str, Any]) -> tuple[str, int, str]:
    start = str(ev.get("start") or "")
    return (start, 0 if ev.get("all_day") else 1, str(ev.get("title") or "").lower())


def _event_in_window(ev: dict[str, Any], window_start: date, window_end: date) -> bool:
    start_s = str(ev.get("start") or "")[:10]
    end_s = str(ev.get("end") or start_s)[:10]
    try:
        sd = date.fromisoformat(start_s)
        ed = date.fromisoformat(end_s) if end_s else sd
    except ValueError:
        return True
    # Keep events that overlap [window_start, window_end).
    return ed >= window_start and sd < window_end


def _load_snapshot() -> tuple[list[dict[str, Any]], float | None]:
    path = _snapshot_path()
    if not path.is_file():
        return [], None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return [], None
        synced_at = data.get("synced_at")
        raw_events = data.get("events")
        if not isinstance(raw_events, list):
            return [], float(synced_at) if isinstance(synced_at, (int, float)) else None
        events = [e for e in raw_events if isinstance(e, dict)]
        return events, float(synced_at) if isinstance(synced_at, (int, float)) else None
    except Exception:
        return [], None


def save_calendar_mcp_snapshot(events: list[dict[str, Any]]) -> dict[str, Any]:
    normalized: list[dict[str, Any]] = []
    for idx, raw in enumerate(events or []):
        if not isinstance(raw, dict):
            continue
        norm = _normalize_event_dict(raw, idx=idx)
        if norm:
            normalized.append(norm)
    normalized.sort(key=_event_sort_key)

    path = _snapshot_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "synced_at": time.time(),
        "events": normalized,
    }
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return {"ok": True, "count": len(normalized)}


def get_calendar_events(days: int = 7, force_refresh: bool = False) -> dict[str, Any]:
    window_days = max(1, min(int(days), 60))
    secrets = config.load_local_secrets()
    ics_url = str(secrets.get("calendar_ics_url") or "").strip()

    if ics_url:
        host = urlparse(ics_url).netloc or None
        try:
            raw_bytes, fetched_ts = _fetch_ics_bytes(ics_url, force_refresh=force_refresh)
            events = parse_ics_events(raw_bytes, days=window_days)
            return {
                "source": "ics",
                "has_ics_url": True,
                "ics_host": host,
                "synced_at": fetched_ts,
                "events": events,
            }
        except Exception:
            # Graceful fallback to cached MCP snapshot if feed temporarily fails.
            snap_events, snap_ts = _load_snapshot()
            today = date.today()
            filtered = [e for e in snap_events if _event_in_window(e, today, today + timedelta(days=window_days))]
            return {
                "source": "mcp" if filtered else "ics",
                "has_ics_url": True,
                "ics_host": host,
                "synced_at": snap_ts,
                "events": filtered,
            }

    snap_events, snap_ts = _load_snapshot()
    today = date.today()
    filtered = [e for e in snap_events if _event_in_window(e, today, today + timedelta(days=window_days))]
    filtered.sort(key=_event_sort_key)
    return {
        "source": "mcp" if snap_events else "none",
        "has_ics_url": False,
        "ics_host": None,
        "synced_at": snap_ts,
        "events": filtered,
    }


def set_calendar_ics_url(url: str) -> dict[str, Any]:
    cleaned = (url or "").strip()
    secrets = config.load_local_secrets()
    existing_url = str(secrets.get("calendar_ics_url") or "").strip()
    existing_host = urlparse(existing_url).netloc if existing_url else None

    if not cleaned:
        secrets.pop("calendar_ics_url", None)
        config.save_local_secrets(secrets)
        clear_ics_cache()
        return {
            "ok": True,
            "has_ics_url": False,
            "ics_host": None,
            "event_count": 0,
            "error": None,
        }

    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return {
            "ok": False,
            "has_ics_url": bool(existing_url),
            "ics_host": existing_host,
            "event_count": 0,
            "error": "Calendar feed URL must start with http:// or https:// and include a valid host.",
        }

    try:
        raw_bytes, _ = _fetch_ics_bytes(cleaned, force_refresh=True)
        events = parse_ics_events(raw_bytes, days=14)
    except Exception as exc:
        _ICS_CACHE.pop(cleaned, None)
        return {
            "ok": False,
            "has_ics_url": bool(existing_url),
            "ics_host": existing_host,
            "event_count": 0,
            "error": f"Failed to fetch or parse calendar feed: {exc}",
        }

    secrets["calendar_ics_url"] = cleaned
    config.save_local_secrets(secrets)
    return {
        "ok": True,
        "has_ics_url": True,
        "ics_host": parsed.netloc,
        "event_count": len(events),
        "error": None,
    }
