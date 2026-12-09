"""Zero-dependency stdio MCP server connecting Antigravity / Claude Code / Cursor to Home."""

from __future__ import annotations

import json
import os
import sys
from datetime import date
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

BASE_URL = "http://127.0.0.1:8769"
HOME_WEB_URL = "http://127.0.0.1:3001"
APP_URI = "ui://socratic-studio/app.html"
APP_MIME_TYPE = "text/html;profile=mcp-app"

APP_UI_META: dict[str, Any] = {
    "ui": {
        "prefersBorder": False,
        "csp": {
            "frameDomains": ["http://127.0.0.1:3001", "http://localhost:3001"],
            "connectDomains": [
                "http://127.0.0.1:8769",
                "http://localhost:8769",
                "http://127.0.0.1:3001",
                "http://localhost:3001",
            ],
        },
    }
}

TOOLS = [
    {
        "name": "open_socratic_studio",
        "title": "Socratic Studio",
        "description": "Open Home in an interactive Antigravity side pane or full-page view, optionally navigating to a paper slug or route path (e.g. '/', '/reads', '/journal', '/body', '/graph').",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {
                    "type": "string",
                    "description": "Optional paper slug to open directly (e.g., Hybrid_Neural_ODEs).",
                },
                "path": {
                    "type": "string",
                    "description": "Optional Home path starting with '/' (defaults to '/').",
                },
            },
        },
        "_meta": {
            "ui": {"resourceUri": APP_URI},
            "com.google.antigravity/ui": {
                "entrypoints": [
                    {"type": "aux_pane", "title": "Socratic Studio"},
                    {"type": "global", "title": "Socratic Studio"},
                ]
            },
        },
    },
    {
        "name": "home_get_today_briefing",
        "description": "Fetch a structured Today briefing combining calendar events, open Google Tasks, recent body/sleep snapshot, current weekly goals, and the curated reading queue.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "days": {
                    "type": "integer",
                    "description": "Number of calendar days to include (default 3).",
                },
            },
        },
    },
    {
        "name": "home_sync_calendar",
        "description": "Push normalized calendar events into Home's local calendar snapshot cache so Today displays up-to-date schedule blocks without an .ics feed.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "events": {
                    "type": "array",
                    "description": "Calendar events to store in Home's local cache.",
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "title": {"type": "string"},
                            "summary": {"type": "string"},
                            "start": {"type": "string"},
                            "end": {"type": "string"},
                            "all_day": {"type": "boolean"},
                            "location": {"type": "string"},
                            "calendar": {"type": "string"},
                        },
                        "required": ["start"],
                    },
                }
            },
            "required": ["events"],
        },
    },
    {
        "name": "studio_list_papers",
        "description": "List papers in the local Markdown workspace with status, projects, and PDF availability.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "studio_get_paper_context",
        "description": "Get pre-indexed spatial PDF blocks, user highlights, and curated anchors for a paper slug.",
        "inputSchema": {
            "type": "object",
            "properties": {"slug": {"type": "string"}},
            "required": ["slug"],
        },
    },
    {
        "name": "studio_point_to_pdf",
        "description": "Highlight a passage, equation, or figure in the open Home PDF viewer and drop a numbered question pin.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "question": {"type": "string"},
                "block_id": {"type": "string"},
                "quote": {"type": "string"},
                "page": {"type": "integer"},
                "pin_type": {"type": "string", "enum": ["question", "highlight", "critique", "math"]},
            },
            "required": ["slug", "question"],
        },
    },
    {
        "name": "studio_render_visual",
        "description": "Push an interactive animated HTML/SVG/JS visual explanation into Home's Visual Blackboard.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "title": {"type": "string"},
                "html": {"type": "string", "description": "Self-contained HTML+SVG+JS (no external CDNs)."},
                "caption": {"type": "string"},
                "linked_page": {"type": "integer"},
                "linked_block_id": {"type": "string"},
            },
            "required": ["slug", "title", "html"],
        },
    },
    {
        "name": "studio_render_dependency_tree",
        "description": "Render an interactive Dependency Tree DAG (premises -> active probe -> target) into Home's Visual Blackboard.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "title": {"type": "string"},
                "caption": {"type": "string"},
                "linked_page": {"type": "integer"},
                "linked_block_id": {"type": "string"},
                "nodes": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "label": {"type": "string"},
                            "status": {"type": "string", "enum": ["held", "current", "goal"]},
                            "detail": {"type": "string"},
                        },
                        "required": ["id", "label"],
                    },
                },
                "edges": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "from": {"type": "string"},
                            "to": {"type": "string"},
                            "why": {"type": "string"},
                        },
                        "required": ["from", "to"],
                    },
                },
            },
            "required": ["slug", "title", "nodes", "edges"],
        },
    },
    {
        "name": "studio_render_comparison_matrix",
        "description": "Render an interactive side-by-side Comparison Matrix with diff highlighting and row-level divergence/takeaway inspection into Home's Visual Blackboard.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "title": {"type": "string"},
                "caption": {"type": "string"},
                "linked_page": {"type": "integer"},
                "linked_block_id": {"type": "string"},
                "columns": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "label": {"type": "string"},
                            "subtitle": {"type": "string"},
                            "highlight": {"type": "boolean"},
                        },
                        "required": ["id", "label"],
                    },
                },
                "rows": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "dimension": {"type": "string"},
                            "values": {
                                "oneOf": [
                                    {"type": "object"},
                                    {"type": "array", "items": {"type": "string"}},
                                ]
                            },
                            "divergence": {"type": "string"},
                            "takeaway": {"type": "string"},
                        },
                        "required": ["dimension", "values"],
                    },
                },
            },
            "required": ["slug", "title", "columns", "rows"],
        },
    },
    {
        "name": "studio_render_equation_explorer",
        "description": "Render an interactive color-coded Equation Explorer with clickable terms and Intuition / Hidden Assumption / Failure Mode inspection into Home's Visual Blackboard.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "title": {"type": "string"},
                "caption": {"type": "string"},
                "equation_text": {"type": "string"},
                "intuition": {"type": "string"},
                "linked_page": {"type": "integer"},
                "linked_block_id": {"type": "string"},
                "terms": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "symbol": {"type": "string"},
                            "name": {"type": "string"},
                            "color": {"type": "string", "enum": ["teal", "coral", "navy", "amber"]},
                            "intuition": {"type": "string"},
                            "assumption": {"type": "string"},
                            "failure_mode": {"type": "string"},
                        },
                        "required": ["id", "symbol", "name", "intuition"],
                    },
                },
            },
            "required": ["slug", "title", "equation_text", "terms"],
        },
    },
    {
        "name": "studio_annotate_figure",
        "description": "Crop a PDF figure region at 180 DPI and push an interactive callout-annotated figure into Home's Visual Blackboard.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "page": {"type": "integer"},
                "box": {
                    "type": "object",
                    "properties": {
                        "x": {"type": "number"},
                        "y": {"type": "number"},
                        "width": {"type": "number"},
                        "height": {"type": "number"},
                    },
                    "required": ["x", "y", "width", "height"],
                },
                "title": {"type": "string"},
                "caption": {"type": "string"},
                "callouts": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "x": {"type": "number"},
                            "y": {"type": "number"},
                            "label": {"type": "string"},
                            "detail": {"type": "string"},
                        },
                        "required": ["x", "y", "label"],
                    },
                },
            },
            "required": ["slug", "page", "box", "title", "callouts"],
        },
    },
    {
        "name": "studio_set_stage",
        "description": "Update the paper's 4-stage reading status in its Markdown frontmatter and UI.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "stage": {"type": "string", "enum": ["to-read", "reading", "socratic", "done"]},
            },
            "required": ["slug", "stage"],
        },
    },
    {
        "name": "studio_get_user_inbox",
        "description": "Read recent cropped figures, text selections, or quick replies sent by the user from Home.",
        "inputSchema": {
            "type": "object",
            "properties": {"slug": {"type": "string"}},
            "required": ["slug"],
        },
    },
    {
        "name": "studio_get_transfer_quiz_context",
        "description": "Fetch cross-paper transfer quiz context (shared concepts, projects, summaries, and note excerpts) across completed or active papers.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "topic": {"type": "string", "description": "Optional topic, concept, project, or slug substring filter."},
                "limit": {"type": "integer", "description": "Maximum number of papers to include (default 3)."},
            },
        },
    },
    {
        "name": "studio_propose_embedding",
        "description": "Stage a project or Dissertation chapter embedding card in Home.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "target_note": {"type": "string"},
                "insight": {"type": "string"},
                "concept_links": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["slug", "target_note", "insight"],
        },
    },
    {
        "name": "studio_stage_summary",
        "description": "Stage a reading dialogue summary bullet point for the active paper.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string"},
                "point": {"type": "string"},
            },
            "required": ["slug", "point"],
        },
    },
    {
        "name": "studio_record_quiz_result",
        "description": "Record or update a completed Quiz session grade, strengths, and concrete areas to improve in Socratic Studio's Quiz view.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "topic": {"type": "string", "description": "Short quiz topic or title."},
                "scope": {
                    "type": "string",
                    "enum": ["whole_graph", "selected_nodes", "weak_spots"],
                    "description": "Quiz scope.",
                },
                "node_labels": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Knowledge Graph node labels covered in the quiz.",
                },
                "grade": {
                    "type": "string",
                    "description": "Concise grade or mastery verdict (e.g. 'A-', '4/5', 'Strong', 'Needs Review').",
                },
                "strengths": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Key concepts or arguments answered sharply.",
                },
                "improvements": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Specific gaps, edge cases, or concepts to revisit.",
                },
                "summary": {
                    "type": "string",
                    "description": "Brief 1-2 sentence synthesis of the quiz session.",
                },
                "quiz_id": {
                    "type": "string",
                    "description": "Optional existing quiz ID to update in place.",
                },
            },
            "required": ["topic", "grade"],
        },
    },
    {
        "name": "studio_propose_flashcards",
        "description": "Propose 1-4 high-signal FSRS flashcards (with Markdown/LaTeX) at the end of a Socratic Dialogue or Chat quiz for 1-click user acceptance in Socratic Studio's Quiz deck.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {"type": "string", "description": "Optional source paper slug."},
                "cards": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "front": {"type": "string", "description": "Question or prompt (supports $LaTeX$)."},
                            "back": {"type": "string", "description": "Concise answer (supports $LaTeX$)."},
                            "concept_labels": {
                                "type": "array",
                                "items": {"type": "string"},
                                "description": "Graph concept labels reinforced when this card is reviewed.",
                            },
                            "page": {"type": "integer", "description": "Optional source PDF page."},
                        },
                        "required": ["front", "back"],
                    },
                },
            },
            "required": ["cards"],
        },
    },
    {
        "name": "studio_run_synthesis",
        "description": "Generate or non-destructively refresh a Cross-Paper Synthesis Matrix Markdown note for a Project/Concept cluster or explicit list of paper slugs.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "cluster": {
                    "type": "string",
                    "description": "Project or Concept cluster name (e.g. 'Dissertation', 'CleverHansBiomedicalBench').",
                },
                "paper_slugs": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional explicit list of paper slugs to compare.",
                },
                "include_to_read": {
                    "type": "boolean",
                    "description": "Whether to include unread papers in addition to reading/socratic/done papers.",
                },
            },
        },
    },
]


def _load_mcp_app_html() -> str:
    override = os.environ.get("HOME_MCP_APP_HTML", "").strip()
    html_path = Path(override).expanduser() if override else Path(__file__).with_name("mcp_app_shell.html")
    if not html_path.is_file():
        raise FileNotFoundError(
            f"MCP App HTML bundle not found at {html_path}. Run `node web/scripts/build_mcp_app.mjs` to build it."
        )
    return html_path.read_text(encoding="utf-8")


def _call_open_home(args: dict[str, Any]) -> dict[str, Any]:
    raw_slug = args.get("slug")
    slug = raw_slug.strip() if isinstance(raw_slug, str) and raw_slug.strip() else None

    raw_path = args.get("path")
    clean_path: str | None = None
    if isinstance(raw_path, str):
        candidate = raw_path.strip()
        if candidate.startswith("/") and not candidate.startswith("//"):
            clean_path = candidate

    if slug:
        target_url = f"{HOME_WEB_URL}/paper/{quote(slug, safe='')}"
    elif clean_path:
        target_url = f"{HOME_WEB_URL}{clean_path}"
    else:
        target_url = f"{HOME_WEB_URL}/"

    return {
        "content": [{"type": "text", "text": f"Opened Socratic Studio at {target_url}"}],
        "structuredContent": {
            "url": target_url,
            "slug": slug or None,
            "path": clean_path or "/",
        },
    }


def _safe_get_json(client: httpx.Client, url: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    try:
        r = client.get(url, params=params)
        r.raise_for_status()
        data = r.json()
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _call_tool(name: str, args: dict[str, Any]) -> dict[str, Any]:
    with httpx.Client(timeout=15.0, trust_env=False) as client:
        if name == "home_get_today_briefing":
            days = int(args.get("days") or 3)
            cal_data = _safe_get_json(client, f"{BASE_URL}/api/calendar/events", params={"days": days})
            tasks_data = _safe_get_json(client, f"{BASE_URL}/api/tasks")
            body_data = _safe_get_json(client, f"{BASE_URL}/api/body/summary", params={"days": 7})
            week_data = _safe_get_json(client, f"{BASE_URL}/api/journal/week/current")
            papers_data = _safe_get_json(client, f"{BASE_URL}/api/papers")

            all_papers = papers_data.get("papers") or []
            queue_candidates = [
                p for p in all_papers if str(p.get("status") or "").lower() in ("reading", "to-read")
            ]
            queue_candidates.sort(
                key=lambda p: (
                    0 if str(p.get("status") or "").lower() == "reading" else 1,
                    0 if p.get("suggested") else 1,
                    str(p.get("title") or "").lower(),
                )
            )
            reading_queue = [
                {
                    "slug": p.get("slug"),
                    "title": p.get("title"),
                    "status": p.get("status"),
                    "suggested": bool(p.get("suggested")),
                    "why": p.get("why", ""),
                    "projects": p.get("projects", []),
                }
                for p in queue_candidates[:6]
            ]

            return {
                "date": date.today().isoformat(),
                "calendar": cal_data,
                "tasks": tasks_data,
                "body": {
                    "latest_date": body_data.get("latest_date"),
                    "latest": body_data.get("latest"),
                    "averages": body_data.get("averages"),
                    "deltas": body_data.get("deltas"),
                    "recent_activities": (body_data.get("recent_activities") or [])[:5],
                },
                "current_week": {
                    "week": week_data.get("week"),
                    "start": week_data.get("start"),
                    "end": week_data.get("end"),
                    "goals": week_data.get("goals") or [],
                    "keep_in_mind": week_data.get("keep_in_mind") or [],
                },
                "reading_queue": reading_queue,
            }

        if name == "home_sync_calendar":
            events = args.get("events")
            if not isinstance(events, list):
                raise ValueError("events must be a list of calendar event objects")
            r = client.post(f"{BASE_URL}/api/calendar/sync-snapshot", json={"events": events})
            r.raise_for_status()
            return r.json()

        if name == "studio_list_papers":
            r = client.get(f"{BASE_URL}/api/papers")
            r.raise_for_status()
            papers = r.json().get("papers", [])
            return {
                "papers": [
                    {
                        "slug": p["slug"],
                        "title": p["title"],
                        "status": p["status"],
                        "projects": p["projects"],
                        "has_pdf": p["has_pdf"],
                    }
                    for p in papers
                ]
            }

        if name == "studio_get_transfer_quiz_context":
            params: dict[str, Any] = {}
            if args.get("topic"):
                params["topic"] = str(args["topic"])
            if args.get("limit") is not None:
                params["limit"] = int(args["limit"])
            r = client.get(f"{BASE_URL}/api/graph/transfer-context", params=params)
            r.raise_for_status()
            return r.json()

        if name == "studio_record_quiz_result":
            r = client.post(f"{BASE_URL}/api/quiz/results", json=args)
            r.raise_for_status()
            return r.json()

        if name == "studio_propose_flashcards":
            slug_val = str(args.get("slug") or "")
            proposed_list = args.get("cards") or []
            created: list[dict[str, Any]] = []
            for item in proposed_list[:8]:
                if not isinstance(item, dict):
                    continue
                front = str(item.get("front") or "").strip()
                back = str(item.get("back") or "").strip()
                if not front or not back:
                    continue
                r = client.post(
                    f"{BASE_URL}/api/quiz/cards",
                    json={
                        "front": front,
                        "back": back,
                        "source_slug": slug_val,
                        "source_page": item.get("page"),
                        "concept_labels": item.get("concept_labels") or [],
                        "status": "proposed",
                        "origin": "socratic_dialogue",
                    },
                )
                r.raise_for_status()
                created.append(r.json().get("card") or {})
            return {"ok": True, "proposed_count": len(created), "cards": created}

        if name == "studio_run_synthesis":
            r = client.post(f"{BASE_URL}/api/synthesis/run", json=args)
            r.raise_for_status()
            return r.json()

        slug = str(args.get("slug") or "")
        if name == "studio_get_paper_context":
            p = client.get(f"{BASE_URL}/api/papers/{slug}").json()
            s = client.get(f"{BASE_URL}/api/papers/{slug}/spatial").json()
            c_scan = {}
            try:
                c_scan = client.get(f"{BASE_URL}/api/papers/{slug}/concept-scan").json()
            except Exception:
                pass
            paper_obj = p.get("paper") or {}
            raw_status = str(paper_obj.get("status") or "to-read").lower()
            paper_stage = (
                "blank"
                if raw_status in ("to-read", "blank")
                else raw_status
                if raw_status in ("reading", "socratic", "done")
                else "blank"
            )
            stage_guidance = (
                "Stage is READING/BLANK: give plain, simple, direct explanations. Do NOT run Socratic questioning."
                if paper_stage in ("blank", "reading")
                else "Stage is SOCRATIC DIALOGUE: run a sharp Socratic dialogue, and scan/ask the user about relevant graph concepts from concept_scan.suggestions so they can confirm linking them."
                if paper_stage == "socratic"
                else "Stage is DONE: paper is completed; help with synthesis or cross-paper recall."
            )
            blocks = s.get("blocks", [])[:120]
            return {
                "paper": paper_obj,
                "paper_stage": paper_stage,
                "stage_guidance": stage_guidance,
                "concept_scan": c_scan,
                "page_count": s.get("page_count"),
                "blocks_sample": [
                    {"block_id": b["block_id"], "page": b["page"], "kind": b["kind"], "text": b["text"]}
                    for b in blocks
                ],
            }

        if name == "studio_set_stage":
            r = client.patch(
                f"{BASE_URL}/api/papers/{slug}/stage",
                json={"stage": str(args.get("stage") or "reading")},
            )
            r.raise_for_status()
            return r.json()

        if name == "studio_get_user_inbox":
            return client.get(f"{BASE_URL}/api/companion/{slug}/inbox").json()

        action_map = {
            "studio_point_to_pdf": "point_to_pdf",
            "studio_render_visual": "render_visual",
            "studio_render_dependency_tree": "render_dependency_tree",
            "studio_render_comparison_matrix": "render_comparison_matrix",
            "studio_render_equation_explorer": "render_equation_explorer",
            "studio_propose_embedding": "propose_embedding",
            "studio_stage_summary": "stage_summary_point",
            "studio_set_stage": "set_stage",
            "studio_annotate_figure": "annotate_figure",
        }
        action = action_map.get(name)
        if not action:
            raise ValueError(f"Unknown tool: {name}")
        r = client.post(
            f"{BASE_URL}/api/companion/{slug}/push",
            json={"action": action, "payload": args},
        )
        r.raise_for_status()
        return r.json()


def handle_rpc(msg: dict[str, Any]) -> dict[str, Any] | None:
    req_id = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}, "resources": {}},
                "serverInfo": {"name": "socratic-studio-mcp", "version": "0.4.0"},
            },
        }
    if method == "notifications/initialized":
        return None
    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
    if method == "resources/list":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "resources": [
                    {
                        "uri": APP_URI,
                        "name": "Socratic Studio",
                        "description": "Interactive Home modular life & research workspace shell (SEP-1865 MCP App).",
                        "mimeType": APP_MIME_TYPE,
                        "_meta": APP_UI_META,
                    }
                ]
            },
        }
    if method == "resources/read":
        uri = params.get("uri")
        if uri != APP_URI:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32602, "message": f"Unknown resource URI: {uri}"},
            }
        try:
            html_text = _load_mcp_app_html()
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32603, "message": str(exc)},
            }
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "contents": [
                    {
                        "uri": APP_URI,
                        "mimeType": APP_MIME_TYPE,
                        "text": html_text,
                        "_meta": APP_UI_META,
                    }
                ]
            },
        }
    if method == "tools/call":
        name = params.get("name", "")
        args = params.get("arguments") or {}
        try:
            if name == "open_socratic_studio":
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": _call_open_home(args),
                }
            out = _call_tool(name, args)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"content": [{"type": "text", "text": json.dumps(out, indent=2)}]},
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "isError": True,
                    "content": [{"type": "text", "text": f"Error: {exc}"}],
                },
            }
    if req_id is not None:
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}
    return None


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            continue
        resp = handle_rpc(msg)
        if resp is not None:
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
