"""Journal, daily photos, weekly video reviews, and body telemetry for Home."""

from __future__ import annotations

import io
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import textwrap
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import quote

from PIL import Image, ImageOps

from .vault import _assert_safe_path, parse_frontmatter

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic"}
VIDEO_EXTS = {".mp4", ".mov", ".webm", ".m4v"}
ALLOWED_MEDIA_EXTS = IMAGE_EXTS | VIDEO_EXTS

DAILY_FILE_RE = re.compile(r"^(\d{2})-(\d{2})-(\d{4})\.md$")
MONTH_RE = re.compile(r"^\d{4}-\d{2}$")
WEEK_ID_RE = re.compile(r"^(?:(\d{4})-)?W(\d{1,2})$", re.IGNORECASE)
EMBED_RE = re.compile(r"!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]")
TRANSCRIPT_RE = re.compile(
    r"(?ms)^>\s*\[!quote\]-?\s*Transcript[^\n]*\n((?:^>.*(?:\n|$))*)"
)
BEDTIME_RE = re.compile(r"^(\d{1,2}):(\d{2})$")

# Explicit allowlist of physiological metrics exposed via API (never exposes scores or gaming).
_BODY_METRIC_KEYS = ("sleep", "hrv", "rhr", "body_battery", "stress", "steps")


def _media_url(rel_path: str) -> str:
    return f"/api/studio/journal/media/{quote(rel_path, safe='/')}"


def _parse_iso_date(iso_date: str) -> date:
    try:
        return date.fromisoformat(iso_date.strip())
    except ValueError as exc:
        raise ValueError(f"Invalid ISO date (expected YYYY-MM-DD): {iso_date}") from exc


def _daily_rel_path(d: date) -> str:
    return f"Journal/{d.strftime('%Y-%m')}/{d.strftime('%d-%m-%Y')}.md"


def _normalize_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _normalize_int(val: Any) -> int | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        return int(round(float(val)))
    except (TypeError, ValueError):
        return None


def _normalize_bedtime(val: Any) -> str | None:
    if val is None or isinstance(val, bool):
        return None
    # PyYAML (YAML 1.1) parses unquoted HH:MM like 02:32 as sexagesimal minutes (152).
    if isinstance(val, int) and 0 <= val < 1440:
        return f"{val // 60:02d}:{val % 60:02d}"
    text = str(val).strip().strip('"').strip("'")
    m = BEDTIME_RE.match(text)
    if not m:
        return None
    hh, mm = int(m.group(1)), int(m.group(2))
    if not (0 <= hh <= 23 and 0 <= mm <= 59):
        return None
    return f"{hh:02d}:{mm:02d}"


def _infer_slept_by_23(raw_flag: Any, bedtime: str | None) -> bool | None:
    if isinstance(raw_flag, bool):
        return raw_flag
    if isinstance(raw_flag, str):
        low = raw_flag.strip().lower()
        if low == "true":
            return True
        if low == "false":
            return False
    if bedtime:
        m = BEDTIME_RE.match(bedtime)
        if m:
            hh = int(m.group(1))
            if 18 <= hh < 23:
                return True
            if hh == 23 or hh <= 6:
                return False
    return None


def _normalize_activities(val: Any) -> list[str]:
    if not val:
        return []
    if isinstance(val, list):
        return [str(x).strip() for x in val if str(x).strip()]
    if isinstance(val, str) and val.strip():
        return [val.strip()]
    return []


def _extract_metrics_from_dict(raw: dict[str, Any]) -> dict[str, Any]:
    """Extract only safe physiological metrics — never gaming, sleep_score, or day scores."""
    bedtime = _normalize_bedtime(raw.get("bedtime"))
    slept_by_23 = _infer_slept_by_23(
        raw.get("sleptBy23") if "sleptBy23" in raw else raw.get("slept_by_23"),
        bedtime,
    )
    return {
        "sleep": _normalize_float(raw.get("sleep")),
        "bedtime": bedtime,
        "slept_by_23": slept_by_23,
        "hrv": _normalize_float(raw.get("hrv")),
        "body_battery": _normalize_int(raw.get("body_battery")),
        "rhr": _normalize_int(raw.get("rhr")),
        "stress": _normalize_int(raw.get("stress")),
        "steps": _normalize_int(raw.get("steps")),
        "activities": _normalize_activities(raw.get("activities")),
    }


def _merge_metrics(base: dict[str, Any], overlay: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for key in ("sleep", "bedtime", "slept_by_23", "hrv", "body_battery", "rhr", "stress", "steps"):
        if overlay.get(key) is not None:
            out[key] = overlay[key]
    if overlay.get("activities"):
        out["activities"] = list(overlay["activities"])
    if out.get("slept_by_23") is None and out.get("bedtime"):
        out["slept_by_23"] = _infer_slept_by_23(None, out["bedtime"])
    return out


def _empty_metrics(include_slept_by_23: bool = False) -> dict[str, Any]:
    data: dict[str, Any] = {
        "sleep": None,
        "bedtime": None,
        "hrv": None,
        "body_battery": None,
        "rhr": None,
        "stress": None,
        "steps": None,
        "activities": [],
    }
    if include_slept_by_23:
        data["slept_by_23"] = None
    return data


def _load_garmin_history(vault: Path) -> dict[str, dict[str, Any]]:
    history_path = vault / ".automation" / "garmin_history.json"
    if not history_path.is_file():
        return {}
    try:
        _assert_safe_path(vault, history_path)
        raw = json.loads(history_path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return {}
        out: dict[str, dict[str, Any]] = {}
        for k, v in raw.items():
            if isinstance(k, str) and isinstance(v, dict):
                try:
                    date.fromisoformat(k)
                except ValueError:
                    continue
                out[k] = _extract_metrics_from_dict(v)
        return out
    except Exception:
        return {}


def _load_screen_history(vault: Path) -> dict[str, dict[str, Any]]:
    screen_path = vault / ".automation" / "screen_history.json"
    if not screen_path.is_file():
        return {}
    try:
        _assert_safe_path(vault, screen_path)
        raw = json.loads(screen_path.read_text(encoding="utf-8"))
        return raw if isinstance(raw, dict) else {}
    except Exception:
        return {}


# ---------------------------------------------------------------------------
# Surgical Markdown Section & Frontmatter Helpers (byte-preserving)
# ---------------------------------------------------------------------------


def _split_frontmatter_raw(text: str) -> tuple[str | None, str]:
    """Split text into exact raw frontmatter block (including trailing newline) and body."""
    if not text.startswith("---\n"):
        return None, text
    m = re.search(r"\n---(?:\n|$)", text[4:])
    if not m:
        return None, text
    fm_end = 4 + m.end()
    return text[:fm_end], text[fm_end:]


def _set_frontmatter_bool_raw(fm_block: str, key: str, value: bool) -> str:
    """Update or insert a boolean YAML key in raw frontmatter without touching other lines."""
    val_str = "true" if value else "false"
    key_re = re.compile(rf"(?m)^{re.escape(key)}:[ \t]*.*$")
    if key_re.search(fm_block):
        return key_re.sub(f"{key}: {val_str}", fm_block, count=1)
    # Insert right before closing '---'
    idx = fm_block.rfind("\n---")
    if idx == -1:
        return fm_block
    return fm_block[:idx] + f"\n{key}: {val_str}" + fm_block[idx:]


def _find_h1_section_span(body: str, heading: str) -> tuple[int, int, int] | None:
    """Return (heading_start, content_start, section_end) for a top-level `# Heading`."""
    pattern = re.compile(rf"(?m)^#[ \t]+{re.escape(heading)}[ \t]*$")
    m = pattern.search(body)
    if not m:
        return None
    heading_start = m.start()
    content_start = m.end()
    if content_start < len(body) and body[content_start] == "\n":
        content_start += 1
    next_h1 = re.search(r"(?m)^#[ \t]+\S", body[content_start:])
    section_end = content_start + next_h1.start() if next_h1 else len(body)
    return heading_start, content_start, section_end


def _extract_h1_section(body: str, heading: str) -> str:
    span = _find_h1_section_span(body, heading)
    if not span:
        return ""
    _, content_start, section_end = span
    return body[content_start:section_end].strip()


def _replace_or_insert_h1_section(
    body: str,
    heading: str,
    new_content: str,
    insert_before: tuple[str, ...] = (),
) -> str:
    """Surgically replace content under `# heading` while leaving all other sections byte-identical."""
    cleaned = new_content.strip("\n")
    replacement_inner = f"\n{cleaned}\n\n" if cleaned else "\n"

    span = _find_h1_section_span(body, heading)
    if span:
        heading_start, _, section_end = span
        has_following = section_end < len(body)
        if not has_following:
            replacement_inner = f"\n{cleaned}\n" if cleaned else "\n"
        section_block = f"# {heading}\n{replacement_inner}"
        return body[:heading_start] + section_block + body[section_end:]

    section_block = f"# {heading}\n\n{cleaned}\n\n" if cleaned else f"# {heading}\n\n"
    for anchor in insert_before:
        anchor_span = _find_h1_section_span(body, anchor)
        if anchor_span:
            pos = anchor_span[0]
            prefix = body[:pos]
            if prefix and not prefix.endswith("\n\n"):
                prefix = prefix.rstrip("\n") + "\n\n"
            return prefix + section_block + body[pos:]

    prefix = body.rstrip("\n")
    if prefix:
        return f"{prefix}\n\n{section_block.rstrip()}\n"
    return f"{section_block.rstrip()}\n"


def _parse_reflection(section_text: str) -> tuple[str, str, str]:
    highlight = ""
    grateful = ""
    tomorrow = ""
    for raw_line in section_text.splitlines():
        line = raw_line.strip()
        m_h = re.match(r"^-\s*Highlight:\s*(.*)$", line, re.IGNORECASE)
        if m_h:
            highlight = m_h.group(1).strip()
            continue
        m_g = re.match(r"^-\s*Grateful for:\s*(.*)$", line, re.IGNORECASE)
        if m_g:
            grateful = m_g.group(1).strip()
            continue
        m_t = re.match(r"^-\s*Tomorrow:\s*(.*)$", line, re.IGNORECASE)
        if m_t:
            tomorrow = m_t.group(1).strip()
    return highlight, grateful, tomorrow


def _format_reflection_content(highlight: str, grateful: str, tomorrow: str) -> str:
    lines = [
        f"- Highlight: {highlight.strip()}" if highlight.strip() else "- Highlight:",
        f"- Grateful for: {grateful.strip()}" if grateful.strip() else "- Grateful for:",
        f"- Tomorrow: {tomorrow.strip()}" if tomorrow.strip() else "- Tomorrow:",
    ]
    return "\n".join(lines)


def _collect_day_photos(vault: Path, iso_date: str, body: str) -> list[dict[str, str]]:
    month = iso_date[:7]
    photos_dir = vault / "Journal" / month / "photos"
    seen: set[str] = set()
    items: list[dict[str, str]] = []

    def _add_candidate(candidate: Path) -> None:
        if candidate.suffix.lower() not in IMAGE_EXTS:
            return
        if not candidate.is_file():
            return
        try:
            resolved = _assert_safe_path(vault, candidate)
            rel = resolved.relative_to(vault.resolve()).as_posix()
        except (PermissionError, ValueError):
            return
        if not rel.startswith("Journal/"):
            return
        if rel in seen:
            return
        seen.add(rel)
        items.append(
            {
                "name": resolved.name,
                "rel_path": rel,
                "url": _media_url(rel),
            }
        )

    # 1. Embeds inside `# Photo` (and any image embeds in the daily note)
    photo_section = _extract_h1_section(body, "Photo")
    for m in EMBED_RE.finditer(photo_section):
        target_str = m.group(1).strip()
        if not target_str:
            continue
        cand = vault / target_str
        if not cand.is_file():
            cand = photos_dir / Path(target_str).name
        _add_candidate(cand)

    # 2. Any matching Journal/YYYY-MM/photos/{iso_date}* files
    if photos_dir.is_dir():
        for p in sorted(photos_dir.iterdir()):
            if p.is_file() and p.name.startswith(iso_date) and p.suffix.lower() in IMAGE_EXTS:
                _add_candidate(p)

    items.sort(key=lambda x: x["name"])
    return items


# ---------------------------------------------------------------------------
# Public API: Media Resolution
# ---------------------------------------------------------------------------


def resolve_journal_media_path(vault_path: str | Path, rel_path: str) -> tuple[Path, str]:
    """Resolve and validate a media asset strictly inside Journal/."""
    vault = Path(vault_path).resolve()
    cleaned = rel_path.strip().lstrip("/")
    if not cleaned or ".." in Path(cleaned).parts:
        raise PermissionError("Invalid media path")
    candidate = vault / cleaned
    resolved = _assert_safe_path(vault, candidate)
    rel_posix = resolved.relative_to(vault).as_posix()
    if not rel_posix.startswith("Journal/"):
        raise PermissionError("Media path must stay within Journal/")
    if resolved.suffix.lower() not in ALLOWED_MEDIA_EXTS:
        raise PermissionError(f"Unsupported media file type: {resolved.suffix}")
    if not resolved.is_file():
        raise FileNotFoundError(f"Media file not found: {rel_posix}")
    mime, _ = mimetypes.guess_type(str(resolved))
    if not mime:
        ext = resolved.suffix.lower()
        mime = {
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".png": "image/png",
            ".webp": "image/webp",
            ".gif": "image/gif",
            ".heic": "image/heic",
            ".mp4": "video/mp4",
            ".m4v": "video/mp4",
            ".mov": "video/quicktime",
            ".webm": "video/webm",
        }.get(ext, "application/octet-stream")
    return resolved, mime


# ---------------------------------------------------------------------------
# Public API: Daily Journal & Photos
# ---------------------------------------------------------------------------


def list_journal_days(vault_path: str | Path, month: str | None = None) -> dict[str, Any]:
    vault = Path(vault_path)
    month_str = (month or date.today().strftime("%Y-%m")).strip()
    if not MONTH_RE.match(month_str):
        raise ValueError(f"Invalid month format (expected YYYY-MM): {month_str}")

    garmin = _load_garmin_history(vault)
    month_dir = vault / "Journal" / month_str
    photos_dir = month_dir / "photos"

    dates_set: set[str] = set()
    for iso_k in garmin:
        if iso_k.startswith(f"{month_str}-"):
            dates_set.add(iso_k)

    note_files: dict[str, Path] = {}
    if month_dir.is_dir():
        for p in month_dir.iterdir():
            if not p.is_file():
                continue
            m = DAILY_FILE_RE.match(p.name)
            if m:
                dd, mm, yyyy = m.groups()
                iso = f"{yyyy}-{mm}-{dd}"
                if iso.startswith(f"{month_str}-"):
                    note_files[iso] = p
                    dates_set.add(iso)

    if photos_dir.is_dir():
        for p in photos_dir.iterdir():
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS and len(p.name) >= 10:
                prefix = p.name[:10]
                if prefix.startswith(f"{month_str}-"):
                    try:
                        date.fromisoformat(prefix)
                        dates_set.add(prefix)
                    except ValueError:
                        pass

    days_out: list[dict[str, Any]] = []
    for iso in sorted(dates_set):
        metrics = dict(garmin.get(iso, _empty_metrics(include_slept_by_23=True)))
        has_note = False
        has_reflection = False
        body = ""
        note_path = note_files.get(iso)
        if note_path and note_path.is_file():
            try:
                _assert_safe_path(vault, note_path)
                raw_text = note_path.read_text(encoding="utf-8", errors="replace")
                meta, body = parse_frontmatter(raw_text)
                if meta:
                    metrics = _merge_metrics(metrics, _extract_metrics_from_dict(meta))
                notes_body = _extract_h1_section(body, "Notes")
                refl_body = _extract_h1_section(body, "Reflection")
                h, g, t = _parse_reflection(refl_body)
                has_note = bool(notes_body.strip())
                has_reflection = bool(
                    h or g or t or (meta.get("reflected") is True)
                )
            except Exception:
                pass
        photos = _collect_day_photos(vault, iso, body)
        days_out.append(
            {
                "date": iso,
                "has_note": has_note,
                "has_reflection": has_reflection,
                "photo_count": len(photos),
                "sleep": metrics.get("sleep"),
                "hrv": metrics.get("hrv"),
                "body_battery": metrics.get("body_battery"),
            }
        )

    return {"month": month_str, "days": days_out}


def read_journal_day(vault_path: str | Path, iso_date: str) -> dict[str, Any]:
    vault = Path(vault_path)
    d = _parse_iso_date(iso_date)
    iso = d.isoformat()
    rel_path = _daily_rel_path(d)
    target = vault / rel_path
    _assert_safe_path(vault, target)

    garmin = _load_garmin_history(vault)
    merged_metrics = dict(garmin.get(iso, _empty_metrics(include_slept_by_23=True)))

    exists = target.is_file()
    highlight = ""
    grateful = ""
    tomorrow = ""
    notes = ""
    body = ""

    if exists:
        raw_text = target.read_text(encoding="utf-8", errors="replace")
        meta, body = parse_frontmatter(raw_text)
        if meta:
            merged_metrics = _merge_metrics(merged_metrics, _extract_metrics_from_dict(meta))
        notes = _extract_h1_section(body, "Notes")
        refl_body = _extract_h1_section(body, "Reflection")
        highlight, grateful, tomorrow = _parse_reflection(refl_body)

    photos = _collect_day_photos(vault, iso, body)

    # Strictly return allowed metric keys only (zero gaming or scores).
    public_metrics = {
        "sleep": merged_metrics.get("sleep"),
        "bedtime": merged_metrics.get("bedtime"),
        "hrv": merged_metrics.get("hrv"),
        "body_battery": merged_metrics.get("body_battery"),
        "rhr": merged_metrics.get("rhr"),
        "stress": merged_metrics.get("stress"),
        "steps": merged_metrics.get("steps"),
        "activities": list(merged_metrics.get("activities") or []),
    }

    return {
        "date": iso,
        "rel_path": rel_path,
        "exists": exists,
        "highlight": highlight,
        "grateful": grateful,
        "tomorrow": tomorrow,
        "notes": notes,
        "photos": photos,
        "metrics": public_metrics,
    }


def write_journal_day(
    vault_path: str | Path,
    iso_date: str,
    highlight: str = "",
    grateful: str = "",
    tomorrow: str = "",
    notes: str = "",
) -> dict[str, Any]:
    vault = Path(vault_path)
    d = _parse_iso_date(iso_date)
    iso = d.isoformat()
    rel_path = _daily_rel_path(d)
    target = vault / rel_path
    _assert_safe_path(vault, target)

    any_reflection = any(x.strip() for x in (highlight, grateful, tomorrow))
    refl_block = _format_reflection_content(highlight, grateful, tomorrow)
    notes_clean = notes.strip("\n")

    if not target.is_file():
        target.parent.mkdir(parents=True, exist_ok=True)
        reflected_str = "true" if any_reflection else "false"
        notes_part = f"\n{notes_clean}\n" if notes_clean else "\n"
        content = (
            f"---\n"
            f"type: daily\n"
            f'date: "{iso}"\n'
            f"reflected: {reflected_str}\n"
            f"---\n\n"
            f"# Notes\n"
            f"{notes_part}\n"
            f"# Reflection\n\n"
            f"{refl_block}\n\n"
            f"# Photo\n"
        )
        target.write_text(content, encoding="utf-8")
        return read_journal_day(vault, iso)

    raw_text = target.read_text(encoding="utf-8", errors="replace")
    fm_block, body = _split_frontmatter_raw(raw_text)

    if fm_block is None:
        reflected_str = "true" if any_reflection else "false"
        fm_block = (
            f"---\n"
            f"type: daily\n"
            f'date: "{iso}"\n'
            f"reflected: {reflected_str}\n"
            f"---\n\n"
        )
    elif any_reflection:
        fm_block = _set_frontmatter_bool_raw(fm_block, "reflected", True)

    body = _replace_or_insert_h1_section(
        body,
        "Notes",
        notes_clean,
        insert_before=("Reflection", "Review", "Photo"),
    )
    body = _replace_or_insert_h1_section(
        body,
        "Reflection",
        refl_block,
        insert_before=("Review", "Photo"),
    )

    target.write_text(fm_block + body, encoding="utf-8")
    return read_journal_day(vault, iso)


def save_journal_photo(
    vault_path: str | Path,
    iso_date: str,
    filename: str,
    raw_bytes: bytes,
) -> dict[str, Any]:
    vault = Path(vault_path)
    d = _parse_iso_date(iso_date)
    iso = d.isoformat()
    month = d.strftime("%Y-%m")

    if not raw_bytes:
        raise ValueError("Empty image upload")

    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                bg = Image.new("RGB", img.size, (255, 255, 255))
                rgba = img.convert("RGBA")
                bg.paste(rgba, mask=rgba.split()[3])
                rgb = bg
            else:
                rgb = img.convert("RGB")
            rgb.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
            out_buf = io.BytesIO()
            rgb.save(out_buf, format="JPEG", quality=85, optimize=True)
            jpeg_bytes = out_buf.getvalue()
    except Exception as exc:
        raise ValueError(f"Unsupported or unreadable image file ({filename}): {exc}") from exc

    photos_dir = vault / "Journal" / month / "photos"
    photos_dir.mkdir(parents=True, exist_ok=True)

    stamp = datetime.now().strftime("%H%M%S")
    fname = f"{iso}_{stamp}.jpg"
    photo_path = photos_dir / fname
    counter = 1
    while photo_path.exists():
        fname = f"{iso}_{stamp}_{counter}.jpg"
        photo_path = photos_dir / fname
        counter += 1

    _assert_safe_path(vault, photo_path)
    photo_path.write_bytes(jpeg_bytes)
    photo_rel = photo_path.resolve().relative_to(vault.resolve()).as_posix()
    embed_line = f"![[{photo_rel}]]"

    # Append embed under `# Photo` in the day's note safely.
    note_path = vault / _daily_rel_path(d)
    _assert_safe_path(vault, note_path)
    if not note_path.is_file():
        note_path.parent.mkdir(parents=True, exist_ok=True)
        note_path.write_text(
            f"---\n"
            f"type: daily\n"
            f'date: "{iso}"\n'
            f"reflected: false\n"
            f"---\n\n"
            f"# Notes\n\n"
            f"# Reflection\n\n"
            f"- Highlight:\n"
            f"- Grateful for:\n"
            f"- Tomorrow:\n\n"
            f"# Photo\n\n"
            f"{embed_line}\n",
            encoding="utf-8",
        )
    else:
        raw_text = note_path.read_text(encoding="utf-8", errors="replace")
        if embed_line not in raw_text:
            fm_block, body = _split_frontmatter_raw(raw_text)
            existing_photo = _extract_h1_section(body, "Photo")
            new_photo = f"{existing_photo}\n{embed_line}" if existing_photo else embed_line
            updated_body = _replace_or_insert_h1_section(body, "Photo", new_photo)
            note_path.write_text((fm_block or "") + updated_body, encoding="utf-8")

    return {
        "ok": True,
        "photo": {
            "name": fname,
            "rel_path": photo_rel,
            "url": _media_url(photo_rel),
        },
    }


def _augmented_env() -> dict[str, str]:
    env = os.environ.copy()
    extra = ["/opt/homebrew/bin", "/usr/local/bin"]
    cur = env.get("PATH", "")
    parts = [p for p in cur.split(":") if p]
    for p in extra:
        if p not in parts:
            parts.insert(0, p)
    env["PATH"] = ":".join(parts)
    return env


def _find_python_for_automation() -> str:
    life_os_py = Path.home() / ".local" / "share" / "life-os" / "venv" / "bin" / "python"
    if life_os_py.is_file():
        return str(life_os_py)
    return sys.executable


def _find_ffmpeg() -> str | None:
    found = shutil.which("ffmpeg")
    if found:
        return found
    for cand in ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"):
        if Path(cand).is_file():
            return cand
    return None


def _find_mlx_whisper() -> str | None:
    found = shutil.which("mlx_whisper")
    if found:
        return found
    cand = Path.home() / "Documents" / "paper_club" / ".venv" / "bin" / "mlx_whisper"
    if cand.is_file():
        return str(cand)
    return None


def run_photo_sync(vault_path: str | Path) -> dict[str, Any]:
    vault = Path(vault_path)
    script = vault / ".automation" / "photo_sync.py"
    if not script.is_file():
        return {
            "ok": True,
            "ran": False,
            "message": "Photo sync script not found in workspace (.automation/photo_sync.py).",
        }
    _assert_safe_path(vault, script)
    py_bin = _find_python_for_automation()
    try:
        proc = subprocess.run(
            [py_bin, str(script)],
            cwd=str(vault),
            capture_output=True,
            text=True,
            timeout=45,
            env=_augmented_env(),
        )
        msg = (proc.stdout or proc.stderr or "").strip()
        if not msg:
            msg = "Photo sync completed." if proc.returncode == 0 else f"Photo sync exited with code {proc.returncode}."
        return {
            "ok": proc.returncode == 0,
            "ran": True,
            "message": msg[-500:],
        }
    except subprocess.TimeoutExpired:
        return {"ok": False, "ran": True, "message": "Photo sync timed out after 45s."}
    except Exception as exc:
        return {"ok": False, "ran": False, "message": f"Photo sync failed: {exc}"}


# ---------------------------------------------------------------------------
# Public API: Weekly Journal & Video Reviews
# ---------------------------------------------------------------------------


def _parse_week_id(week_id: str) -> tuple[int, int, str]:
    """Parse 'W50' or '2026-W50' -> (iso_year, iso_week, 'W50')."""
    m = WEEK_ID_RE.match(week_id.strip())
    if not m:
        raise ValueError(f"Invalid week identifier (expected Wnn or YYYY-Wnn): {week_id}")
    today_iso = date.today().isocalendar()
    year = int(m.group(1)) if m.group(1) else today_iso.year
    week_num = int(m.group(2))
    if not (1 <= week_num <= 53):
        raise ValueError(f"Invalid ISO week number: {week_num}")
    return year, week_num, f"W{week_num:02d}"


def _iso_week_bounds(year: int, week_num: int) -> tuple[date, date]:
    monday = date.fromisocalendar(year, week_num, 1)
    sunday = date.fromisocalendar(year, week_num, 7)
    return monday, sunday


def _parse_list_lines(section_text: str) -> list[str]:
    out: list[str] = []
    for raw in section_text.splitlines():
        line = raw.strip()
        if not line:
            continue
        # Strip checkbox, bullet, or numbered prefix.
        cleaned = re.sub(r"^(?:[-*]\s*(?:\[[ xX]\]\s*)?|\d+\.\s*)", "", line).strip()
        if cleaned:
            out.append(cleaned)
    return out


def _extract_transcript(body: str) -> str:
    m = TRANSCRIPT_RE.search(body)
    if not m:
        return ""
    raw_lines = m.group(1).splitlines()
    stripped = [re.sub(r"^>\s?", "", ln).rstrip() for ln in raw_lines]
    return "\n".join(stripped).strip()


def _parse_weekly_file(vault: Path, path: Path) -> dict[str, Any] | None:
    try:
        resolved = _assert_safe_path(vault, path)
        raw_text = resolved.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return None
    meta, body = parse_frontmatter(raw_text)
    is_weekly = meta.get("type") == "weekly" or bool(
        re.search(r"(?:Wochenjournal|Weekly).*W\d{1,2}", path.stem, re.IGNORECASE)
    )
    if not is_weekly:
        return None

    rel_path = resolved.relative_to(vault.resolve()).as_posix()
    raw_week = str(meta.get("week") or "").strip()
    if not raw_week:
        mw = re.search(r"(W\d{1,2})\b", path.stem, re.IGNORECASE)
        raw_week = mw.group(1).upper() if mw else path.stem
    if re.match(r"^W\d$", raw_week, re.IGNORECASE):
        raw_week = f"W0{raw_week[1]}"

    def _fmt_d(v: Any) -> str:
        if isinstance(v, (date, datetime)):
            return v.isoformat()[:10]
        return str(v).strip() if v else ""

    start_str = _fmt_d(meta.get("start"))
    end_str = _fmt_d(meta.get("end"))
    if not end_str:
        md = re.match(r"^(\d{4}-\d{2}-\d{2})\b", path.stem)
        if md:
            end_str = md.group(1)
            if not start_str:
                try:
                    start_str = (date.fromisoformat(end_str) - timedelta(days=6)).isoformat()
                except ValueError:
                    pass

    goals = _parse_list_lines(_extract_h1_section(body, "Goal"))
    keep_in_mind = _parse_list_lines(_extract_h1_section(body, "Keep in mind"))
    look_back = _extract_h1_section(body, "Look back")
    video_section = _extract_h1_section(body, "Video")

    video_rel: str | None = None
    video_url: str | None = None
    for em in EMBED_RE.finditer(video_section):
        cand_str = em.group(1).strip()
        if Path(cand_str).suffix.lower() not in VIDEO_EXTS:
            continue
        cand_path = vault / cand_str
        if not cand_path.is_file():
            cand_path = resolved.parent / "videos" / Path(cand_str).name
        if cand_path.is_file():
            try:
                safe_v = _assert_safe_path(vault, cand_path)
                rel_v = safe_v.relative_to(vault.resolve()).as_posix()
                if rel_v.startswith("Journal/"):
                    video_rel = rel_v
                    video_url = _media_url(rel_v)
                    break
            except (PermissionError, ValueError):
                continue

    transcript = _extract_transcript(video_section or body)

    return {
        "week": raw_week,
        "start": start_str,
        "end": end_str,
        "rel_path": rel_path,
        "exists": True,
        "goals": goals,
        "keep_in_mind": keep_in_mind,
        "look_back": look_back,
        "video_rel_path": video_rel,
        "video_url": video_url,
        "transcript": transcript,
    }


def list_weekly_journals(vault_path: str | Path, limit: int = 12) -> list[dict[str, Any]]:
    vault = Path(vault_path)
    journal_root = vault / "Journal"
    if not journal_root.is_dir():
        return []
    entries: list[dict[str, Any]] = []
    for md_file in journal_root.glob("*/*.md"):
        if DAILY_FILE_RE.match(md_file.name):
            continue
        parsed = _parse_weekly_file(vault, md_file)
        if parsed:
            entries.append(parsed)
    entries.sort(key=lambda e: (e.get("end") or e.get("start") or "", e.get("week") or ""), reverse=True)
    return entries[: max(1, limit)]


def get_current_week_journal(vault_path: str | Path) -> dict[str, Any]:
    vault = Path(vault_path)
    today = date.today()
    iso_cal = today.isocalendar()
    week_code = f"W{iso_cal.week:02d}"
    monday, sunday = _iso_week_bounds(iso_cal.year, iso_cal.week)
    today_iso = today.isoformat()

    weeks = list_weekly_journals(vault, limit=52)
    for w in weeks:
        start_s = w.get("start") or ""
        end_s = w.get("end") or ""
        if start_s and end_s and start_s <= today_iso <= end_s:
            return w
    for w in weeks:
        if (w.get("week") or "").upper() == week_code and (
            (w.get("end") or "").startswith(str(iso_cal.year))
            or (w.get("start") or "").startswith(str(iso_cal.year))
        ):
            return w

    rel_path = f"Journal/{sunday.strftime('%Y-%m')}/{sunday.isoformat()} Wochenjournal {week_code}.md"
    return {
        "week": week_code,
        "start": monday.isoformat(),
        "end": sunday.isoformat(),
        "rel_path": rel_path,
        "exists": False,
        "goals": [],
        "keep_in_mind": [],
        "look_back": "",
        "video_rel_path": None,
        "video_url": None,
        "transcript": "",
    }


def _find_or_plan_weekly_file(
    vault: Path,
    week_id: str,
    start: str | None = None,
    end: str | None = None,
) -> tuple[Path, str, str, str]:
    """Locate existing weekly file for week_id, or return planned target path and metadata."""
    year, week_num, week_code = _parse_week_id(week_id)
    has_explicit_year = bool(re.match(r"^\d{4}-", week_id.strip()))

    weeks = list_weekly_journals(vault, limit=104)
    for w in weeks:
        if (w.get("week") or "").upper() == week_code:
            if has_explicit_year:
                if not (
                    (w.get("end") or "").startswith(str(year))
                    or (w.get("start") or "").startswith(str(year))
                ):
                    continue
            return (
                vault / w["rel_path"],
                w["week"],
                w["start"],
                w["end"],
            )

    monday, sunday = _iso_week_bounds(year, week_num)
    start_s = start.strip() if start and start.strip() else monday.isoformat()
    end_s = end.strip() if end and end.strip() else sunday.isoformat()
    # Validate dates cleanly.
    _parse_iso_date(start_s)
    end_d = _parse_iso_date(end_s)
    rel_path = f"Journal/{end_d.strftime('%Y-%m')}/{end_d.isoformat()} Wochenjournal {week_code}.md"
    return vault / rel_path, week_code, start_s, end_s


def _ensure_weekly_file(
    vault: Path,
    week_id: str,
    start: str | None = None,
    end: str | None = None,
) -> tuple[Path, str, str, str]:
    target, week_code, start_s, end_s = _find_or_plan_weekly_file(vault, week_id, start=start, end=end)
    _assert_safe_path(vault, target)
    if not target.is_file():
        target.parent.mkdir(parents=True, exist_ok=True)
        template = (
            f"---\n"
            f"type: weekly\n"
            f"week: {week_code}\n"
            f"start: {start_s}\n"
            f"end: {end_s}\n"
            f"planned: false\n"
            f"video: false\n"
            f"related: []\n"
            f"---\n\n"
            f"# Goal\n\n"
            f"1.\n2.\n3.\n\n"
            f"# Video\n\n"
            f"# Look back\n\n"
            f"# Keep in mind\n\n"
            f"# Notes\n"
        )
        target.write_text(template, encoding="utf-8")
    return target, week_code, start_s, end_s


def update_weekly_journal(
    vault_path: str | Path,
    week_id: str,
    goals: list[str],
    keep_in_mind: list[str],
    look_back: str,
    start: str | None = None,
    end: str | None = None,
) -> dict[str, Any]:
    vault = Path(vault_path)
    target, _, _, _ = _ensure_weekly_file(vault, week_id, start=start, end=end)
    raw_text = target.read_text(encoding="utf-8", errors="replace")
    fm_block, body = _split_frontmatter_raw(raw_text)

    clean_goals = [g.strip() for g in goals if g and g.strip()]
    goals_md = (
        "\n".join(f"{i}. {g}" for i, g in enumerate(clean_goals, start=1))
        if clean_goals
        else "1.\n2.\n3."
    )
    clean_keep = [k.strip() for k in keep_in_mind if k and k.strip()]
    keep_md = "\n".join(f"- {k}" for k in clean_keep) if clean_keep else ""
    look_back_md = look_back.strip("\n")

    body = _replace_or_insert_h1_section(body, "Goal", goals_md, insert_before=("Video", "Look back"))
    body = _replace_or_insert_h1_section(
        body,
        "Look back",
        look_back_md,
        insert_before=("Keep in mind", "Give back", "Notes"),
    )
    body = _replace_or_insert_h1_section(
        body,
        "Keep in mind",
        keep_md,
        insert_before=("Give back", "Habits", "Notes"),
    )

    target.write_text((fm_block or "") + body, encoding="utf-8")
    parsed = _parse_weekly_file(vault, target)
    assert parsed is not None
    return parsed


def _embed_video_in_weekly_file(vault: Path, weekly_file: Path, video_rel_path: str) -> None:
    raw_text = weekly_file.read_text(encoding="utf-8", errors="replace")
    fm_block, body = _split_frontmatter_raw(raw_text)
    if fm_block:
        fm_block = _set_frontmatter_bool_raw(fm_block, "video", True)

    embed_line = f"![[{video_rel_path}]]"
    video_section = _extract_h1_section(body, "Video")

    # Replace an existing video embed line if present, else insert before Transcript (or at end of # Video).
    video_embed_line_re = re.compile(
        r"(?mi)^!\[\[[^\]]+\.(?:mp4|mov|webm|m4v)\]\]\s*$"
    )
    if video_embed_line_re.search(video_section):
        new_video_sec = video_embed_line_re.sub(embed_line, video_section, count=1)
    else:
        tm = TRANSCRIPT_RE.search(video_section)
        if tm:
            before = video_section[: tm.start()].rstrip()
            after = video_section[tm.start() :]
            new_video_sec = f"{before}\n\n{embed_line}\n\n{after}" if before else f"{embed_line}\n\n{after}"
        elif video_section:
            new_video_sec = f"{video_section}\n\n{embed_line}"
        else:
            new_video_sec = embed_line

    body = _replace_or_insert_h1_section(body, "Video", new_video_sec, insert_before=("Look back", "Keep in mind"))
    weekly_file.write_text((fm_block or "") + body, encoding="utf-8")


def _convert_or_save_video(
    src_bytes: bytes | None,
    src_path: Path | None,
    dest_mp4: Path,
    original_ext: str,
) -> Path:
    """Convert non-mp4 video via ffmpeg when available, else write directly."""
    ext = original_ext.lower() if original_ext else ".mp4"
    if ext not in VIDEO_EXTS:
        ext = ".mp4"
    dest_mp4.parent.mkdir(parents=True, exist_ok=True)

    ffmpeg_bin = _find_ffmpeg()
    if ext != ".mp4" and ffmpeg_bin:
        with tempfile.TemporaryDirectory() as tmpdir:
            if src_path is not None:
                in_path = src_path
            else:
                in_path = Path(tmpdir) / f"upload{ext}"
                in_path.write_bytes(src_bytes or b"")
            proc = subprocess.run(
                [
                    ffmpeg_bin,
                    "-y",
                    "-i",
                    str(in_path),
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "23",
                    "-c:a",
                    "aac",
                    "-movflags",
                    "+faststart",
                    str(dest_mp4),
                ],
                capture_output=True,
                timeout=120,
                env=_augmented_env(),
            )
            if proc.returncode == 0 and dest_mp4.is_file() and dest_mp4.stat().st_size > 0:
                return dest_mp4

    # Direct copy/write (either already .mp4 or ffmpeg unavailable / failed).
    out_path = dest_mp4 if ext == ".mp4" else dest_mp4.with_suffix(ext)
    if src_path is not None:
        shutil.copy2(src_path, out_path)
    else:
        out_path.write_bytes(src_bytes or b"")
    return out_path


def save_weekly_video_upload(
    vault_path: str | Path,
    week_id: str,
    raw_bytes: bytes,
    filename: str = "weekly.mp4",
) -> dict[str, Any]:
    vault = Path(vault_path)
    if not raw_bytes:
        raise ValueError("Empty video upload")
    weekly_file, week_code, _, end_s = _ensure_weekly_file(vault, week_id)
    month_str = end_s[:7] if len(end_s) >= 7 else date.today().strftime("%Y-%m")
    today_iso = date.today().isoformat()
    dest_mp4 = vault / "Journal" / month_str / "videos" / f"{today_iso}-{week_code}.mp4"
    _assert_safe_path(vault, dest_mp4)

    orig_ext = Path(filename or "weekly.mp4").suffix.lower()
    saved_path = _convert_or_save_video(raw_bytes, None, dest_mp4, orig_ext)
    _assert_safe_path(vault, saved_path)

    video_rel = saved_path.resolve().relative_to(vault.resolve()).as_posix()
    _embed_video_in_weekly_file(vault, weekly_file, video_rel)
    entry = _parse_weekly_file(vault, weekly_file)
    return {
        "ok": True,
        "video_rel_path": video_rel,
        "video_url": _media_url(video_rel),
        "entry": entry,
        "message": f"Saved weekly video ({saved_path.name}).",
    }


def import_latest_weekly_video(vault_path: str | Path, week_id: str) -> dict[str, Any]:
    vault = Path(vault_path)
    home = Path.home()
    candidate_dirs: list[Path] = [
        home / "Movies",
        home / "Pictures" / "Photo Booth Library" / "Pictures",
    ]
    cloud_root = home / "Library" / "CloudStorage"
    if cloud_root.is_dir():
        for gd in cloud_root.glob("GoogleDrive-*"):
            wv = gd / "My Drive" / "Weekly Video"
            if wv.is_dir():
                candidate_dirs.append(wv)

    cutoff = time.time() - 12 * 3600
    newest: tuple[float, Path] | None = None
    for d in candidate_dirs:
        if not d.is_dir():
            continue
        for p in d.iterdir():
            if p.name.startswith(".") or not p.is_file():
                continue
            if p.suffix.lower() not in VIDEO_EXTS:
                continue
            try:
                mtime = p.stat().st_mtime
            except OSError:
                continue
            if mtime >= cutoff and (newest is None or mtime > newest[0]):
                newest = (mtime, p)

    if newest is None:
        return {
            "ok": False,
            "message": "No video modified in the last 12 hours found in Movies, Photo Booth, or Google Drive Weekly Video.",
            "video_rel_path": None,
            "video_url": None,
        }

    src_path = newest[1]
    weekly_file, week_code, _, end_s = _ensure_weekly_file(vault, week_id)
    month_str = end_s[:7] if len(end_s) >= 7 else date.today().strftime("%Y-%m")
    today_iso = date.today().isoformat()
    dest_mp4 = vault / "Journal" / month_str / "videos" / f"{today_iso}-{week_code}.mp4"
    _assert_safe_path(vault, dest_mp4)

    saved_path = _convert_or_save_video(None, src_path, dest_mp4, src_path.suffix)
    _assert_safe_path(vault, saved_path)

    video_rel = saved_path.resolve().relative_to(vault.resolve()).as_posix()
    _embed_video_in_weekly_file(vault, weekly_file, video_rel)
    entry = _parse_weekly_file(vault, weekly_file)
    return {
        "ok": True,
        "message": f"Imported {src_path.name} into {video_rel}.",
        "video_rel_path": video_rel,
        "video_url": _media_url(video_rel),
        "entry": entry,
    }


def transcribe_weekly_video(vault_path: str | Path, week_id: str) -> dict[str, Any]:
    vault = Path(vault_path)
    weekly_file, _, _, _ = _find_or_plan_weekly_file(vault, week_id)
    if not weekly_file.is_file():
        return {"ok": False, "message": f"Weekly journal not found for {week_id}."}
    entry = _parse_weekly_file(vault, weekly_file)
    if not entry or not entry.get("video_rel_path"):
        return {"ok": False, "message": "No video is attached to this week yet."}

    video_path = _assert_safe_path(vault, vault / entry["video_rel_path"])
    if not video_path.is_file():
        return {"ok": False, "message": "Attached video file could not be found on disk."}

    whisper_bin = _find_mlx_whisper()
    if not whisper_bin:
        return {
            "ok": False,
            "message": "mlx_whisper is not installed on PATH or in the local venv.",
        }

    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            proc = subprocess.run(
                [
                    whisper_bin,
                    "--model",
                    "mlx-community/whisper-small-mlx",
                    "--output-format",
                    "txt",
                    "--output-dir",
                    tmpdir,
                    "--verbose",
                    "False",
                    str(video_path),
                ],
                capture_output=True,
                text=True,
                timeout=300,
                env=_augmented_env(),
            )
            if proc.returncode != 0:
                err = (proc.stderr or proc.stdout or f"exit code {proc.returncode}").strip()
                return {"ok": False, "message": f"Transcription failed: {err[-400:]}"}
            txt_files = sorted(Path(tmpdir).glob("*.txt"))
            if not txt_files:
                return {"ok": False, "message": "Transcription completed but produced no text output."}
            transcript_text = txt_files[0].read_text(encoding="utf-8", errors="replace").strip()
    except subprocess.TimeoutExpired:
        return {"ok": False, "message": "Transcription timed out after 5 minutes."}
    except Exception as exc:
        return {"ok": False, "message": f"Transcription error: {exc}"}

    wrapped_lines = textwrap.wrap(transcript_text, width=160) if transcript_text else []
    callout_lines = [f"> [!quote]- Transcript {video_path.name}"] + [f"> {ln}" for ln in wrapped_lines]
    callout_block = "\n".join(callout_lines)

    raw_text = weekly_file.read_text(encoding="utf-8", errors="replace")
    fm_block, body = _split_frontmatter_raw(raw_text)
    video_section = _extract_h1_section(body, "Video")
    if TRANSCRIPT_RE.search(video_section):
        new_video_sec = TRANSCRIPT_RE.sub(callout_block + "\n", video_section, count=1).strip()
    elif video_section:
        new_video_sec = f"{video_section}\n\n{callout_block}"
    else:
        new_video_sec = callout_block
    body = _replace_or_insert_h1_section(body, "Video", new_video_sec, insert_before=("Look back", "Keep in mind"))
    weekly_file.write_text((fm_block or "") + body, encoding="utf-8")

    updated = _parse_weekly_file(vault, weekly_file)
    return {
        "ok": True,
        "message": f"Transcribed {video_path.name}.",
        "transcript": transcript_text,
        "entry": updated,
    }


# ---------------------------------------------------------------------------
# Public API: Body Telemetry & Screen Time
# ---------------------------------------------------------------------------


def _scan_daily_frontmatter_metrics(vault: Path, min_date: date | None = None) -> dict[str, dict[str, Any]]:
    journal_root = vault / "Journal"
    if not journal_root.is_dir():
        return {}
    out: dict[str, dict[str, Any]] = {}
    min_month = min_date.strftime("%Y-%m") if min_date else None
    for month_dir in sorted(journal_root.iterdir()):
        if not month_dir.is_dir() or not MONTH_RE.match(month_dir.name):
            continue
        if min_month and month_dir.name < min_month:
            continue
        for md_file in month_dir.iterdir():
            if not md_file.is_file():
                continue
            m = DAILY_FILE_RE.match(md_file.name)
            if not m:
                continue
            dd, mm, yyyy = m.groups()
            iso = f"{yyyy}-{mm}-{dd}"
            if min_date and iso < min_date.isoformat():
                continue
            try:
                _assert_safe_path(vault, md_file)
                raw = md_file.read_text(encoding="utf-8", errors="replace")
                meta, _ = parse_frontmatter(raw)
                if not meta:
                    continue
                extracted = _extract_metrics_from_dict(meta)
                if any(
                    extracted[k] is not None
                    for k in ("sleep", "bedtime", "hrv", "rhr", "body_battery", "stress", "steps")
                ) or extracted["activities"]:
                    out[iso] = extracted
            except Exception:
                continue
    return out


def _compute_averages(points: list[dict[str, Any]]) -> dict[str, float | int | None]:
    avgs: dict[str, float | int | None] = {}
    for key in _BODY_METRIC_KEYS:
        vals = [p[key] for p in points if p.get(key) is not None]
        if not vals:
            avgs[key] = None
        elif key == "steps":
            avgs[key] = int(round(sum(vals) / len(vals)))
        else:
            avgs[key] = round(sum(vals) / len(vals), 1)
    return avgs


def _build_screen_time_summary(vault: Path, days: int) -> dict[str, Any]:
    raw = _load_screen_history(vault)
    if not raw:
        return {"today_minutes": None, "avg_minutes": None, "daily": [], "top_apps": []}

    valid_dates: list[str] = []
    for k, v in raw.items():
        if isinstance(k, str) and isinstance(v, dict):
            try:
                date.fromisoformat(k)
                valid_dates.append(k)
            except ValueError:
                continue
    valid_dates.sort()
    if not valid_dates:
        return {"today_minutes": None, "avg_minutes": None, "daily": [], "top_apps": []}

    window_dates = valid_dates[-days:]
    daily: list[dict[str, Any]] = []
    app_totals: dict[str, int] = {}
    for iso in window_dates:
        entry = raw[iso]
        mins = _normalize_int(entry.get("minutes"))
        if mins is not None:
            daily.append({"date": iso, "minutes": mins})
        apps = entry.get("apps")
        if isinstance(apps, list):
            for item in apps:
                if isinstance(item, (list, tuple)) and len(item) >= 2:
                    app_name = str(item[0]).strip()
                    app_mins = _normalize_int(item[1]) or 0
                    if app_name and app_mins > 0:
                        app_totals[app_name] = app_totals.get(app_name, 0) + app_mins
                elif isinstance(item, dict):
                    app_name = str(item.get("app") or "").strip()
                    app_mins = _normalize_int(item.get("minutes")) or 0
                    if app_name and app_mins > 0:
                        app_totals[app_name] = app_totals.get(app_name, 0) + app_mins

    today_iso = date.today().isoformat()
    today_entry = raw.get(today_iso)
    today_minutes = _normalize_int(today_entry.get("minutes")) if isinstance(today_entry, dict) else None
    if today_minutes is None and daily:
        today_minutes = daily[-1]["minutes"]

    avg_minutes = int(round(sum(d["minutes"] for d in daily) / len(daily))) if daily else None
    top_apps = [
        {"app": name, "minutes": total}
        for name, total in sorted(app_totals.items(), key=lambda kv: (-kv[1], kv[0]))[:8]
    ]

    return {
        "today_minutes": today_minutes,
        "avg_minutes": avg_minutes,
        "daily": daily,
        "top_apps": top_apps,
    }


def get_body_summary(vault_path: str | Path, days: int = 14) -> dict[str, Any]:
    vault = Path(vault_path)
    window_days = max(1, min(int(days), 90))
    has_garmin_sync = (vault / ".automation" / "garmin_sync.py").is_file()

    merged: dict[str, dict[str, Any]] = _load_garmin_history(vault)
    # Also scan daily note frontmatter so manual/frontmatter entries overlay cleanly.
    fm_metrics = _scan_daily_frontmatter_metrics(vault)
    for iso, fm_val in fm_metrics.items():
        if iso in merged:
            merged[iso] = _merge_metrics(merged[iso], fm_val)
        else:
            merged[iso] = fm_val

    all_dates = sorted(merged.keys())
    if not all_dates:
        empty_avgs = {k: None for k in _BODY_METRIC_KEYS}
        return {
            "days": window_days,
            "has_garmin_sync": has_garmin_sync,
            "latest_date": None,
            "latest": _empty_metrics(include_slept_by_23=True),
            "series": [],
            "averages": empty_avgs,
            "deltas": dict(empty_avgs),
            "recent_activities": [],
            "screen_time": _build_screen_time_summary(vault, window_days),
        }

    latest_iso = all_dates[-1]
    anchor = date.fromisoformat(latest_iso)
    cur_start = (anchor - timedelta(days=window_days - 1)).isoformat()
    prior_start = (anchor - timedelta(days=2 * window_days - 1)).isoformat()
    prior_end = (anchor - timedelta(days=window_days)).isoformat()

    series: list[dict[str, Any]] = []
    prior_points: list[dict[str, Any]] = []
    for iso in all_dates:
        m = merged[iso]
        point = {
            "date": iso,
            "sleep": m.get("sleep"),
            "bedtime": m.get("bedtime"),
            "slept_by_23": m.get("slept_by_23"),
            "hrv": m.get("hrv"),
            "rhr": m.get("rhr"),
            "body_battery": m.get("body_battery"),
            "stress": m.get("stress"),
            "steps": m.get("steps"),
            "activities": list(m.get("activities") or []),
        }
        if cur_start <= iso <= latest_iso:
            series.append(point)
        elif prior_start <= iso <= prior_end:
            prior_points.append(point)

    averages = _compute_averages(series)
    prior_averages = _compute_averages(prior_points)
    deltas: dict[str, float | int | None] = {}
    for key in _BODY_METRIC_KEYS:
        cur_v = averages[key]
        prev_v = prior_averages[key]
        if cur_v is None or prev_v is None:
            deltas[key] = None
        elif key == "steps":
            deltas[key] = int(round(cur_v - prev_v))
        else:
            deltas[key] = round(float(cur_v) - float(prev_v), 1)

    recent_activities: list[dict[str, str]] = []
    for iso in reversed(all_dates):
        for act in merged[iso].get("activities") or []:
            recent_activities.append({"date": iso, "text": act})
            if len(recent_activities) >= 10:
                break
        if len(recent_activities) >= 10:
            break

    latest_point = merged[latest_iso]
    latest_payload = {
        "sleep": latest_point.get("sleep"),
        "bedtime": latest_point.get("bedtime"),
        "slept_by_23": latest_point.get("slept_by_23"),
        "hrv": latest_point.get("hrv"),
        "rhr": latest_point.get("rhr"),
        "body_battery": latest_point.get("body_battery"),
        "stress": latest_point.get("stress"),
        "steps": latest_point.get("steps"),
        "activities": list(latest_point.get("activities") or []),
    }

    return {
        "days": window_days,
        "has_garmin_sync": has_garmin_sync,
        "latest_date": latest_iso,
        "latest": latest_payload,
        "series": series,
        "averages": averages,
        "deltas": deltas,
        "recent_activities": recent_activities,
        "screen_time": _build_screen_time_summary(vault, window_days),
    }


def run_garmin_sync(vault_path: str | Path, days: int = 2) -> dict[str, Any]:
    vault = Path(vault_path)
    script = vault / ".automation" / "garmin_sync.py"
    sync_days = max(1, min(int(days), 90))
    if not script.is_file():
        return {
            "ok": False,
            "ran": False,
            "message": "Garmin sync script not found in workspace (.automation/garmin_sync.py).",
            "summary": get_body_summary(vault, days=14),
        }
    _assert_safe_path(vault, script)
    py_bin = _find_python_for_automation()
    try:
        proc = subprocess.run(
            [py_bin, str(script), "sync", "--days", str(sync_days)],
            cwd=str(vault),
            capture_output=True,
            text=True,
            timeout=60,
            env=_augmented_env(),
        )
        msg = (proc.stdout or proc.stderr or "").strip()
        if not msg:
            msg = "Garmin sync completed." if proc.returncode == 0 else f"Garmin sync exited with code {proc.returncode}."
        return {
            "ok": proc.returncode == 0,
            "ran": True,
            "message": msg[-500:],
            "summary": get_body_summary(vault, days=14),
        }
    except subprocess.TimeoutExpired:
        return {
            "ok": False,
            "ran": True,
            "message": "Garmin sync timed out after 60s.",
            "summary": get_body_summary(vault, days=14),
        }
    except Exception as exc:
        return {
            "ok": False,
            "ran": False,
            "message": f"Garmin sync failed: {exc}",
            "summary": get_body_summary(vault, days=14),
        }
