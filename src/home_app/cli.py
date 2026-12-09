"""One-command launcher CLI for Socratic Studio (FastAPI backend + Next.js web UI)."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import time
import webbrowser
from pathlib import Path
from typing import Any, Sequence

import httpx
import uvicorn

from .config import DEMO_VAULT_PATH, load_settings, save_settings

REPO_ROOT = Path(__file__).resolve().parents[2]
WEB_DIR = REPO_ROOT / "web"


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="socratic-studio",
        description="Launch Socratic Studio (local FastAPI backend + Next.js Reads, Graph & Quiz workspace).",
    )
    ws_group = parser.add_mutually_exclusive_group()
    ws_group.add_argument(
        "--demo",
        action="store_true",
        help="Configure and launch using the bundled demo workspace.",
    )
    ws_group.add_argument(
        "--workspace",
        type=str,
        default=None,
        metavar="PATH",
        help="Path to a local Markdown workspace directory.",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=3001,
        help="Port for the Next.js web UI (default: 3001).",
    )
    parser.add_argument(
        "--api-port",
        type=int,
        default=8769,
        help="Port for the FastAPI backend API (default: 8769).",
    )
    parser.add_argument(
        "--backend-only",
        action="store_true",
        help="Run only the FastAPI backend via uvicorn without starting the Next.js frontend.",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Do not automatically open the browser when servers are ready.",
    )
    subparsers = parser.add_subparsers(dest="command")
    mcp_parser = subparsers.add_parser(
        "init-mcp",
        help="Print or write the MCP server configuration snippet for Antigravity, Claude Code, or Cursor.",
    )
    mcp_parser.add_argument(
        "--client",
        choices=("antigravity", "claude", "cursor"),
        default="antigravity",
        help="Target MCP client (default: antigravity).",
    )
    mcp_parser.add_argument(
        "--write",
        action="store_true",
        help="Safely merge home into the client's MCP JSON config without clobbering existing servers.",
    )
    mcp_parser.add_argument(
        "--config-path",
        type=str,
        default=None,
        metavar="PATH",
        help="Optional explicit JSON config path to merge into when using --write.",
    )
    plugin_parser = subparsers.add_parser(
        "install-plugin",
        help="Install Socratic Studio as an Antigravity MCP App plugin (side pane + sidebar).",
    )
    plugin_parser.add_argument(
        "--dir",
        type=str,
        default=None,
        metavar="PATH",
        help="Target plugin directory (default: ~/.gemini/config/plugins/socratic-studio).",
    )
    return parser


def resolve_mcp_binary() -> str:
    """Resolve the absolute path to the socratic-studio-mcp console script."""
    candidate_dirs = [
        Path(os.path.abspath(sys.executable)).parent,
        Path(sys.executable).resolve().parent,
    ]
    for bin_dir in candidate_dirs:
        for name in ("socratic-studio-mcp", "socratic-studio-mcp.exe"):
            cand = bin_dir / name
            if cand.exists():
                return str(cand)
    found = shutil.which("socratic-studio-mcp")
    if found:
        return str(Path(found).resolve())
    return str(candidate_dirs[0] / "socratic-studio-mcp")


def default_mcp_config_path(client: str) -> Path:
    """Return the standard local MCP config file path for a supported client."""
    home = Path.home()
    if client == "claude":
        return home / ".claude.json"
    if client == "cursor":
        return home / ".cursor" / "mcp.json"
    return home / ".gemini" / "antigravity" / "mcp_config.json"


def run_init_mcp(
    client: str = "antigravity",
    write: bool = False,
    config_path: str | Path | None = None,
) -> dict[str, Any]:
    """Generate (and optionally merge-write) the MCP client configuration for Socratic Studio."""
    mcp_bin = resolve_mcp_binary()
    entry = {"command": mcp_bin, "args": []}
    snippet = {"mcpServers": {"socratic-studio": entry}}
    target = (
        Path(config_path).expanduser().resolve()
        if config_path is not None
        else default_mcp_config_path(client)
    )

    if write:
        existing: dict[str, Any] = {}
        if target.exists():
            raw_text = target.read_text(encoding="utf-8").strip()
            if raw_text:
                parsed = json.loads(raw_text)
                if not isinstance(parsed, dict):
                    raise ValueError(f"Expected a JSON object in {target}")
                existing = parsed
        servers = existing.get("mcpServers")
        if not isinstance(servers, dict):
            servers = {}
            existing["mcpServers"] = servers
        servers["socratic-studio"] = entry
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(existing, indent=2) + "\n", encoding="utf-8")
        print(f"Updated {client} MCP config at: {target}")
        print(f"Registered socratic-studio -> {mcp_bin}")
    else:
        print(json.dumps(snippet, indent=2))
        sys.stderr.write(
            f"# Client: {client} | Standard config path: {target}\n"
            f"# Tip: re-run with --write to merge safely into {target}\n"
        )

    return {
        "client": client,
        "config_path": str(target),
        "mcp_bin": mcp_bin,
        "snippet": snippet,
        "written": write,
    }


FALLBACK_LOGO_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#1E3A5F"/>
  <circle cx="64" cy="64" r="38" fill="none" stroke="#0D9488" stroke-width="6"/>
  <circle cx="64" cy="64" r="10" fill="#D95F38"/>
  <circle cx="38" cy="40" r="6" fill="#FAFAF8"/>
  <circle cx="92" cy="44" r="6" fill="#FAFAF8"/>
  <circle cx="88" cy="88" r="6" fill="#FAFAF8"/>
  <line x1="64" y1="64" x2="38" y2="40" stroke="#99F6E4" stroke-width="2.5"/>
  <line x1="64" y1="64" x2="92" y2="44" stroke="#99F6E4" stroke-width="2.5"/>
  <line x1="64" y1="64" x2="88" y2="88" stroke="#99F6E4" stroke-width="2.5"/>
</svg>
"""


def default_plugin_dir() -> Path:
    """Return the default Antigravity user plugin directory for Socratic Studio."""
    return Path.home() / ".gemini" / "config" / "plugins" / "socratic-studio"


def run_install_plugin(plugin_dir: str | Path | None = None) -> dict[str, Any]:
    """Install the Socratic Studio Antigravity MCP App plugin bundle."""
    mcp_bin = resolve_mcp_binary()
    target_dir = (
        Path(plugin_dir).expanduser().resolve()
        if plugin_dir is not None
        else default_plugin_dir()
    )
    assets_dir = target_dir / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)

    plugin_manifest: dict[str, Any] = {
        "name": "socratic-studio",
        "displayName": "Socratic Studio",
        "version": "0.5.0",
        "description": (
            "Active paper reading, live Notion-style Markdown notes, synaptic Knowledge Graph, "
            "FSRS spaced-repetition flashcards, and automated cross-paper Synthesis Matrices."
        ),
        "logo": "assets/logo.svg",
        "suggestedPrompts": [
            "Open Socratic Studio and help me read my active paper",
            "Run a Socratic dialogue on my current paper and propose FSRS flashcards",
            "Synthesize a cross-paper matrix across my active research cluster",
        ],
    }
    mcp_config: dict[str, Any] = {
        "mcpServers": {
            "socratic-studio": {
                "command": mcp_bin,
                "args": [],
            }
        }
    }

    plugin_json_path = target_dir / "plugin.json"
    mcp_config_path = target_dir / "mcp_config.json"
    logo_path = assets_dir / "logo.svg"

    plugin_json_path.write_text(json.dumps(plugin_manifest, indent=2) + "\n", encoding="utf-8")
    mcp_config_path.write_text(json.dumps(mcp_config, indent=2) + "\n", encoding="utf-8")

    src_icon = WEB_DIR / "public" / "icon.svg"
    if src_icon.is_file():
        shutil.copyfile(src_icon, logo_path)
    else:
        logo_path.write_text(FALLBACK_LOGO_SVG, encoding="utf-8")

    print(f"Installed Socratic Studio Antigravity plugin at: {target_dir}")
    print(f"  plugin.json:     {plugin_json_path}")
    print(f"  mcp_config.json: {mcp_config_path} -> {mcp_bin}")
    print(f"  assets/logo.svg: {logo_path}")
    print("")
    print("Next steps:")
    print("  1. Start Socratic Studio locally: socratic-studio --demo")
    print("  2. Open Socratic Studio from Antigravity's side pane '+' menu or left sidebar.")

    return {
        "plugin_dir": str(target_dir),
        "plugin_json": str(plugin_json_path),
        "mcp_config": str(mcp_config_path),
        "logo": str(logo_path),
        "mcp_bin": mcp_bin,
    }


def _wait_for_url(
    url: str,
    procs: list[subprocess.Popen[bytes]],
    timeout_sec: float = 30.0,
) -> bool:
    deadline = time.monotonic() + timeout_sec
    with httpx.Client(timeout=1.5, trust_env=False) as client:
        while time.monotonic() < deadline:
            for p in procs:
                if p.poll() is not None:
                    return False
            try:
                resp = client.get(url)
                if resp.status_code < 500:
                    return True
            except Exception:
                pass
            time.sleep(0.35)
    return False


def _terminate_children(procs: list[subprocess.Popen[bytes]]) -> None:
    for p in procs:
        if p.poll() is None:
            try:
                p.terminate()
            except Exception:
                pass
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        if all(p.poll() is not None for p in procs):
            return
        time.sleep(0.1)
    for p in procs:
        if p.poll() is None:
            try:
                p.kill()
            except Exception:
                pass


def main(argv: Sequence[str] | None = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)

    if getattr(args, "command", None) == "init-mcp":
        try:
            run_init_mcp(
                client=args.client,
                write=args.write,
                config_path=args.config_path,
            )
        except Exception as exc:
            sys.stderr.write(f"Error: {exc}\n")
            raise SystemExit(1) from exc
        return

    if getattr(args, "command", None) == "install-plugin":
        try:
            run_install_plugin(plugin_dir=args.dir)
        except Exception as exc:
            sys.stderr.write(f"Error: {exc}\n")
            raise SystemExit(1) from exc
        return

    settings = load_settings()
    if args.demo:
        settings.vault_path = str(DEMO_VAULT_PATH)
        save_settings(settings)
    elif args.workspace:
        ws_path = Path(args.workspace).expanduser().resolve()
        settings.vault_path = str(ws_path)
        save_settings(settings)

    if args.backend_only:
        print(f"Socratic Studio API: http://127.0.0.1:{args.api_port}/api/health")
        print(f"Workspace:           {settings.vault_path}")
        uvicorn.run(
            "home_app.server:app",
            host="127.0.0.1",
            port=args.api_port,
            reload=False,
        )
        return

    if not WEB_DIR.exists():
        sys.stderr.write(
            f"Error: frontend directory not found at {WEB_DIR}. Use --backend-only to run the API alone.\n"
        )
        raise SystemExit(1)

    npm_bin = shutil.which("npm")
    if not npm_bin:
        sys.stderr.write(
            "Error: 'npm' was not found on PATH. Install Node.js or run with --backend-only.\n"
        )
        raise SystemExit(1)

    build_id = WEB_DIR / ".next" / "BUILD_ID"
    if not build_id.exists():
        if not (WEB_DIR / "node_modules").exists():
            print("Installing frontend dependencies (npm install)...")
            subprocess.run([npm_bin, "install"], cwd=str(WEB_DIR), check=True)
        print("Building Next.js frontend (npm run build)...")
        subprocess.run([npm_bin, "run", "build"], cwd=str(WEB_DIR), check=True)

    env = os.environ.copy()
    env["HOME_API_PORT"] = str(args.api_port)

    api_cmd = [
        sys.executable,
        "-m",
        "uvicorn",
        "home_app.server:app",
        "--host",
        "127.0.0.1",
        "--port",
        str(args.api_port),
    ]
    web_cmd = [
        npm_bin,
        "run",
        "start",
        "--",
        "-H",
        "127.0.0.1",
        "-p",
        str(args.port),
    ]

    procs: list[subprocess.Popen[bytes]] = []
    stopping = False

    def _handle_signal(signum: int, _frame: object) -> None:
        nonlocal stopping
        stopping = True
        _terminate_children(procs)

    prev_sigint = signal.signal(signal.SIGINT, _handle_signal)
    prev_sigterm = signal.signal(signal.SIGTERM, _handle_signal)

    try:
        api_proc = subprocess.Popen(api_cmd, env=env)
        procs.append(api_proc)
        web_proc = subprocess.Popen(web_cmd, cwd=str(WEB_DIR), env=env)
        procs.append(web_proc)

        api_url = f"http://127.0.0.1:{args.api_port}/api/health"
        ui_url = f"http://127.0.0.1:{args.port}"

        api_ok = _wait_for_url(api_url, procs, timeout_sec=30.0)
        ui_ok = _wait_for_url(ui_url, procs, timeout_sec=30.0) if api_ok else False

        if not (api_ok and ui_ok):
            sys.stderr.write("Error: Socratic Studio servers failed to become ready.\n")
            _terminate_children(procs)
            raise SystemExit(1)

        print("")
        print("Socratic Studio is ready:")
        print(f"  UI:        {ui_url}")
        print(f"  API:       {api_url}")
        print(f"  Workspace: {settings.vault_path}")
        print("Press Ctrl+C to stop.")
        print("")

        if not args.no_browser:
            webbrowser.open(ui_url)

        while not stopping:
            if any(p.poll() is not None for p in procs):
                break
            time.sleep(0.5)
    finally:
        _terminate_children(procs)
        signal.signal(signal.SIGINT, prev_sigint)
        signal.signal(signal.SIGTERM, prev_sigterm)


if __name__ == "__main__":
    main()
