"""Fast PyMuPDF spatial block indexer, SQLite FTS5 vault search, pointer resolver, and figure cropper."""

from __future__ import annotations

import hashlib
import io
import json
import re
import sqlite3
import time
from pathlib import Path
from typing import Any

import pymupdf
from PIL import Image
from pydantic import BaseModel, Field

from .config import CACHE_DIR
from .vault import list_papers, list_projects_and_chapters


def sha256_file(path: Path) -> str:
    """Compute SHA-256 hex digest of a file."""
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def normalize_for_match(text: str) -> str:
    """Normalize text for fuzzy substring matching against PDF blocks."""
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", text.lower())).strip()


class RectNorm(BaseModel):
    x: float
    y: float
    width: float
    height: float


class SpatialBlock(BaseModel):
    block_id: str
    page: int
    kind: str
    text: str
    box: RectNorm
    rects: list[RectNorm] = Field(default_factory=list)
    curated_id: str | None = None


class SpatialPaperIndex(BaseModel):
    slug: str
    pdf_sha256: str
    page_count: int
    index_ms: float
    blocks: list[SpatialBlock]
    curated_anchors: list[dict[str, Any]] = Field(default_factory=list)


class ResolvedPointer(BaseModel):
    page: int
    box: RectNorm
    rects: list[RectNorm]
    matched_text: str
    block_id: str | None = None


def _get_conn() -> sqlite3.Connection:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    db_path = CACHE_DIR / "index.db"
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS papers_meta (
            slug TEXT PRIMARY KEY,
            pdf_sha256 TEXT NOT NULL,
            page_count INTEGER NOT NULL,
            indexed_at REAL NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS pdf_blocks (
            slug TEXT NOT NULL,
            block_id TEXT NOT NULL,
            page INTEGER NOT NULL,
            kind TEXT NOT NULL,
            text TEXT NOT NULL,
            box_json TEXT NOT NULL,
            rects_json TEXT NOT NULL,
            curated_id TEXT,
            PRIMARY KEY (slug, block_id)
        )
        """
    )
    conn.execute(
        """
        CREATE VIRTUAL TABLE IF NOT EXISTS pdf_blocks_fts USING fts5(
            slug UNINDEXED,
            block_id UNINDEXED,
            page UNINDEXED,
            text
        )
        """
    )
    conn.execute(
        """
        CREATE VIRTUAL TABLE IF NOT EXISTS vault_fts USING fts5(
            doc_type,
            slug,
            title,
            body
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS vault_fts_paths (
            doc_type TEXT NOT NULL,
            slug TEXT NOT NULL,
            rel_path TEXT NOT NULL,
            PRIMARY KEY (doc_type, slug)
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS fts_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
        """
    )
    fts_cnt = conn.execute("SELECT COUNT(*) FROM pdf_blocks_fts").fetchone()[0]
    if fts_cnt == 0:
        blk_cnt = conn.execute("SELECT COUNT(*) FROM pdf_blocks").fetchone()[0]
        if blk_cnt > 0:
            conn.execute(
                "INSERT INTO pdf_blocks_fts (slug, block_id, page, text) "
                "SELECT slug, block_id, page, text FROM pdf_blocks"
            )
    conn.commit()
    return conn


def _classify_block(text: str, avg_size: float) -> str:
    stripped = text.strip()
    if re.match(r"^(Fig\.|Figure|Extended Data Fig\.)\s*\d+", stripped, re.I):
        return "figure_caption"
    if re.match(r"^(Table|Extended Data Table)\s*\d+", stripped, re.I):
        return "table_caption"
    if len(stripped) < 120 and (avg_size >= 11.5 or re.match(r"^(\d+\.?\d*\s+)?[A-Z][A-Za-z0-9\s\-:]{3,70}$", stripped)):
        return "heading"
    if re.search(r"[=∑∫≤≥∈∀∃]|\\frac|\(\d+\)\s*$", stripped) and len(stripped) < 260:
        return "equation"
    return "paragraph"


def _norm_rect(r: pymupdf.Rect, pw: float, ph: float) -> RectNorm:
    x0 = max(0.0, min(1.0, r.x0 / pw))
    y0 = max(0.0, min(1.0, r.y0 / ph))
    x1 = max(x0, min(1.0, r.x1 / pw))
    y1 = max(y0, min(1.0, r.y1 / ph))
    return RectNorm(
        x=round(x0, 4),
        y=round(y0, 4),
        width=round(x1 - x0, 4),
        height=round(y1 - y0, 4),
    )


def _load_curated_anchors(curated_json_path: Path | None) -> list[dict[str, Any]]:
    if not curated_json_path or not curated_json_path.exists():
        return []
    try:
        raw = json.loads(curated_json_path.read_text(encoding="utf-8"))
        if not isinstance(raw, list):
            return []
        anchors: list[dict[str, Any]] = []
        for idx, rec in enumerate(raw):
            prov = rec.get("provenance") or {}
            fields = prov.get("fields") or {}
            summary_field = fields.get("summary") or next(iter(fields.values()), None)
            if not summary_field:
                continue
            anchors.append(
                {
                    "curated_id": str(prov.get("id") or f"cur-{idx}"),
                    "record_type": rec.get("record_type") or "claim",
                    "canonical_concept": rec.get("canonical_concept") or "",
                    "summary": rec.get("summary") or "",
                    "dissertation_hook": rec.get("dissertation_hook") or "",
                    "page": int(summary_field.get("page_number") or prov.get("page_number") or 1),
                    "box": summary_field.get("box"),
                    "rects": summary_field.get("rects") or [],
                    "target_text": summary_field.get("target_text") or "",
                }
            )
        return anchors
    except Exception:
        return []


def index_paper_pdf(
    slug: str, pdf_path: Path, curated_json_path: Path | None = None
) -> SpatialPaperIndex:
    t0 = time.perf_counter()
    pdf_sha = sha256_file(pdf_path)
    conn = _get_conn()
    curated_anchors = _load_curated_anchors(curated_json_path)

    row = conn.execute(
        "SELECT pdf_sha256, page_count FROM papers_meta WHERE slug = ?", (slug,)
    ).fetchone()
    if row and row[0] == pdf_sha:
        rows = conn.execute(
            "SELECT block_id, page, kind, text, box_json, rects_json, curated_id "
            "FROM pdf_blocks WHERE slug = ? ORDER BY page, rowid",
            (slug,),
        ).fetchall()
        has_fts = conn.execute(
            "SELECT 1 FROM pdf_blocks_fts WHERE slug = ? LIMIT 1", (slug,)
        ).fetchone()
        if not has_fts and rows:
            with conn:
                conn.executemany(
                    "INSERT INTO pdf_blocks_fts (slug, block_id, page, text) VALUES (?, ?, ?, ?)",
                    [(slug, r[0], r[1], r[3]) for r in rows],
                )
        blocks = [
            SpatialBlock(
                block_id=r[0],
                page=r[1],
                kind=r[2],
                text=r[3],
                box=RectNorm(**json.loads(r[4])),
                rects=[RectNorm(**x) for x in json.loads(r[5])],
                curated_id=r[6],
            )
            for r in rows
        ]
        elapsed = round((time.perf_counter() - t0) * 1000, 1)
        return SpatialPaperIndex(
            slug=slug,
            pdf_sha256=pdf_sha,
            page_count=row[1],
            index_ms=elapsed,
            blocks=blocks,
            curated_anchors=curated_anchors,
        )

    doc = pymupdf.open(str(pdf_path))
    blocks: list[SpatialBlock] = []
    try:
        page_count = len(doc)
        for p_idx in range(page_count):
            page = doc[p_idx]
            pw = float(page.rect.width) or 1.0
            ph = float(page.rect.height) or 1.0
            d = page.get_text("dict")
            b_num = 0
            for b in d.get("blocks", []):
                if b.get("type") != 0:
                    continue
                lines = b.get("lines") or []
                line_texts: list[str] = []
                line_rects: list[RectNorm] = []
                sizes: list[float] = []
                for ln in lines:
                    spans = ln.get("spans") or []
                    txt = "".join(sp.get("text", "") for sp in spans).strip()
                    if not txt:
                        continue
                    line_texts.append(txt)
                    line_rects.append(_norm_rect(pymupdf.Rect(ln["bbox"]), pw, ph))
                    for sp in spans:
                        if sp.get("size"):
                            sizes.append(float(sp["size"]))
                full_text = re.sub(r"\s+", " ", " ".join(line_texts)).strip()
                if len(full_text) < 4:
                    continue
                b_num += 1
                avg_size = sum(sizes) / len(sizes) if sizes else 10.0
                kind = _classify_block(full_text, avg_size)
                box = _norm_rect(pymupdf.Rect(b["bbox"]), pw, ph)
                blocks.append(
                    SpatialBlock(
                        block_id=f"P{p_idx + 1}-B{b_num}",
                        page=p_idx + 1,
                        kind=kind,
                        text=full_text,
                        box=box,
                        rects=line_rects or [box],
                    )
                )
    finally:
        doc.close()

    with conn:
        conn.execute("DELETE FROM pdf_blocks WHERE slug = ?", (slug,))
        conn.execute("DELETE FROM pdf_blocks_fts WHERE slug = ?", (slug,))
        conn.execute(
            "INSERT OR REPLACE INTO papers_meta (slug, pdf_sha256, page_count, indexed_at) VALUES (?, ?, ?, ?)",
            (slug, pdf_sha, page_count, time.time()),
        )
        conn.executemany(
            "INSERT INTO pdf_blocks (slug, block_id, page, kind, text, box_json, rects_json, curated_id) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (
                    slug,
                    bl.block_id,
                    bl.page,
                    bl.kind,
                    bl.text,
                    bl.box.model_dump_json(),
                    json.dumps([r.model_dump() for r in bl.rects]),
                    bl.curated_id,
                )
                for bl in blocks
            ],
        )
        conn.executemany(
            "INSERT INTO pdf_blocks_fts (slug, block_id, page, text) VALUES (?, ?, ?, ?)",
            [(slug, bl.block_id, bl.page, bl.text) for bl in blocks],
        )

    elapsed = round((time.perf_counter() - t0) * 1000, 1)
    return SpatialPaperIndex(
        slug=slug,
        pdf_sha256=pdf_sha,
        page_count=page_count,
        index_ms=elapsed,
        blocks=blocks,
        curated_anchors=curated_anchors,
    )


def resolve_pointer(
    slug: str,
    pdf_path: Path,
    block_id: str | None = None,
    quote: str | None = None,
    page_hint: int | None = None,
) -> ResolvedPointer | None:
    conn = _get_conn()
    if block_id:
        row = conn.execute(
            "SELECT page, text, box_json, rects_json FROM pdf_blocks WHERE slug = ? AND block_id = ?",
            (slug, block_id.strip()),
        ).fetchone()
        if row:
            return ResolvedPointer(
                page=row[0],
                matched_text=row[1],
                box=RectNorm(**json.loads(row[2])),
                rects=[RectNorm(**r) for r in json.loads(row[3])],
                block_id=block_id.strip(),
            )

    if quote:
        needle = normalize_for_match(quote)
        rows = conn.execute(
            "SELECT block_id, page, text, box_json, rects_json FROM pdf_blocks WHERE slug = ?",
            (slug,),
        ).fetchall()
        # Prefer page_hint first if supplied
        if page_hint:
            rows.sort(key=lambda r: (0 if r[1] == page_hint else 1, r[1]))

        if len(needle) >= 8:
            for b_id, pg, txt, b_json, r_json in rows:
                if needle[:40] in normalize_for_match(txt):
                    return ResolvedPointer(
                        page=pg,
                        matched_text=txt,
                        box=RectNorm(**json.loads(b_json)),
                        rects=[RectNorm(**r) for r in json.loads(r_json)],
                        block_id=b_id,
                    )

        # Fallback: PyMuPDF page.search_for()
        doc = pymupdf.open(str(pdf_path))
        try:
            indices = list(range(len(doc)))
            if page_hint and 1 <= page_hint <= len(doc):
                indices = [page_hint - 1] + [i for i in indices if i != page_hint - 1]
            snippet = " ".join(quote.strip().split()[:10])
            for p_idx in indices:
                page = doc[p_idx]
                hits = page.search_for(snippet)
                if hits:
                    pw = float(page.rect.width) or 1.0
                    ph = float(page.rect.height) or 1.0
                    rects = [_norm_rect(h, pw, ph) for h in hits[:8]]
                    x0 = min(r.x for r in rects)
                    y0 = min(r.y for r in rects)
                    x1 = max(r.x + r.width for r in rects)
                    y1 = max(r.y + r.height for r in rects)
                    return ResolvedPointer(
                        page=p_idx + 1,
                        matched_text=quote,
                        box=RectNorm(
                            x=round(x0, 4),
                            y=round(y0, 4),
                            width=round(x1 - x0, 4),
                            height=round(y1 - y0, 4),
                        ),
                        rects=rects,
                    )
        finally:
            doc.close()

    if page_hint:
        return ResolvedPointer(
            page=page_hint,
            matched_text=quote or f"Page {page_hint}",
            box=RectNorm(x=0.08, y=0.1, width=0.84, height=0.12),
            rects=[RectNorm(x=0.08, y=0.1, width=0.84, height=0.12)],
        )
    return None


def crop_region_jpeg(pdf_path: Path, page: int, box: dict[str, float], dpi: int = 180) -> bytes:
    doc = pymupdf.open(str(pdf_path))
    try:
        p_idx = max(0, min(len(doc) - 1, page - 1))
        pg = doc[p_idx]
        pw = float(pg.rect.width)
        ph = float(pg.rect.height)
        x0 = max(0.0, float(box.get("x", 0.0))) * pw
        y0 = max(0.0, float(box.get("y", 0.0))) * ph
        x1 = min(1.0, float(box.get("x", 0.0)) + float(box.get("width", 1.0))) * pw
        y1 = min(1.0, float(box.get("y", 0.0)) + float(box.get("height", 1.0))) * ph
        clip = pymupdf.Rect(x0, y0, max(x0 + 10, x1), max(y0 + 10, y1))
        pix = pg.get_pixmap(dpi=dpi, clip=clip, alpha=False)
        img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
        if img.width > 1280:
            ratio = 1280 / img.width
            img = img.resize((1280, int(img.height * ratio)), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=85)
        return buf.getvalue()
    finally:
        doc.close()


def rebuild_vault_fts(vault_path: str | Path) -> int:
    conn = _get_conn()
    vault = Path(vault_path).resolve()
    docs: list[tuple[str, str, str, str]] = []
    paths: list[tuple[str, str, str]] = []

    for p in list_papers(vault):
        body = f"{p.description}\n{p.why}\n{p.notes_markdown}\n{p.socratic_summary}\n{' '.join(p.concepts)}"
        docs.append(("paper", p.slug, p.title, body))
        if p.rel_path:
            paths.append(("paper", p.slug, p.rel_path))

    for proj in list_projects_and_chapters(vault):
        docs.append((proj.kind, proj.id, proj.title, proj.summary))
        if proj.rel_path:
            paths.append((proj.kind, proj.id, proj.rel_path))

    for concepts_dir in (vault / "Wiki" / "Concepts", vault / "Concepts"):
        if concepts_dir.exists():
            for md in sorted(concepts_dir.glob("*.md")):
                rel_p = md.resolve().relative_to(vault).as_posix()
                docs.append(("concept", md.stem, md.stem, md.read_text(encoding="utf-8")[:1500]))
                paths.append(("concept", md.stem, rel_p))

    with conn:
        conn.execute("DELETE FROM vault_fts")
        conn.execute("DELETE FROM vault_fts_paths")
        conn.executemany("INSERT INTO vault_fts (doc_type, slug, title, body) VALUES (?, ?, ?, ?)", docs)
        conn.executemany(
            "INSERT OR REPLACE INTO vault_fts_paths (doc_type, slug, rel_path) VALUES (?, ?, ?)",
            paths,
        )
        conn.execute(
            "INSERT OR REPLACE INTO fts_meta (key, value) VALUES ('last_built', ?)",
            (str(time.time()),),
        )
        conn.execute(
            "INSERT OR REPLACE INTO fts_meta (key, value) VALUES ('vault_path', ?)",
            (str(vault),),
        )
    return len(docs)


def search_vault_fts(
    vault_path: str | Path, query: str, scope: str = "all", limit: int = 8
) -> list[dict[str, Any]]:
    conn = _get_conn()
    resolved_vault = str(Path(vault_path).resolve())
    meta_rows = dict(
        conn.execute("SELECT key, value FROM fts_meta WHERE key IN ('last_built', 'vault_path')").fetchall()
    )
    last_built = meta_rows.get("last_built")
    built_vault = meta_rows.get("vault_path")
    if not last_built or built_vault != resolved_vault or (time.time() - float(last_built)) > 300:
        rebuild_vault_fts(vault_path)

    tokens = [re.sub(r"[^A-Za-z0-9_-]+", "", t) for t in query.split()]
    tokens = [t for t in tokens if t]
    if not tokens:
        return []
    fts_query = " OR ".join(f'"{t}"' for t in tokens[:8])

    path_map: dict[tuple[str, str], str] = {
        (r[0], r[1]): r[2]
        for r in conn.execute("SELECT doc_type, slug, rel_path FROM vault_fts_paths").fetchall()
    }

    sql = (
        "SELECT doc_type, slug, title, snippet(vault_fts, 3, '', '', '...', 24) "
        "FROM vault_fts WHERE vault_fts MATCH ?"
    )
    params: list[Any] = [fts_query]
    if scope == "papers":
        sql += " AND doc_type = 'paper'"
    elif scope == "concepts":
        sql += " AND doc_type = 'concept'"
    elif scope == "projects":
        sql += " AND doc_type IN ('thesis_hub', 'chapter', 'project')"
    sql += " ORDER BY rank LIMIT ?"
    params.append(limit)

    hits: list[dict[str, Any]] = []
    if scope != "pdf":
        rows = conn.execute(sql, params).fetchall()
        for r in rows:
            item: dict[str, Any] = {
                "doc_type": r[0],
                "slug": r[1],
                "title": r[2],
                "snippet": r[3],
            }
            rp = path_map.get((r[0], r[1]))
            if rp:
                item["rel_path"] = rp
            hits.append(item)

    # Also search indexed PDF blocks (up to 4 hits) for papers in the active workspace
    if scope in ("all", "papers", "pdf"):
        paper_titles: dict[str, str] = {
            r[0]: r[1]
            for r in conn.execute("SELECT slug, title FROM vault_fts WHERE doc_type = 'paper'").fetchall()
        }
        if paper_titles:
            has_pdf_fts = conn.execute("SELECT 1 FROM pdf_blocks_fts LIMIT 1").fetchone()
            if has_pdf_fts:
                pdf_rows = conn.execute(
                    "SELECT slug, page, snippet(pdf_blocks_fts, 3, '', '', '...', 24) "
                    "FROM pdf_blocks_fts WHERE pdf_blocks_fts MATCH ? ORDER BY rank LIMIT 24",
                    (fts_query,),
                ).fetchall()
                seen_slug_page: set[tuple[str, int]] = set()
                pdf_added = 0
                for b_slug, b_page, b_snip in pdf_rows:
                    if b_slug not in paper_titles:
                        continue
                    pg_int = int(b_page)
                    key = (b_slug, pg_int)
                    if key in seen_slug_page:
                        continue
                    seen_slug_page.add(key)
                    pdf_hit: dict[str, Any] = {
                        "doc_type": "pdf_block",
                        "slug": b_slug,
                        "title": paper_titles[b_slug],
                        "snippet": b_snip,
                        "page": pg_int,
                    }
                    rp = path_map.get(("paper", b_slug))
                    if rp:
                        pdf_hit["rel_path"] = rp
                    hits.append(pdf_hit)
                    pdf_added += 1
                    if pdf_added >= 4:
                        break

    return hits
