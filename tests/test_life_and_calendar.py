"""Unit and E2E tests for Home Life OS modules: config secrets, Journal, Weekly Video, Body, Tasks, Calendar, and MCP tools."""

from __future__ import annotations

import io
import json
import os
import shutil
import stat
import subprocess
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from home_app import calendar_tasks, config, life, mcp_server, server

DEMO_DIR = Path(__file__).resolve().parents[1] / "demo_workspace"


@pytest.fixture()
def life_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[TestClient, Path, Path, Path]:
    cfg_dir = tmp_path / "cfg"
    legacy_dir = tmp_path / "legacy_cfg"
    cache_dir = tmp_path / "cache"
    vault_copy = tmp_path / "vault"
    shutil.copytree(DEMO_DIR, vault_copy)

    monkeypatch.setattr(config, "CONFIG_DIR", cfg_dir)
    monkeypatch.setattr(config, "SETTINGS_PATH", cfg_dir / "settings.json")
    monkeypatch.setattr(config, "LEGACY_CONFIG_DIR", legacy_dir)
    monkeypatch.setattr(config, "LEGACY_SETTINGS_PATH", legacy_dir / "settings.json")
    monkeypatch.setattr(config, "CACHE_DIR", cache_dir)
    monkeypatch.setattr(config, "DEFAULT_VAULT_PATH", str(vault_copy))
    monkeypatch.setattr(server, "DEFAULT_VAULT_PATH", str(vault_copy))

    calendar_tasks.clear_ics_cache()
    config.save_settings(config.HomeSettings(vault_path=str(vault_copy)))
    client = TestClient(server.app)
    return client, vault_copy, cfg_dir, cache_dir


def test_config_modules_local_secrets_and_legacy_migration(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cfg_dir = tmp_path / "home_cfg"
    legacy_dir = tmp_path / "legacy_cfg"
    legacy_dir.mkdir(parents=True)
    custom_vault = str(tmp_path / "migrated_vault")
    (legacy_dir / "settings.json").write_text(
        json.dumps({"vault_path": custom_vault, "strictness": 5, "mode": "teacher"}),
        encoding="utf-8",
    )

    monkeypatch.setattr(config, "CONFIG_DIR", cfg_dir)
    monkeypatch.setattr(config, "SETTINGS_PATH", cfg_dir / "settings.json")
    monkeypatch.setattr(config, "LEGACY_CONFIG_DIR", legacy_dir)
    monkeypatch.setattr(config, "LEGACY_SETTINGS_PATH", legacy_dir / "settings.json")

    assert config.StudioSettings is config.HomeSettings

    # Seamless first-run migration from legacy ~/.config/socratic_studio/settings.json
    loaded = config.load_settings()
    assert loaded.vault_path == custom_vault
    assert loaded.strictness == 5
    assert loaded.mode == "teacher"
    assert loaded.enabled_modules == {"journal": True, "body": True, "calendar_tasks": True}
    assert (cfg_dir / "settings.json").is_file()

    # Partial enabled_modules merges cleanly with defaults
    partial = config.HomeSettings(vault_path=custom_vault, enabled_modules={"body": False})
    assert partial.enabled_modules == {"journal": True, "body": False, "calendar_tasks": True}

    # Private local secrets stored strictly in CONFIG_DIR/local_secrets.json with chmod 0o600
    saved_sec = config.save_local_secrets({"calendar_ics_url": "https://example.test/private.ics"})
    assert saved_sec["calendar_ics_url"] == "https://example.test/private.ics"
    sec_path = cfg_dir / "local_secrets.json"
    assert sec_path.is_file()
    mode = stat.S_IMODE(os.stat(sec_path).st_mode)
    assert mode == 0o600
    assert config.load_local_secrets()["calendar_ics_url"] == "https://example.test/private.ics"


def test_journal_read_write_preserves_garmin_frontmatter_and_sections_and_uploads_photo(
    life_env: tuple[TestClient, Path, Path, Path],
) -> None:
    client, vault, _, _ = life_env

    # Create a realistic existing daily note with Garmin frontmatter, unquoted bedtime, gaming key, and extra sections
    month_dir = vault / "Journal" / "2026-12"
    photos_dir = month_dir / "photos"
    photos_dir.mkdir(parents=True, exist_ok=True)

    existing_photo = photos_dir / "2026-12-04_134334.jpg"
    img = Image.new("RGB", (64, 64), color=(13, 148, 136))
    img.save(existing_photo, format="JPEG")

    daily_file = month_dir / "04-12-2026.md"
    daily_file.write_text(
        "---\n"
        "type: daily\n"
        'date: "2026-12-04"\n'
        "sleep: 7.8\n"
        "gaming:\n"
        "planned: true\n"
        "reflected: false\n"
        "rhr: 54\n"
        "body_battery: 94\n"
        "stress: 31\n"
        "steps: 9851\n"
        "sleep_score: 89\n"
        "hrv: 57\n"
        "bedtime: 00:39\n"
        "sleptBy23: false\n"
        "claudeScore: 15\n"
        "---\n\n"
        "# Goal\n\n"
        "Finish chapter 2 derivation.\n\n"
        "# Morning\n\n"
        "- Fun thing today: espresso walk\n\n"
        "# Notes\n\n"
        "Initial scratch note.\n\n"
        "# Reflection\n\n"
        "- Highlight:\n"
        "- Grateful for:\n"
        "- Tomorrow:\n\n"
        "# Photo\n\n"
        "![[Journal/2026-12/photos/2026-12-04_134334.jpg]]\n",
        encoding="utf-8",
    )

    # Read existing day — verify unquoted sexagesimal bedtime parsed cleanly and zero gaming/scores exposed
    r_get = client.get("/api/journal/day/2026-12-04")
    assert r_get.status_code == 200
    body_json = r_get.json()
    raw_dump = json.dumps(body_json).lower()
    assert "gaming" not in raw_dump
    assert "sleep_score" not in raw_dump
    assert "claudescore" not in raw_dump
    assert body_json["exists"] is True
    assert body_json["notes"] == "Initial scratch note."
    assert body_json["metrics"]["sleep"] == 7.8
    assert body_json["metrics"]["bedtime"] == "00:39"
    assert body_json["metrics"]["hrv"] == 57.0
    assert body_json["metrics"]["body_battery"] == 94
    assert len(body_json["photos"]) == 1
    assert body_json["photos"][0]["url"] == "/api/studio/journal/media/Journal/2026-12/photos/2026-12-04_134334.jpg"

    # Update ONLY # Notes and # Reflection; verify EVERY other frontmatter key and section stays intact!
    r_put = client.put(
        "/api/journal/day/2026-12-04",
        json={
            "highlight": "Clean derivation proof clicked",
            "grateful": "Sunny afternoon walk",
            "tomorrow": "Draft ablation table",
            "notes": "Updated research notes\nwith two lines.",
        },
    )
    assert r_put.status_code == 200
    put_data = r_put.json()
    assert put_data["highlight"] == "Clean derivation proof clicked"
    assert put_data["grateful"] == "Sunny afternoon walk"
    assert put_data["tomorrow"] == "Draft ablation table"
    assert put_data["notes"] == "Updated research notes\nwith two lines."
    assert "gaming" not in json.dumps(put_data).lower()

    disk_text = daily_file.read_text(encoding="utf-8")
    assert "reflected: true" in disk_text
    assert "sleep: 7.8" in disk_text
    assert "hrv: 57" in disk_text
    assert "body_battery: 94" in disk_text
    assert "bedtime: 00:39" in disk_text
    assert "# Goal\n\nFinish chapter 2 derivation." in disk_text
    assert "# Morning\n\n- Fun thing today: espresso walk" in disk_text
    assert "![[Journal/2026-12/photos/2026-12-04_134334.jpg]]" in disk_text

    # Create a brand-new daily note — clean English template with ZERO gaming key
    r_new = client.put(
        "/api/journal/day/2026-12-09",
        json={
            "highlight": "Shipped Home backend",
            "grateful": "Great coffee",
            "tomorrow": "Write paper figures",
            "notes": "Calm morning focus.",
        },
    )
    assert r_new.status_code == 200
    new_file = month_dir / "09-12-2026.md"
    assert new_file.is_file()
    new_raw = new_file.read_text(encoding="utf-8")
    assert "gaming" not in new_raw.lower()
    assert "reflected: true" in new_raw

    # Upload an oversized 2400x1200 PNG -> resized to <=1600px JPEG & embedded under # Photo
    big_buf = io.BytesIO()
    Image.new("RGBA", (2400, 1200), color=(30, 58, 95, 255)).save(big_buf, format="PNG")
    r_photo = client.post(
        "/api/journal/day/2026-12-09/photo",
        files={"file": ("campus.png", big_buf.getvalue(), "image/png")},
    )
    assert r_photo.status_code == 200
    photo_info = r_photo.json()["photo"]
    assert photo_info["rel_path"].startswith("Journal/2026-12/photos/2026-12-09_")
    assert photo_info["rel_path"].endswith(".jpg")
    saved_img_path = vault / photo_info["rel_path"]
    assert saved_img_path.is_file()
    with Image.open(saved_img_path) as resized:
        assert max(resized.size) <= 1600
        assert resized.format == "JPEG"
    assert f"![[{photo_info['rel_path']}]]" in new_file.read_text(encoding="utf-8")

    # Serve media via /api/journal/media/{rel_path} + block path traversal / non-Journal files
    r_media = client.get(f"/api/journal/media/{photo_info['rel_path']}")
    assert r_media.status_code == 200
    assert r_media.headers["content-type"] == "image/jpeg"

    r_block_outside = client.get("/api/journal/media/Papers/Hybrid_Neural_ODEs.md")
    assert r_block_outside.status_code == 403
    r_block_trav = client.get("/api/journal/media/Journal/../../etc/passwd")
    assert r_block_trav.status_code in (403, 404)

    # List days for month
    r_days = client.get("/api/journal/days", params={"month": "2026-12"})
    assert r_days.status_code == 200
    days_by_date = {d["date"]: d for d in r_days.json()["days"]}
    assert days_by_date["2026-12-04"]["has_reflection"] is True
    assert days_by_date["2026-12-04"]["has_note"] is True
    assert days_by_date["2026-12-04"]["photo_count"] == 1
    assert days_by_date["2026-12-04"]["sleep"] == 7.8
    assert days_by_date["2026-12-09"]["photo_count"] == 1

    # Photo sync gracefully reports ran=False when automation script absent
    r_psync = client.post("/api/journal/sync-photos")
    assert r_psync.status_code == 200
    assert r_psync.json()["ran"] is False


def test_weekly_journal_read_write_preserves_video_and_transcript(
    life_env: tuple[TestClient, Path, Path, Path],
) -> None:
    client, vault, _, _ = life_env
    today_iso = date.today().isocalendar()
    cur_week = f"W{today_iso.week:02d}"
    monday = date.fromisocalendar(today_iso.year, today_iso.week, 1)
    sunday = date.fromisocalendar(today_iso.year, today_iso.week, 7)
    month_str = sunday.strftime("%Y-%m")

    month_dir = vault / "Journal" / month_str
    videos_dir = month_dir / "videos"
    videos_dir.mkdir(parents=True, exist_ok=True)
    vid_rel = f"Journal/{month_str}/videos/{monday.isoformat()}-{cur_week}.mp4"
    (vault / vid_rel).write_bytes(b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom")

    week_file = month_dir / f"{sunday.isoformat()} Wochenjournal {cur_week}.md"
    week_file.write_text(
        f"---\n"
        f"type: weekly\n"
        f"week: {cur_week}\n"
        f"start: {monday.isoformat()}\n"
        f"end: {sunday.isoformat()}\n"
        f"planned: true\n"
        f"video: true\n"
        f"---\n\n"
        f"# Goal\n\n"
        f"1. Ship Home Life OS\n"
        f"2.\n"
        f"3.\n\n"
        f"# Video\n\n"
        f"Record 5-10 min reflection.\n\n"
        f"![[{vid_rel}]]\n\n"
        f"> [!quote]- Transcript {monday.isoformat()}-{cur_week}.mp4\n"
        f"> This week went smoothly and sleep improved.\n"
        f"> Next week focus on thesis chapter 3.\n\n"
        f"# Look back\n\n"
        f"- Best moment: Morning run\n\n"
        f"# Keep in mind\n\n"
        f"- [ ] Sleep before 23:00\n"
        f"- [ ] Take afternoon walks\n\n"
        f"# Give back\n\n"
        f"- Cook dinner together\n",
        encoding="utf-8",
    )

    r_cur = client.get("/api/journal/week/current")
    assert r_cur.status_code == 200
    cur = r_cur.json()
    assert cur["week"] == cur_week
    assert cur["exists"] is True
    assert cur["goals"] == ["Ship Home Life OS"]
    assert cur["keep_in_mind"] == ["Sleep before 23:00", "Take afternoon walks"]
    assert "Best moment: Morning run" in cur["look_back"]
    assert cur["video_rel_path"] == vid_rel
    assert cur["video_url"] == f"/api/studio/journal/media/{vid_rel}"
    assert "sleep improved" in cur["transcript"]

    # Update goals, keep_in_mind, look_back — verify # Video, Transcript, and # Give back are untouched!
    r_upd = client.put(
        f"/api/journal/week/{cur_week}",
        json={
            "goals": ["Ship Home Life OS", "Draft Chapter 3 outline"],
            "keep_in_mind": ["Protect morning deep work", "Sleep before 23:00"],
            "look_back": "- Best moment: Morning run\n- Learned: Keep interfaces modular",
        },
    )
    assert r_upd.status_code == 200
    upd = r_upd.json()
    assert upd["goals"] == ["Ship Home Life OS", "Draft Chapter 3 outline"]
    assert upd["keep_in_mind"] == ["Protect morning deep work", "Sleep before 23:00"]
    assert upd["video_rel_path"] == vid_rel
    assert "sleep improved" in upd["transcript"]

    disk_text = week_file.read_text(encoding="utf-8")
    assert f"![[{vid_rel}]]" in disk_text
    assert f"> [!quote]- Transcript {monday.isoformat()}-{cur_week}.mp4" in disk_text
    assert "# Give back\n\n- Cook dinner together" in disk_text

    # Upload a new weekly video to a fresh week -> creates file & embeds video cleanly
    r_vid = client.post(
        "/api/journal/week/W02/video/upload",
        files={"file": ("review.mp4", b"\x00\x00\x00\x18ftypmp42testvideo", "video/mp4")},
    )
    assert r_vid.status_code == 200
    vid_resp = r_vid.json()
    assert vid_resp["ok"] is True
    assert vid_resp["video_rel_path"].endswith("-W02.mp4")
    assert (vault / vid_resp["video_rel_path"]).is_file()

    r_weeks = client.get("/api/journal/weeks", params={"limit": 12})
    assert r_weeks.status_code == 200
    assert len(r_weeks.json()["weeks"]) >= 2


def test_body_summary_deltas_screen_time_and_no_scores(
    life_env: tuple[TestClient, Path, Path, Path],
) -> None:
    client, vault, _, _ = life_env
    auto_dir = vault / ".automation"
    auto_dir.mkdir(parents=True, exist_ok=True)

    # 14 prior days + 14 current days so averages and deltas are deterministic
    anchor = date(2026, 12, 7)
    garmin_data: dict[str, Any] = {}
    for offset in range(28):
        d = anchor - timedelta(days=27 - offset)
        is_current = offset >= 14
        garmin_data[d.isoformat()] = {
            "sleep": 8.0 if is_current else 7.0,
            "bedtime": "22:45" if is_current else "00:30",
            "sleptBy23": is_current,
            "sleep_score": 90,  # must NEVER leak into response
            "hrv": 65 if is_current else 55,
            "rhr": 50 if is_current else 54,
            "body_battery": 85 if is_current else 70,
            "stress": 22 if is_current else 30,
            "steps": 10000 if is_current else 8000,
            **({"activities": [f"Running · 40 min · 7.0 km"]} if offset in (25, 27) else {}),
        }
    (auto_dir / "garmin_history.json").write_text(json.dumps(garmin_data), encoding="utf-8")

    screen_data = {
        "2026-12-06": {"minutes": 120, "apps": [["YouTube", 70], ["Chess.com", 50]]},
        "2026-12-07": {"minutes": 180, "apps": [["YouTube", 100], ["Chess.com", 40], ["Spotify", 40]]},
    }
    (auto_dir / "screen_history.json").write_text(json.dumps(screen_data), encoding="utf-8")

    r_body = client.get("/api/body/summary", params={"days": 14})
    assert r_body.status_code == 200
    body = r_body.json()
    raw_dump = json.dumps(body).lower()
    assert "sleep_score" not in raw_dump
    assert "gaming" not in raw_dump
    assert "claudescore" not in raw_dump

    assert body["days"] == 14
    assert body["has_garmin_sync"] is False
    assert body["latest_date"] == "2026-12-07"
    assert body["latest"]["sleep"] == 8.0
    assert body["latest"]["slept_by_23"] is True
    assert len(body["series"]) == 14
    assert body["series"][0]["date"] == "2026-11-24"
    assert body["series"][-1]["date"] == "2026-12-07"

    assert body["averages"]["sleep"] == 8.0
    assert body["averages"]["hrv"] == 65.0
    assert body["averages"]["steps"] == 10000
    assert body["deltas"]["sleep"] == 1.0
    assert body["deltas"]["hrv"] == 10.0
    assert body["deltas"]["rhr"] == -4.0
    assert body["deltas"]["body_battery"] == 15.0
    assert body["deltas"]["stress"] == -8.0
    assert body["deltas"]["steps"] == 2000

    assert len(body["recent_activities"]) == 2
    assert body["recent_activities"][0]["date"] == "2026-12-07"

    st = body["screen_time"]
    assert st["today_minutes"] == 180
    assert st["avg_minutes"] == 150
    assert len(st["daily"]) == 2
    assert st["top_apps"][0] == {"app": "YouTube", "minutes": 170}
    assert st["top_apps"][1] == {"app": "Chess.com", "minutes": 90}

    # Sync gracefully reports ran=False when garmin_sync.py is absent
    r_sync = client.post("/api/body/sync", json={"days": 2})
    assert r_sync.status_code == 200
    assert r_sync.json()["ran"] is False
    assert r_sync.json()["summary"]["latest_date"] == "2026-12-07"


def test_google_tasks_bridge_available_and_missing(
    life_env: tuple[TestClient, Path, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, _, _, _ = life_env

    # 1. Gracefully unavailable when gtasks binary is missing
    monkeypatch.setattr(calendar_tasks, "_find_gtasks_bin", lambda: None)
    r_unavail = client.get("/api/tasks")
    assert r_unavail.status_code == 200
    assert r_unavail.json() == {"available": False, "lists": [], "tasks": []}

    # 2. Mocked gtasks CLI returning real object-by-list JSON format
    monkeypatch.setattr(calendar_tasks, "_find_gtasks_bin", lambda: "/usr/local/bin/gtasks")
    captured_cmds: list[list[str]] = []

    def _fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        captured_cmds.append(cmd)
        if cmd[1] == "lists":
            out = json.dumps([
                {"id": "L1", "title": "Dissertation"},
                {"id": "L2", "title": "Personal"},
            ])
            return subprocess.CompletedProcess(cmd, 0, stdout=out, stderr="")
        if cmd[1] == "tasks":
            out = json.dumps({
                "Dissertation": [
                    {
                        "id": "T1",
                        "title": "Finalize Chapter 2 equations",
                        "notes": "Check notation",
                        "due": "2026-12-10T00:00:00.000Z",
                        "status": "needsAction",
                    }
                ],
                "Personal": [],
            })
            return subprocess.CompletedProcess(cmd, 0, stdout=out, stderr="")
        if cmd[1] == "add":
            return subprocess.CompletedProcess(cmd, 0, stdout="Added task T2", stderr="")
        if cmd[1] == "done":
            return subprocess.CompletedProcess(cmd, 0, stdout="Completed T1", stderr="")
        return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="unknown")

    monkeypatch.setattr(calendar_tasks.subprocess, "run", _fake_run)

    r_list = client.get("/api/tasks")
    assert r_list.status_code == 200
    t_data = r_list.json()
    assert t_data["available"] is True
    assert len(t_data["lists"]) == 2
    assert len(t_data["tasks"]) == 1
    assert t_data["tasks"][0]["id"] == "T1"
    assert t_data["tasks"][0]["list_id"] == "L1"
    assert t_data["tasks"][0]["list_title"] == "Dissertation"

    r_add = client.post(
        "/api/tasks",
        json={"list": "Dissertation", "title": "Proofread abstract", "due": "2026-12-12"},
    )
    assert r_add.status_code == 200
    assert r_add.json()["ok"] is True
    assert any(
        c[:4] == ["/usr/local/bin/gtasks", "add", "Proofread abstract", "--list"]
        for c in captured_cmds
    )

    r_done = client.post("/api/tasks/T1/done", json={"list": "Dissertation"})
    assert r_done.status_code == 200
    assert r_done.json()["ok"] is True
    assert ["/usr/local/bin/gtasks", "done", "T1", "--list", "Dissertation"] in captured_cmds


def test_calendar_ics_recurring_vevent_and_mcp_snapshot_and_briefing_tools(
    life_env: tuple[TestClient, Path, Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, vault, cfg_dir, _ = life_env

    # Build a synthetic .ics with a recurring daily VEVENT + an all-day VEVENT starting today
    today = date.today()
    dt_start_utc = datetime(today.year, today.month, today.day, 9, 0, tzinfo=timezone.utc)
    dt_end_utc = datetime(today.year, today.month, today.day, 10, 0, tzinfo=timezone.utc)
    ics_payload = (
        "BEGIN:VCALENDAR\r\n"
        "VERSION:2.0\r\n"
        "PRODID:-//Home Test//EN\r\n"
        "X-WR-CALNAME:Research Calendar\r\n"
        "BEGIN:VEVENT\r\n"
        "UID:standup-recur@home.test\r\n"
        f"DTSTART:{dt_start_utc.strftime('%Y%m%dT%H%M%SZ')}\r\n"
        f"DTEND:{dt_end_utc.strftime('%Y%m%dT%H%M%SZ')}\r\n"
        "RRULE:FREQ=DAILY;COUNT=4\r\n"
        "SUMMARY:Deep Work Block\r\n"
        "LOCATION:Desk\r\n"
        "END:VEVENT\r\n"
        "BEGIN:VEVENT\r\n"
        "UID:conf-allday@home.test\r\n"
        f"DTSTART;VALUE=DATE:{(today + timedelta(days=1)).strftime('%Y%m%d')}\r\n"
        f"DTEND;VALUE=DATE:{(today + timedelta(days=2)).strftime('%Y%m%d')}\r\n"
        "SUMMARY:Workshop Day\r\n"
        "END:VEVENT\r\n"
        "END:VCALENDAR\r\n"
    ).encode("utf-8")

    # Mock httpx.Client inside calendar_tasks for fetching the synthetic .ics feed
    def _mock_transport(request: httpx.Request) -> httpx.Response:
        if str(request.url) == "https://calendar.example.test/private/basic.ics":
            return httpx.Response(200, content=ics_payload, headers={"content-type": "text/calendar"})
        return httpx.Response(404, text="not found")

    real_httpx_client = httpx.Client

    def _patched_cal_client(*args: Any, **kwargs: Any) -> httpx.Client:
        kwargs["transport"] = httpx.MockTransport(_mock_transport)
        return real_httpx_client(*args, **kwargs)

    monkeypatch.setattr(calendar_tasks.httpx, "Client", _patched_cal_client)

    # Reject non-http(s) URLs cleanly
    r_bad = client.put("/api/calendar/ics", json={"url": "file:///etc/passwd"})
    assert r_bad.status_code == 200
    assert r_bad.json()["ok"] is False

    # Save valid .ics URL -> stored in local_secrets.json (0o600), parsed & expanded!
    r_set = client.put(
        "/api/calendar/ics",
        json={"url": "https://calendar.example.test/private/basic.ics"},
    )
    assert r_set.status_code == 200
    set_data = r_set.json()
    assert set_data["ok"] is True
    assert set_data["has_ics_url"] is True
    assert set_data["ics_host"] == "calendar.example.test"
    assert set_data["event_count"] == 5  # 4 recurring + 1 all-day

    sec_path = cfg_dir / "local_secrets.json"
    assert sec_path.is_file()
    assert stat.S_IMODE(os.stat(sec_path).st_mode) == 0o600

    r_ev = client.get("/api/calendar/events", params={"days": 7})
    assert r_ev.status_code == 200
    ev_data = r_ev.json()
    assert ev_data["source"] == "ics"
    assert ev_data["has_ics_url"] is True
    assert ev_data["ics_host"] == "calendar.example.test"
    assert len(ev_data["events"]) == 5
    recur_events = [e for e in ev_data["events"] if e["title"] == "Deep Work Block"]
    allday_events = [e for e in ev_data["events"] if e["all_day"] is True]
    assert len(recur_events) == 4
    assert len(allday_events) == 1
    assert allday_events[0]["title"] == "Workshop Day"

    # Clear .ics feed -> reverts to source="none"
    r_clr = client.put("/api/calendar/ics", json={"url": ""})
    assert r_clr.status_code == 200
    assert r_clr.json()["has_ics_url"] is False
    assert client.get("/api/calendar/events").json()["source"] == "none"

    # Wire mcp_server's httpx.Client directly to the FastAPI ASGI app to test home_sync_calendar & home_get_today_briefing!
    monkeypatch.setattr(calendar_tasks, "_find_gtasks_bin", lambda: None)
    asgi_transport = httpx.ASGITransport(app=server.app)

    class _SyncAsgiClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            self._client = TestClient(server.app)

        def __enter__(self) -> TestClient:
            return self._client

        def __exit__(self, *args: Any) -> None:
            self._client.close()

    monkeypatch.setattr(mcp_server.httpx, "Client", _SyncAsgiClient)
    monkeypatch.setattr(mcp_server, "BASE_URL", "http://testserver")
    assert asgi_transport is not None

    # Call MCP tool: home_sync_calendar (supports both normalized & raw Google Calendar schema)
    sync_rpc = mcp_server.handle_rpc(
        {
            "jsonrpc": "2.0",
            "id": 101,
            "method": "tools/call",
            "params": {
                "name": "home_sync_calendar",
                "arguments": {
                    "events": [
                        {
                            "summary": "JRC Team Meeting",
                            "start": {"dateTime": f"{today.isoformat()}T10:00:00+01:00"},
                            "end": {"dateTime": f"{today.isoformat()}T11:00:00+01:00"},
                            "location": "Teams",
                        },
                        {
                            "title": "Thesis Writing Block",
                            "start": f"{today.isoformat()}T14:00:00+01:00",
                            "end": f"{today.isoformat()}T16:00:00+01:00",
                            "all_day": False,
                        },
                    ]
                },
            },
        }
    )
    assert sync_rpc is not None
    assert not sync_rpc["result"].get("isError")
    sync_out = json.loads(sync_rpc["result"]["content"][0]["text"])
    assert sync_out == {"ok": True, "count": 2}

    # Verify /api/calendar/events now returns source="mcp" with both normalized events
    r_snap = client.get("/api/calendar/events", params={"days": 3})
    assert r_snap.status_code == 200
    snap_data = r_snap.json()
    assert snap_data["source"] == "mcp"
    assert [e["title"] for e in snap_data["events"]] == ["JRC Team Meeting", "Thesis Writing Block"]

    # Call MCP tool: home_get_today_briefing
    brief_rpc = mcp_server.handle_rpc(
        {
            "jsonrpc": "2.0",
            "id": 102,
            "method": "tools/call",
            "params": {
                "name": "home_get_today_briefing",
                "arguments": {"days": 3},
            },
        }
    )
    assert brief_rpc is not None
    assert not brief_rpc["result"].get("isError")
    brief_text = brief_rpc["result"]["content"][0]["text"]
    assert "gaming" not in brief_text.lower()
    brief = json.loads(brief_text)
    assert brief["date"] == today.isoformat()
    assert brief["calendar"]["source"] == "mcp"
    assert len(brief["calendar"]["events"]) == 2
    assert "tasks" in brief
    assert "body" in brief
    assert "current_week" in brief
    assert len(brief["reading_queue"]) >= 1
    assert vault.exists()
