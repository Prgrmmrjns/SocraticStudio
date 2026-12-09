"""Configuration management and local machine-only secrets for Home."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

CONFIG_DIR = Path.home() / ".config" / "home"
LEGACY_CONFIG_DIR = Path.home() / ".config" / "socratic_studio"
SETTINGS_PATH = CONFIG_DIR / "settings.json"
LEGACY_SETTINGS_PATH = LEGACY_CONFIG_DIR / "settings.json"
CACHE_DIR = Path(__file__).resolve().parents[2] / ".home_cache"
DEMO_VAULT_PATH = Path(__file__).resolve().parents[2] / "demo_workspace"
_KB_VAULT_PATH = Path.home() / "Documents" / "Knowledge Base"
DEFAULT_VAULT_PATH = str(_KB_VAULT_PATH if _KB_VAULT_PATH.exists() else DEMO_VAULT_PATH)

DEFAULT_ENABLED_MODULES: dict[str, bool] = {
    "journal": True,
    "body": True,
    "calendar_tasks": True,
}

DEFAULT_CUSTOM_RULES = """- Ban empty praise: never open with "Spot on!", "You nailed it!", "Great point!", or "Crisp takeaway!".
- Grade honestly & push back: state plainly whether the user's answer is right, half-right (name the missing piece), or wrong — then stress-test it with a concrete counterexample, edge case, or mechanistic question.
- Three gears — switch instantly when asked:
  - Sparring mode (default): ask ONE sharp, concrete question at a time grounded in a specific equation, figure, table, or assumption.
  - Teacher mode: when asked "How does X actually work?" or "Give me a concrete example", drop the quiz and walk through a concrete 3–5 step toy/numerical example, then check if it clicks.
  - Project Embedder mode: actively map insights, assumptions, and failure modes into the user's pinned Dissertation chapters and active projects.
- Never auto-wrap or claim you edited the workspace unless the user explicitly wraps up and confirms the sync."""


class HomeSettings(BaseModel):
    vault_path: str = DEFAULT_VAULT_PATH
    mode: Literal["sparring", "teacher", "embedder"] = "sparring"
    strictness: int = Field(default=4, ge=1, le=5)
    focus_lenses: list[str] = Field(
        default_factory=lambda: ["methods_math", "assumptions_shortcuts", "dissertation_fit"]
    )
    language: Literal["en", "de"] = "en"
    spoiler_free_unread: bool = False
    custom_rules: str = DEFAULT_CUSTOM_RULES
    enabled_modules: dict[str, bool] = Field(
        default_factory=lambda: dict(DEFAULT_ENABLED_MODULES)
    )

    @field_validator("enabled_modules", mode="before")
    @classmethod
    def _normalize_enabled_modules(cls, value: Any) -> dict[str, bool]:
        merged = dict(DEFAULT_ENABLED_MODULES)
        if isinstance(value, dict):
            for key in DEFAULT_ENABLED_MODULES:
                if key in value:
                    merged[key] = bool(value[key])
        return merged


# Alias kept for smooth internal/test imports.
StudioSettings = HomeSettings


def _local_secrets_path() -> Path:
    return CONFIG_DIR / "local_secrets.json"


def load_local_secrets() -> dict[str, Any]:
    """Read local machine-only secrets stored strictly under ~/.config/home/local_secrets.json."""
    path = _local_secrets_path()
    if not path.is_file():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        return raw if isinstance(raw, dict) else {}
    except Exception:
        return {}


def save_local_secrets(secrets: dict[str, Any]) -> dict[str, Any]:
    """Persist local machine-only secrets with strict 0o600 permissions outside workspace & git."""
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    path = _local_secrets_path()
    clean: dict[str, Any] = {str(k): v for k, v in secrets.items() if v is not None}
    payload = json.dumps(clean, indent=2) + "\n"
    fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload)
    finally:
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
    return clean


def load_settings() -> HomeSettings:
    if SETTINGS_PATH.exists():
        try:
            raw = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return HomeSettings(**raw)
        except Exception:
            pass
    elif LEGACY_SETTINGS_PATH.exists():
        try:
            raw = json.loads(LEGACY_SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                migrated = HomeSettings(**raw)
                save_settings(migrated)
                return migrated
        except Exception:
            pass
    settings = HomeSettings()
    save_settings(settings)
    return settings


def save_settings(settings: HomeSettings) -> HomeSettings:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    SETTINGS_PATH.write_text(settings.model_dump_json(indent=2), encoding="utf-8")
    return settings
