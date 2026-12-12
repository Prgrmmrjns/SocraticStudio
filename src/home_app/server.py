"""FastAPI server for Home (127.0.0.1:8768)."""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any

import pymupdf
import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from .calendar_tasks import (
    complete_google_task,
    create_google_task,
    get_calendar_events,
    list_google_tasks,
    save_calendar_mcp_snapshot,
    set_calendar_ics_url,
)
from .companion import (
    HUB,
    build_annotated_figure_html,
    build_comparison_matrix_html,
    build_dependency_tree_html,
    build_equation_explorer_html,
    save_visual_to_vault,
)
from .config import (
    DEFAULT_CUSTOM_RULES,
    DEFAULT_VAULT_PATH,
    DEMO_VAULT_PATH,
    HomeSettings,
    StudioSettings,
    load_settings,
    save_settings,
)
from .ingest import ingest_paper
from .life import (
    get_body_summary,
    get_current_week_journal,
    import_latest_weekly_video,
    list_journal_days,
    list_weekly_journals,
    read_journal_day,
    resolve_journal_media_path,
    run_garmin_sync,
    run_photo_sync,
    save_journal_photo,
    save_weekly_video_upload,
    transcribe_weekly_video,
    update_weekly_journal,
    write_journal_day,
)
from .pdf_index import (
    crop_region_jpeg,
    index_paper_pdf,
    resolve_pointer,
    search_vault_fts,
)
from .fsrs import (
    accept_flashcard,
    create_flashcard,
    delete_flashcard,
    list_flashcards,
    review_flashcard,
)
from .plasticity import (
    compute_synaptic_pulse,
    enrich_graph_with_plasticity,
    grade_to_delta,
    reinforce_edge,
    reinforce_subgraph_for_nodes,
)
from .quiz_store import delete_quiz_result, list_quiz_history, record_quiz_result
from .synthesis import build_and_write_synthesis_matrix, list_synthesis_clusters
from .vault import (
    VaultCommitRequest,
    append_paper_figure_quote,
    append_paper_quote,
    delete_paper_completely,
    resolve_paper_asset,
    apply_vault_commit,
    build_knowledge_graph,
    build_transfer_quiz_context,
    create_markdown_note,
    get_note_backlinks,
    get_paper,
    link_paper_concept,
    list_paper_labs,
    list_papers,
    list_projects_and_chapters,
    preview_vault_commit,
    read_markdown_note,
    resolve_paper_pdf_path,
    resolve_vault_dirs,
    scan_paper_concepts,
    unlink_paper_concept,
    update_paper_stage,
    write_markdown_note,
)

app = FastAPI(title="Home API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:3000",
        "http://localhost:3000",
        "http://127.0.0.1:8765",
        "http://127.0.0.1:8768",
        "http://localhost:8768",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class UseDemoRequest(BaseModel):
    demo: bool = True


class CropRequest(BaseModel):
    page: int
    x: float
    y: float
    width: float
    height: float


class PaperQuoteRequest(BaseModel):
    quote: str
    page: int = Field(default=1, ge=1)
    note: str = ""


class PaperFigureQuoteRequest(BaseModel):
    image_jpeg: str
    page: int = Field(default=1, ge=1)
    note: str = ""


class RevealPathRequest(BaseModel):
    rel_path: str


class PaperStageRequest(BaseModel):
    stage: str


class PaperConceptLinkRequest(BaseModel):
    concept: str
    kind: str = "concept"
    create_note: bool = True


class QuizResultRequest(BaseModel):
    topic: str
    scope: str = "whole_graph"
    node_labels: list[str] = Field(default_factory=list)
    grade: str = ""
    strengths: list[str] = Field(default_factory=list)
    improvements: list[str] = Field(default_factory=list)
    summary: str = ""
    quiz_id: str | None = None


class FlashcardCreateRequest(BaseModel):
    front: str
    back: str
    source_slug: str = ""
    source_page: int | None = None
    concept_labels: list[str] = Field(default_factory=list)
    status: str = "active"
    origin: str = "manual"


class FlashcardAcceptRequest(BaseModel):
    front: str | None = None
    back: str | None = None
    concept_labels: list[str] | None = None


class FlashcardReviewRequest(BaseModel):
    rating: int = Field(..., ge=1, le=4)


class SynthesisRunRequest(BaseModel):
    cluster: str = ""
    paper_slugs: list[str] = Field(default_factory=list)
    include_to_read: bool = False


class CompanionPushRequest(BaseModel):
    action: str
    payload: dict[str, Any] = Field(default_factory=dict)


class CompanionInboxRequest(BaseModel):
    kind: str = "reply"
    page: int | None = None
    text: str = ""
    image_jpeg: str | None = None


@app.get("/api/health")
def health() -> dict[str, Any]:
    settings = load_settings()
    return {
        "ok": True,
        "vault_exists": Path(settings.vault_path).exists(),
        "vault_path": settings.vault_path,
    }


@app.get("/api/settings")
def get_settings() -> dict[str, Any]:
    settings = load_settings()
    return {
        "settings": settings.model_dump(),
        "default_rules": DEFAULT_CUSTOM_RULES,
    }


@app.put("/api/settings")
def update_settings(payload: HomeSettings) -> dict[str, Any]:
    saved = save_settings(payload)
    return {
        "settings": saved.model_dump(),
    }


@app.post("/api/settings/use-demo")
def use_demo_workspace(payload: UseDemoRequest) -> dict[str, Any]:
    settings = load_settings()
    settings.vault_path = str(DEMO_VAULT_PATH) if payload.demo else DEFAULT_VAULT_PATH
    saved = save_settings(settings)
    return {
        "ok": True,
        "demo": payload.demo,
        "settings": saved.model_dump(),
    }


@app.get("/api/papers")
def api_list_papers() -> dict[str, Any]:
    settings = load_settings()
    papers = list_papers(settings.vault_path)
    return {"papers": [p.model_dump() for p in papers]}


@app.get("/api/papers/{slug}")
def api_get_paper(slug: str) -> dict[str, Any]:
    settings = load_settings()
    paper = get_paper(settings.vault_path, slug)
    if not paper:
        raise HTTPException(status_code=404, detail="Paper not found")
    return {"paper": paper.model_dump()}


@app.get("/api/papers/{slug}/labs")
def api_list_paper_labs(slug: str) -> dict[str, Any]:
    settings = load_settings()
    labs = list_paper_labs(settings.vault_path, slug)
    return {"slug": slug, "labs": labs}


@app.post("/api/reveal")
def api_reveal_path(req: RevealPathRequest) -> dict[str, Any]:
    import subprocess as _sp
    from .vault import _assert_safe_path

    settings = load_settings()
    vault = Path(settings.vault_path).resolve()
    rel = (req.rel_path or "").strip().lstrip("/")
    if not rel or ".." in rel:
        raise HTTPException(status_code=400, detail="Invalid relative path")
    try:
        target = _assert_safe_path(vault, vault / rel)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    if not target.exists():
        raise HTTPException(status_code=404, detail=f"Path not found: {rel}")
    try:
        _sp.Popen(["open", "-R", str(target)])
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to open Finder: {exc}") from exc
    return {"ok": True, "rel_path": target.relative_to(vault).as_posix()}


@app.delete("/api/papers/{slug}")
def api_delete_paper(slug: str) -> dict[str, Any]:
    settings = load_settings()
    try:
        return delete_paper_completely(settings.vault_path, slug)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/papers/{slug}/figure-quote")
def api_append_paper_figure_quote(slug: str, req: PaperFigureQuoteRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        res = append_paper_figure_quote(
            settings.vault_path,
            slug=slug,
            image_jpeg_b64=req.image_jpeg,
            page=req.page,
            note=req.note,
        )
        try:
            import re as _re
            links = _re.findall(r"\[\[([^\]|#]+)", req.note or "")
            if links:
                graph = build_knowledge_graph(settings.vault_path)
                label_to_id = {
                    str(n.get("label") or "").lower(): str(n.get("id") or "")
                    for n in graph.get("nodes") or []
                }
                for raw_l in links:
                    nid = label_to_id.get(raw_l.strip().lower())
                    if nid:
                        reinforce_edge(f"paper:{slug}", nid, delta=0.08, reason="figure_quote_link", label=slug)
        except Exception:
            pass
        try:
            clean_note = (req.note or "").strip()
            if clean_note.lower().startswith("**question:**"):
                q_text = clean_note[len("**question:**") :].strip()
                if q_text:
                    paper_obj = get_paper(settings.vault_path, slug)
                    c_labels = list(paper_obj.concepts[:4]) if paper_obj else []
                    create_flashcard(
                        front=q_text,
                        back=f"> ![[{res.get('asset_name', '')}]] — *p. {req.page}*",
                        source_slug=slug,
                        concepts=c_labels,
                        status="proposed",
                    )
        except Exception:
            pass
        return res
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/papers/assets/{filename}")
def api_get_paper_asset(filename: str) -> Response:
    settings = load_settings()
    try:
        path = resolve_paper_asset(settings.vault_path, filename)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    suffix = path.suffix.lower()
    media_type = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".html": "text/html; charset=utf-8",
    }.get(suffix, "application/octet-stream")
    return Response(content=path.read_bytes(), media_type=media_type)


@app.post("/api/papers/{slug}/quote")
def api_append_paper_quote(slug: str, req: PaperQuoteRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        res = append_paper_quote(
            settings.vault_path,
            slug=slug,
            quote=req.quote,
            page=req.page,
            note=req.note,
        )
        # Reinforce any [[Target]] wikilinks mentioned in the quote's comment
        try:
            import re as _re
            links = _re.findall(r"\[\[([^\]|#]+)", req.note or "")
            if links:
                graph = build_knowledge_graph(settings.vault_path)
                label_to_id = {
                    str(n.get("label") or "").lower(): str(n.get("id") or "")
                    for n in graph.get("nodes") or []
                }
                for raw_l in links:
                    nid = label_to_id.get(raw_l.strip().lower())
                    if nid:
                        reinforce_edge(f"paper:{slug}", nid, delta=0.08, reason="quote_link", label=slug)
        except Exception:
            pass
        # Auto-propose a draft FSRS flashcard when saving a Question quote from PDF
        try:
            clean_note = (req.note or "").strip()
            if clean_note.lower().startswith("**question:**"):
                q_text = clean_note[len("**question:**") :].strip()
                if q_text:
                    paper_obj = get_paper(settings.vault_path, slug)
                    c_labels = list(paper_obj.concepts[:4]) if paper_obj else []
                    create_flashcard(
                        front=q_text,
                        back=f'> "{req.quote.strip()}" — *p. {req.page}*',
                        source_slug=slug,
                        source_page=req.page,
                        concept_labels=c_labels,
                        status="proposed",
                        origin="pdf_question",
                    )
        except Exception:
            pass
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.patch("/api/papers/{slug}/stage")
async def api_update_paper_stage(slug: str, req: PaperStageRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        res = update_paper_stage(settings.vault_path, slug=slug, stage=req.stage)
        companion_hub.set_stage(slug, res["stage"])
        await companion_hub.broadcast(slug, {"type": "stage_update", "stage": res["stage"]})
        if res["stage"] == "done":
            try:
                graph = build_knowledge_graph(settings.vault_path)
                reinforce_subgraph_for_nodes(
                    {f"paper:{slug}"},
                    graph.get("edges") or [],
                    delta=0.12,
                    reason="paper_done",
                    label=slug,
                )
            except Exception:
                pass
            # Automatically refresh Synthesis Matrix for this paper's primary linked project(s)
            try:
                paper_obj = get_paper(settings.vault_path, slug)
                if paper_obj and paper_obj.projects:
                    for proj in paper_obj.projects[:2]:
                        build_and_write_synthesis_matrix(settings.vault_path, cluster_name=proj)
            except Exception:
                pass
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/papers/{slug}/concept-scan")
def api_scan_paper_concepts(slug: str, limit: int = Query(default=12, ge=1, le=30)) -> dict[str, Any]:
    settings = load_settings()
    try:
        return scan_paper_concepts(settings.vault_path, slug=slug, limit=limit)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/papers/{slug}/concepts/link")
def api_link_paper_concept(slug: str, req: PaperConceptLinkRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        res = link_paper_concept(
            settings.vault_path,
            slug=slug,
            concept=req.concept,
            kind=req.kind,
            create_note=req.create_note,
        )
        target_prefix = "proj" if req.kind == "project" else "concept"
        reinforce_edge(
            f"paper:{slug}",
            f"{target_prefix}:{res['concept']}",
            delta=0.15,
            min_target=0.45,
            reason="concept_link",
            label=req.concept,
        )
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/papers/{slug}/concepts/link")
def api_unlink_paper_concept(
    slug: str,
    concept: str = Query(..., min_length=1),
    kind: str = Query(default="concept"),
) -> dict[str, Any]:
    settings = load_settings()
    try:
        return unlink_paper_concept(settings.vault_path, slug=slug, concept=concept, kind=kind)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/quiz/history")
def api_list_quiz_history() -> dict[str, Any]:
    return list_quiz_history()


@app.post("/api/quiz/results")
def api_record_quiz_result(req: QuizResultRequest) -> dict[str, Any]:
    res = record_quiz_result(
        topic=req.topic,
        scope=req.scope,
        node_labels=req.node_labels,
        grade=req.grade,
        strengths=req.strengths,
        improvements=req.improvements,
        summary=req.summary,
        quiz_id=req.quiz_id,
    )
    edges_updated = 0
    try:
        settings = load_settings()
        graph = build_knowledge_graph(settings.vault_path)
        delta = grade_to_delta(req.grade)
        wanted = {lbl.strip().lower() for lbl in (req.node_labels or []) if lbl.strip()}
        matched_ids: set[str] = set()
        for n in graph.get("nodes") or []:
            nid = str(n.get("id") or "")
            lbl = str(n.get("label") or "").strip().lower()
            slug_val = str(n.get("slug") or "").strip().lower()
            if lbl in wanted or (slug_val and slug_val in wanted) or nid.lower() in wanted:
                matched_ids.add(nid)
        if matched_ids:
            edges_updated = reinforce_subgraph_for_nodes(
                matched_ids,
                graph.get("edges") or [],
                delta=delta,
                grade=req.grade,
                reason="quiz_result",
                label=req.topic,
            )
    except Exception:
        pass
    return {**res, "edges_updated": edges_updated}


@app.delete("/api/quiz/results/{quiz_id}")
def api_delete_quiz_result(quiz_id: str) -> dict[str, Any]:
    return delete_quiz_result(quiz_id)


@app.get("/api/quiz/cards")
def api_list_flashcards() -> dict[str, Any]:
    return list_flashcards()


@app.post("/api/quiz/cards")
def api_create_flashcard(req: FlashcardCreateRequest) -> dict[str, Any]:
    try:
        return create_flashcard(
            front=req.front,
            back=req.back,
            source_slug=req.source_slug,
            source_page=req.source_page,
            concept_labels=req.concept_labels,
            status=req.status,
            origin=req.origin,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/quiz/cards/{card_id}/accept")
def api_accept_flashcard(card_id: str, req: FlashcardAcceptRequest) -> dict[str, Any]:
    try:
        return accept_flashcard(
            card_id,
            front=req.front,
            back=req.back,
            concept_labels=req.concept_labels,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/quiz/cards/{card_id}/review")
def api_review_flashcard(card_id: str, req: FlashcardReviewRequest) -> dict[str, Any]:
    try:
        res = review_flashcard(card_id, req.rating)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    # Fire Hebbian synaptic plasticity on linked paper & concept edges!
    edges_updated = 0
    try:
        settings = load_settings()
        graph = build_knowledge_graph(settings.vault_path)
        card = res.get("card") or {}
        delta = float(res.get("synapse_delta") or 0.0)
        matched_ids: set[str] = set()
        slug_val = str(card.get("source_slug") or "").strip()
        if slug_val:
            matched_ids.add(f"paper:{slug_val}")
        wanted = {str(lbl).strip().lower() for lbl in (card.get("concept_labels") or []) if str(lbl).strip()}
        for n in graph.get("nodes") or []:
            nid = str(n.get("id") or "")
            lbl = str(n.get("label") or "").strip().lower()
            if lbl in wanted or nid.lower() in wanted:
                matched_ids.add(nid)
        if matched_ids:
            edges_updated = reinforce_subgraph_for_nodes(
                matched_ids,
                graph.get("edges") or [],
                delta=delta,
                reason="fsrs_review",
                label=str(card.get("source_slug") or "FSRS"),
            )
    except Exception:
        pass
    return {**res, "edges_updated": edges_updated}


@app.delete("/api/quiz/cards/{card_id}")
def api_delete_flashcard(card_id: str) -> dict[str, Any]:
    return delete_flashcard(card_id)


@app.get("/api/synthesis/clusters")
def api_list_synthesis_clusters() -> dict[str, Any]:
    settings = load_settings()
    return {"clusters": list_synthesis_clusters(settings.vault_path)}


@app.post("/api/synthesis/run")
def api_run_synthesis(req: SynthesisRunRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        return build_and_write_synthesis_matrix(
            settings.vault_path,
            cluster_name=req.cluster,
            paper_slugs=req.paper_slugs or None,
            include_to_read=req.include_to_read,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.post("/api/papers/ingest")
async def api_ingest_paper(
    file: UploadFile | None = File(default=None),
    source: str | None = Form(default=None),
    title: str | None = Form(default=None),
    first_author: str | None = Form(default=None),
    year: int | None = Form(default=None),
    projects: str = Form(default="Dissertation"),
    why: str = Form(default=""),
) -> dict[str, Any]:
    settings = load_settings()
    vault_path = Path(settings.vault_path)
    pdf_bytes = await file.read() if file else None
    proj_list = [p.strip() for p in projects.split(",") if p.strip()]
    try:
        res = await ingest_paper(
            vault_path=vault_path,
            pdf_bytes=pdf_bytes,
            source_url_or_doi=source,
            title=title,
            first_author=first_author,
            year=year,
            projects=proj_list,
            why=why,
        )
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/papers/{slug}/prepare")
def api_prepare_paper(slug: str) -> dict[str, Any]:
    settings = load_settings()
    vault_path = Path(settings.vault_path)
    paper = get_paper(vault_path, slug)
    if not paper:
        raise HTTPException(status_code=404, detail="Paper not found")
    pdf_path = resolve_paper_pdf_path(vault_path, paper)
    if not pdf_path:
        return {"slug": slug, "has_pdf": False, "blocks": 0, "index_ms": 0.0}
    curated = resolve_vault_dirs(vault_path)["curated"] / f"{slug}.json"
    idx = index_paper_pdf(slug, pdf_path, curated)
    return {
        "slug": slug,
        "has_pdf": True,
        "page_count": idx.page_count,
        "blocks": len(idx.blocks),
        "curated_anchors": len(idx.curated_anchors),
        "index_ms": idx.index_ms,
    }


@app.get("/api/papers/{slug}/spatial")
def api_get_spatial(slug: str) -> dict[str, Any]:
    settings = load_settings()
    vault_path = Path(settings.vault_path)
    paper = get_paper(vault_path, slug)
    if not paper:
        raise HTTPException(status_code=404, detail="Paper not found")
    pdf_path = resolve_paper_pdf_path(vault_path, paper)
    if not pdf_path:
        return {"slug": slug, "page_count": 0, "blocks": [], "curated_anchors": []}
    curated = resolve_vault_dirs(vault_path)["curated"] / f"{slug}.json"
    idx = index_paper_pdf(slug, pdf_path, curated)
    return idx.model_dump()


@app.get("/api/papers/{slug}/pdf")
def api_get_pdf(slug: str) -> FileResponse:
    settings = load_settings()
    vault_path = Path(settings.vault_path)
    paper = get_paper(vault_path, slug)
    if not paper:
        raise HTTPException(status_code=404, detail="Paper not found")
    pdf_path = resolve_paper_pdf_path(vault_path, paper)
    if not pdf_path:
        raise HTTPException(status_code=404, detail="PDF file not found")
    return FileResponse(
        path=str(pdf_path),
        media_type="application/pdf",
        filename=pdf_path.name,
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/papers/{slug}/export-pdf")
def api_export_annotated_pdf(slug: str) -> Response:
    settings = load_settings()
    vault_path = Path(settings.vault_path)
    paper = get_paper(vault_path, slug)
    if not paper:
        raise HTTPException(status_code=404, detail="Paper not found")
    pdf_path = resolve_paper_pdf_path(vault_path, paper)
    if not pdf_path:
        raise HTTPException(status_code=404, detail="PDF file not found")

    pointers = HUB.get_state(slug).get("pointers", [])
    doc = pymupdf.open(str(pdf_path))
    try:
        for ptr in pointers:
            page_num = int(ptr.get("page") or 1)
            if not (1 <= page_num <= len(doc)):
                continue
            pg = doc[page_num - 1]
            pw = float(pg.rect.width) or 1.0
            ph = float(pg.rect.height) or 1.0
            raw_rects = ptr.get("rects") or ([ptr["box"]] if ptr.get("box") else [])
            pm_rects = []
            for r in raw_rects:
                x0 = max(0.0, min(1.0, float(r.get("x", 0.0)))) * pw
                y0 = max(0.0, min(1.0, float(r.get("y", 0.0)))) * ph
                x1 = max(0.0, min(1.0, float(r.get("x", 0.0)) + float(r.get("width", 0.0)))) * pw
                y1 = max(0.0, min(1.0, float(r.get("y", 0.0)) + float(r.get("height", 0.0)))) * ph
                if x1 > x0 and y1 > y0:
                    pm_rects.append(pymupdf.Rect(x0, y0, x1, y1))
            if pm_rects:
                annot = pg.add_highlight_annot(pm_rects)
                annot.update()
                anchor_pt = pymupdf.Point(pm_rects[0].x0, max(12.0, pm_rects[0].y0))
            else:
                anchor_pt = pymupdf.Point(36.0, 36.0)
            pin_id = ptr.get("pin_id") or "Q"
            note_body = str(ptr.get("question") or ptr.get("matched_text") or "").strip()
            if note_body:
                note_annot = pg.add_text_annot(anchor_pt, f"[{pin_id}] {note_body}")
                note_annot.update()
        out_bytes = doc.tobytes(deflate=True)
    finally:
        doc.close()

    return Response(
        content=out_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{slug}-annotated.pdf"'},
    )


@app.post("/api/papers/{slug}/crop")
def api_crop_pdf(slug: str, req: CropRequest) -> Response:
    settings = load_settings()
    vault_path = Path(settings.vault_path)
    paper = get_paper(vault_path, slug)
    if not paper:
        raise HTTPException(status_code=404, detail="Paper not found")
    pdf_path = resolve_paper_pdf_path(vault_path, paper)
    if not pdf_path:
        raise HTTPException(status_code=404, detail="PDF file not found")
    jpeg = crop_region_jpeg(
        pdf_path,
        page=req.page,
        box={"x": req.x, "y": req.y, "width": req.width, "height": req.height},
    )
    return Response(content=jpeg, media_type="image/jpeg")


@app.get("/api/covers/{slug}")
def api_get_cover(slug: str) -> FileResponse:
    settings = load_settings()
    covers_dir = Path(settings.vault_path) / ".obsidian" / "plugins" / "chronicle" / "covers"
    manifest_path = covers_dir / "manifest.json"
    if manifest_path.exists():
        try:
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
            entry = data.get(slug)
            fname = entry.get("file") if isinstance(entry, dict) else entry
            if fname and (covers_dir / fname).exists():
                return FileResponse(str(covers_dir / fname))
        except Exception:
            pass
    for ext in (".png", ".jpg", ".jpeg"):
        cand = covers_dir / f"{slug}{ext}"
        if cand.exists():
            return FileResponse(str(cand))
    raise HTTPException(status_code=404, detail="Cover not found")


@app.get("/api/projects")
def api_list_projects() -> dict[str, Any]:
    settings = load_settings()
    projects = list_projects_and_chapters(settings.vault_path)
    return {"projects": [p.model_dump() for p in projects]}


@app.get("/api/graph")
def api_graph() -> dict[str, Any]:
    settings = load_settings()
    graph = build_knowledge_graph(settings.vault_path)
    quiz_hist = list_quiz_history()
    cards_data = list_flashcards()
    enriched = enrich_graph_with_plasticity(
        graph,
        node_grades=quiz_hist.get("node_grades"),
        due_by_label=cards_data.get("due_by_label"),
    )
    papers = list_papers(settings.vault_path)
    pulse = compute_synaptic_pulse(
        enriched,
        papers,
        due_cards=int(cards_data.get("due_count", 0)),
    )
    return {**enriched, "pulse": pulse}


@app.get("/api/pulse")
def api_pulse() -> dict[str, Any]:
    settings = load_settings()
    graph = build_knowledge_graph(settings.vault_path)
    quiz_hist = list_quiz_history()
    cards_data = list_flashcards()
    enriched = enrich_graph_with_plasticity(
        graph,
        node_grades=quiz_hist.get("node_grades"),
        due_by_label=cards_data.get("due_by_label"),
    )
    papers = list_papers(settings.vault_path)
    return compute_synaptic_pulse(
        enriched,
        papers,
        due_cards=int(cards_data.get("due_count", 0)),
    )


@app.get("/api/graph/transfer-context")
def api_transfer_context(
    topic: str = Query(default=""),
    limit: int = Query(default=3, ge=1, le=10),
) -> dict[str, Any]:
    settings = load_settings()
    return build_transfer_quiz_context(settings.vault_path, topic=topic, limit=limit)


class NoteWriteRequest(BaseModel):
    path: str
    content: str


class NoteCreateRequest(BaseModel):
    folder: str
    title: str
    content: str = ""


@app.get("/api/notes/backlinks")
def api_note_backlinks(path: str = Query(..., min_length=1)) -> dict[str, Any]:
    settings = load_settings()
    try:
        return get_note_backlinks(settings.vault_path, path)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/notes")
def api_read_note(path: str = Query(..., min_length=1)) -> dict[str, Any]:
    settings = load_settings()
    try:
        return read_markdown_note(settings.vault_path, path)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.put("/api/notes")
def api_write_note(req: NoteWriteRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        return write_markdown_note(settings.vault_path, req.path, req.content)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.post("/api/notes/create")
def api_create_note(req: NoteCreateRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        return create_markdown_note(settings.vault_path, req.folder, req.title, req.content)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/api/search")
def api_search(q: str = Query(..., min_length=1), scope: str = "all") -> dict[str, Any]:
    settings = load_settings()
    return {"hits": search_vault_fts(settings.vault_path, q, scope=scope)}


@app.websocket("/ws/companion/{slug}")
async def ws_companion(websocket: WebSocket, slug: str) -> None:
    await HUB.connect(slug, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        HUB.disconnect(slug, websocket)
    except Exception:
        HUB.disconnect(slug, websocket)


@app.get("/api/companion/{slug}/state")
def api_companion_state(slug: str) -> dict[str, Any]:
    state = HUB.get_state(slug)
    return {"slug": slug, "clients": HUB.client_count(slug), **state}


@app.post("/api/companion/{slug}/push")
async def api_companion_push(slug: str, req: CompanionPushRequest) -> dict[str, Any]:
    settings = load_settings()
    vault_path = Path(settings.vault_path)
    action = req.action
    p = req.payload

    if action == "point_to_pdf":
        paper = get_paper(vault_path, slug)
        pdf_path = resolve_paper_pdf_path(vault_path, paper) if paper else None
        if not pdf_path:
            raise HTTPException(status_code=404, detail="PDF not found for paper")
        resolved = resolve_pointer(
            slug=slug,
            pdf_path=pdf_path,
            block_id=p.get("block_id"),
            quote=p.get("quote"),
            page_hint=p.get("page"),
        )
        if not resolved:
            raise HTTPException(status_code=404, detail="Passage not found in PDF")
        ptr = HUB.add_pointer(
            slug,
            {
                "page": resolved.page,
                "box": resolved.box.model_dump(),
                "rects": [r.model_dump() for r in resolved.rects],
                "matched_text": resolved.matched_text[:280],
                "block_id": resolved.block_id,
                "question": str(p.get("question") or ""),
                "pin_type": str(p.get("pin_type") or "question"),
            },
        )
        await HUB.broadcast(slug, {"type": "pdf_pointer", **ptr})
        return {"ok": True, "pointer": ptr}

    if action == "add_user_highlight":
        page = max(1, int(p.get("page") or 1))
        box = dict(p.get("box") or {"x": 0.08, "y": 0.1, "width": 0.84, "height": 0.06})
        raw_rects = p.get("rects")
        rects = (
            [dict(r) for r in raw_rects if isinstance(r, dict)]
            if isinstance(raw_rects, list) and raw_rects
            else [box]
        )
        text = str(p.get("text") or "").strip()
        note = str(p.get("note") or "").strip()
        ptr = HUB.add_pointer(
            slug,
            {
                "page": page,
                "box": box,
                "rects": rects or [box],
                "matched_text": text[:280],
                "block_id": None,
                "question": note or f"Highlighted passage (p.{page})",
                "pin_type": "highlight",
            },
        )
        await HUB.broadcast(slug, {"type": "pdf_pointer", **ptr})
        return {"ok": True, "pointer": ptr}

    if action == "render_visual":
        item = HUB.add_visual(
            slug=slug,
            title=str(p.get("title") or "Interactive Visual"),
            html=str(p.get("html") or ""),
            caption=str(p.get("caption") or ""),
            linked_page=p.get("linked_page"),
            linked_block_id=p.get("linked_block_id"),
        )
        ev = {"type": "visual_item", **item.model_dump()}
        await HUB.broadcast(slug, ev)
        return {"ok": True, "visual": item.model_dump()}

    if action == "render_dependency_tree":
        title = str(p.get("title") or "Dependency Tree")
        caption = str(p.get("caption") or "")
        nodes = list(p.get("nodes") or [])
        edges = list(p.get("edges") or [])
        html = build_dependency_tree_html(
            title=title,
            caption=caption,
            nodes=nodes,
            edges=edges,
        )
        item = HUB.add_visual(
            slug=slug,
            title=title,
            html=html,
            caption=caption,
            linked_page=p.get("linked_page"),
            linked_block_id=p.get("linked_block_id"),
        )
        ev = {"type": "visual_item", **item.model_dump()}
        await HUB.broadcast(slug, ev)
        return {"ok": True, "visual": item.model_dump()}

    if action == "render_comparison_matrix":
        title = str(p.get("title") or "Comparison Matrix")
        caption = str(p.get("caption") or "")
        columns = list(p.get("columns") or [])
        rows = list(p.get("rows") or [])
        html = build_comparison_matrix_html(
            title=title,
            caption=caption,
            columns=columns,
            rows=rows,
        )
        item = HUB.add_visual(
            slug=slug,
            title=title,
            html=html,
            caption=caption,
            linked_page=p.get("linked_page"),
            linked_block_id=p.get("linked_block_id"),
        )
        ev = {"type": "visual_item", **item.model_dump()}
        await HUB.broadcast(slug, ev)
        return {"ok": True, "visual": item.model_dump()}

    if action == "render_equation_explorer":
        title = str(p.get("title") or "Equation Explorer")
        caption = str(p.get("caption") or "")
        equation_text = str(p.get("equation_text") or "")
        terms = list(p.get("terms") or [])
        intuition = str(p.get("intuition") or "")
        html = build_equation_explorer_html(
            title=title,
            caption=caption,
            equation_text=equation_text,
            terms=terms,
            intuition=intuition,
        )
        item = HUB.add_visual(
            slug=slug,
            title=title,
            html=html,
            caption=caption,
            linked_page=p.get("linked_page"),
            linked_block_id=p.get("linked_block_id"),
        )
        ev = {"type": "visual_item", **item.model_dump()}
        await HUB.broadcast(slug, ev)
        return {"ok": True, "visual": item.model_dump()}

    if action == "message":
        msg = HUB.add_message(
            slug=slug,
            role=str(p.get("role") or "assistant"),
            text=str(p.get("text") or ""),
            pointer_id=p.get("pointer_id"),
            visual_id=p.get("visual_id"),
        )
        await HUB.broadcast(slug, {"type": "companion_message", **msg})
        return {"ok": True, "message": msg}

    if action == "propose_embedding":
        emb = HUB.add_embedding(
            slug,
            {
                "target_note": str(p.get("target_note") or "Dissertation"),
                "section_hint": str(p.get("section_hint") or "Embedded Paper Insights"),
                "insight": str(p.get("insight") or ""),
                "concept_links": list(p.get("concept_links") or []),
            },
        )
        await HUB.broadcast(slug, {"type": "embedding_proposal", **emb})
        return {"ok": True, "embedding": emb}

    if action == "stage_summary_point":
        pt = HUB.add_summary_point(slug, str(p.get("point") or "").strip())
        await HUB.broadcast(slug, {"type": "summary_point", "point": pt})
        return {"ok": True, "point": pt}

    if action == "set_stage":
        try:
            stage = HUB.set_stage(slug, str(p.get("stage") or ""))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        await HUB.broadcast(slug, {"type": "stage_update", "stage": stage})
        return {"ok": True, "stage": stage}

    if action == "annotate_figure":
        paper = get_paper(vault_path, slug)
        pdf_path = resolve_paper_pdf_path(vault_path, paper) if paper else None
        if not pdf_path:
            raise HTTPException(status_code=404, detail="PDF not found for paper")
        page = int(p.get("page") or 1)
        box = dict(p.get("box") or {"x": 0.05, "y": 0.05, "width": 0.9, "height": 0.45})
        title = str(p.get("title") or "Annotated Figure")
        caption = str(p.get("caption") or "")
        callouts = list(p.get("callouts") or [])
        jpeg = crop_region_jpeg(pdf_path, page=page, box=box, dpi=180)
        b64 = base64.b64encode(jpeg).decode("ascii")
        html = build_annotated_figure_html(b64, title=title, caption=caption, callouts=callouts)
        item = HUB.add_visual(
            slug=slug,
            title=title,
            html=html,
            caption=caption,
            linked_page=page,
        )
        ev = {"type": "visual_item", **item.model_dump()}
        await HUB.broadcast(slug, ev)
        return {"ok": True, "visual": item.model_dump()}

    if action == "clear":
        HUB.clear_state(slug)
        await HUB.broadcast(slug, {"type": "companion_sync", "state": HUB.get_state(slug, hydrate_saved=False)})
        return {"ok": True}

    raise HTTPException(status_code=400, detail=f"Unsupported action: {action}")


@app.post("/api/companion/{slug}/inbox")
async def api_companion_inbox_post(slug: str, req: CompanionInboxRequest) -> dict[str, Any]:
    item = HUB.add_inbox_item(
        slug=slug,
        kind=req.kind,
        text=req.text,
        page=req.page,
        image_jpeg_b64=req.image_jpeg,
    )
    return {"ok": True, "item": item.model_dump()}


@app.get("/api/companion/{slug}/inbox")
def api_companion_inbox_get(slug: str) -> dict[str, Any]:
    state = HUB.get_state(slug)
    return {"slug": slug, "inbox": state.get("inbox", [])}


@app.post("/api/companion/{slug}/visuals/{visual_id}/save")
def api_save_visual(slug: str, visual_id: str) -> dict[str, Any]:
    settings = load_settings()
    state = HUB.get_state(slug)
    visual = next((v for v in state.get("visuals", []) if v.get("visual_id") == visual_id), None)
    if not visual:
        raise HTTPException(status_code=404, detail="Visual not found")
    rel_path = save_visual_to_vault(settings.vault_path, slug, visual)
    return {"ok": True, "rel_path": rel_path}


@app.post("/api/vault/preview")
def api_vault_preview(req: VaultCommitRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        return preview_vault_commit(settings.vault_path, req).model_dump()
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/vault/commit")
def api_vault_commit(req: VaultCommitRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        return apply_vault_commit(settings.vault_path, req).model_dump()
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Life OS Modules: Journal, Weekly Video, Body Telemetry, Tasks & Calendar
# ---------------------------------------------------------------------------


class JournalDayWriteRequest(BaseModel):
    highlight: str = ""
    grateful: str = ""
    tomorrow: str = ""
    notes: str = ""


class WeeklyJournalWriteRequest(BaseModel):
    goals: list[str] = Field(default_factory=list)
    keep_in_mind: list[str] = Field(default_factory=list)
    look_back: str = ""
    start: str | None = None
    end: str | None = None


class BodySyncRequest(BaseModel):
    days: int = Field(default=2, ge=1, le=90)


class TaskCreateRequest(BaseModel):
    list: str = ""
    list_name: str = ""
    title: str
    due: str | None = None
    notes: str = ""


class TaskDoneRequest(BaseModel):
    list: str = ""
    list_name: str = ""


class CalendarIcsRequest(BaseModel):
    url: str = ""


class CalendarSnapshotRequest(BaseModel):
    events: list[dict[str, Any]] = Field(default_factory=list)


@app.get("/api/journal/days")
def api_journal_days(month: str | None = Query(default=None)) -> dict[str, Any]:
    settings = load_settings()
    try:
        return list_journal_days(settings.vault_path, month=month)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/journal/day/{iso_date}")
def api_journal_day_get(iso_date: str) -> dict[str, Any]:
    settings = load_settings()
    try:
        return read_journal_day(settings.vault_path, iso_date)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.put("/api/journal/day/{iso_date}")
def api_journal_day_put(iso_date: str, req: JournalDayWriteRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        return write_journal_day(
            settings.vault_path,
            iso_date,
            highlight=req.highlight,
            grateful=req.grateful,
            tomorrow=req.tomorrow,
            notes=req.notes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.post("/api/journal/day/{iso_date}/photo")
async def api_journal_day_photo(iso_date: str, file: UploadFile = File(...)) -> dict[str, Any]:
    settings = load_settings()
    raw = await file.read()
    try:
        return save_journal_photo(
            settings.vault_path,
            iso_date,
            filename=file.filename or "photo.jpg",
            raw_bytes=raw,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.post("/api/journal/sync-photos")
def api_journal_sync_photos() -> dict[str, Any]:
    settings = load_settings()
    return run_photo_sync(settings.vault_path)


@app.get("/api/journal/media/{rel_path:path}")
def api_journal_media(rel_path: str) -> FileResponse:
    settings = load_settings()
    try:
        resolved, media_type = resolve_journal_media_path(settings.vault_path, rel_path)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return FileResponse(path=str(resolved), media_type=media_type, filename=resolved.name)


@app.get("/api/journal/weeks")
def api_journal_weeks(limit: int = Query(default=12, ge=1, le=52)) -> dict[str, Any]:
    settings = load_settings()
    return {"weeks": list_weekly_journals(settings.vault_path, limit=limit)}


@app.get("/api/journal/week/current")
def api_journal_week_current() -> dict[str, Any]:
    settings = load_settings()
    return get_current_week_journal(settings.vault_path)


@app.put("/api/journal/week/{week_id}")
def api_journal_week_put(week_id: str, req: WeeklyJournalWriteRequest) -> dict[str, Any]:
    settings = load_settings()
    try:
        return update_weekly_journal(
            settings.vault_path,
            week_id,
            goals=req.goals,
            keep_in_mind=req.keep_in_mind,
            look_back=req.look_back,
            start=req.start,
            end=req.end,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.post("/api/journal/week/{week_id}/video/upload")
async def api_journal_week_video_upload(week_id: str, file: UploadFile = File(...)) -> dict[str, Any]:
    settings = load_settings()
    raw = await file.read()
    try:
        return save_weekly_video_upload(
            settings.vault_path,
            week_id,
            raw_bytes=raw,
            filename=file.filename or "weekly.mp4",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.post("/api/journal/week/{week_id}/video/import-latest")
def api_journal_week_video_import(week_id: str) -> dict[str, Any]:
    settings = load_settings()
    try:
        return import_latest_weekly_video(settings.vault_path, week_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.post("/api/journal/week/{week_id}/video/transcribe")
def api_journal_week_video_transcribe(week_id: str) -> dict[str, Any]:
    settings = load_settings()
    try:
        return transcribe_weekly_video(settings.vault_path, week_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@app.get("/api/body/summary")
def api_body_summary(days: int = Query(default=14, ge=1, le=90)) -> dict[str, Any]:
    settings = load_settings()
    return get_body_summary(settings.vault_path, days=days)


@app.post("/api/body/sync")
def api_body_sync(
    days: int = Query(default=2, ge=1, le=90),
    req: BodySyncRequest | None = None,
) -> dict[str, Any]:
    settings = load_settings()
    effective_days = req.days if req is not None else days
    return run_garmin_sync(settings.vault_path, days=effective_days)


@app.get("/api/tasks")
def api_tasks_list() -> dict[str, Any]:
    return list_google_tasks()


@app.post("/api/tasks")
def api_tasks_create(req: TaskCreateRequest) -> dict[str, Any]:
    list_name = (req.list or req.list_name or "").strip()
    try:
        return create_google_task(
            list_name=list_name,
            title=req.title,
            due=req.due,
            notes=req.notes or None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/api/tasks/{task_id}/done")
def api_tasks_done(
    task_id: str,
    list: str = Query(default=""),
    req: TaskDoneRequest | None = None,
) -> dict[str, Any]:
    list_name = (
        list
        or (req.list if req else "")
        or (req.list_name if req else "")
    ).strip()
    try:
        return complete_google_task(list_name=list_name, task_id=task_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/calendar/events")
def api_calendar_events(
    days: int = Query(default=7, ge=1, le=60),
    refresh: bool = Query(default=False),
) -> dict[str, Any]:
    return get_calendar_events(days=days, force_refresh=refresh)


@app.put("/api/calendar/ics")
def api_calendar_set_ics(req: CalendarIcsRequest) -> dict[str, Any]:
    return set_calendar_ics_url(req.url)


@app.post("/api/calendar/sync-snapshot")
def api_calendar_sync_snapshot(req: CalendarSnapshotRequest) -> dict[str, Any]:
    return save_calendar_mcp_snapshot(req.events)


def run() -> None:
    uvicorn.run("home_app.server:app", host="127.0.0.1", port=8768, reload=False)


if __name__ == "__main__":
    run()
