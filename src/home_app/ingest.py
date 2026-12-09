"""1-step paper ingestion from local PDF upload or DOI / arXiv / direct URL into a local Markdown workspace."""

from __future__ import annotations

import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import pymupdf
import yaml

from .pdf_index import index_paper_pdf, rebuild_vault_fts
from .vault import resolve_vault_dirs


def _slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return re.sub(r"-+", "-", s)


async def _fetch_crossref_meta(doi: str) -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
            r = await client.get(f"https://api.crossref.org/works/{doi}")
            if r.status_code == 200:
                msg = r.json().get("message") or {}
                title = (msg.get("title") or [""])[0]
                authors = [
                    f"{a.get('given', '')} {a.get('family', '')}".strip()
                    for a in (msg.get("author") or [])
                ]
                year = None
                for k in ("published-print", "published-online", "issued"):
                    parts = (msg.get(k) or {}).get("date-parts") or []
                    if parts and parts[0]:
                        year = parts[0][0]
                        break
                venue = (msg.get("container-title") or [""])[0]
                return {"title": title, "authors": authors, "year": year, "venue": venue}
    except Exception:
        pass
    return {}


async def _download_pdf_from_source(source: str) -> tuple[bytes, dict[str, Any]]:
    src = source.strip()
    meta: dict[str, Any] = {}
    pdf_url = src

    # Normalize arXiv
    arxiv_m = re.search(r"arxiv\.org/(?:abs|pdf)/([0-9]+\.[0-9]+)", src)
    if arxiv_m:
        aid = arxiv_m.group(1)
        pdf_url = f"https://arxiv.org/pdf/{aid}.pdf"
        meta["url"] = f"https://arxiv.org/abs/{aid}"
    elif src.startswith("10.") or "doi.org/" in src:
        doi = src.split("doi.org/")[-1].strip()
        meta["doi"] = doi
        meta["url"] = f"https://doi.org/{doi}"
        meta.update(await _fetch_crossref_meta(doi))
        # Try OpenAlex / Unpaywall-style OA PDF lookup via OpenAlex
        try:
            async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
                oa = await client.get(f"https://api.openalex.org/works/https://doi.org/{doi}")
                if oa.status_code == 200:
                    w = oa.json()
                    best = (w.get("best_oa_location") or {}).get("pdf_url")
                    if best:
                        pdf_url = best
        except Exception:
            pass

    async with httpx.AsyncClient(
        timeout=25.0,
        follow_redirects=True,
        headers={"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"},
    ) as client:
        resp = await client.get(pdf_url)
        resp.raise_for_status()
        data = resp.content
        if not data.startswith(b"%PDF"):
            raise ValueError(
                "Target URL did not return an Open Access PDF. Drop the PDF file directly instead."
            )
        return data, meta


async def ingest_paper(
    vault_path: Path,
    pdf_bytes: bytes | None = None,
    source_url_or_doi: str | None = None,
    title: str | None = None,
    first_author: str | None = None,
    year: int | None = None,
    projects: list[str] | None = None,
    why: str = "",
) -> dict[str, Any]:
    fetched_meta: dict[str, Any] = {}
    if pdf_bytes is None:
        if not source_url_or_doi:
            raise ValueError("Provide either a PDF file or a DOI/URL.")
        pdf_bytes, fetched_meta = await _download_pdf_from_source(source_url_or_doi)

    if not pdf_bytes.startswith(b"%PDF"):
        raise ValueError("Uploaded file is not a valid PDF.")

    # Inspect PDF metadata/title fallback
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        pdf_title = (doc.metadata or {}).get("title") or ""
        if not title:
            title = fetched_meta.get("title") or pdf_title or "Untitled Research Paper"
        if not first_author:
            authors = fetched_meta.get("authors") or []
            first_author = authors[0] if authors else ((doc.metadata or {}).get("author") or "Author")
        if not year:
            year = fetched_meta.get("year") or datetime.now().year
    finally:
        doc.close()

    last_name = _slugify((first_author or "author").split()[-1]) or "paper"
    short_title = "-".join(_slugify(title).split("-")[:4]) or "paper"
    slug = f"{last_name}-{year}-{short_title}"
    pdf_filename = f"{slug}.pdf"

    dirs = resolve_vault_dirs(vault_path)
    sources_dir = dirs["sources"]
    papers_dir = dirs["papers"]
    sources_dir.mkdir(parents=True, exist_ok=True)
    papers_dir.mkdir(parents=True, exist_ok=True)
    source_rel = (sources_dir / pdf_filename).relative_to(vault_path).as_posix()

    pdf_path = sources_dir / pdf_filename
    pdf_path.write_bytes(pdf_bytes)

    proj_list = projects or ["Dissertation"]
    fm = {
        "type": "Paper",
        "title": title,
        "description": why or f"Added via Home ({year}).",
        "tags": ["home"],
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "status": "to-read",
        "suggested": True,
        "year": int(year),
        "venue": fetched_meta.get("venue") or "",
        "doi": fetched_meta.get("doi") or "",
        "url": fetched_meta.get("url") or (source_url_or_doi or ""),
        "authors": fetched_meta.get("authors") or [first_author],
        "firstAuthor": first_author,
        "projects": [f"[[{p}]]" for p in proj_list],
        "aliases": [slug],
        "source_pdf": source_rel,
        "why": why or "Added for deep reading and project embedding.",
        "concepts": [],
        "related": [],
    }
    yaml_str = yaml.safe_dump(fm, sort_keys=False, allow_unicode=True, default_flow_style=False).strip()
    md_content = f"""---
{yaml_str}
---

# Notes

"""
    md_path = papers_dir / f"{slug}.md"
    md_path.write_text(md_content, encoding="utf-8")

    spatial = index_paper_pdf(slug, pdf_path, dirs["curated"] / f"{slug}.json")
    rebuild_vault_fts(vault_path)

    return {
        "slug": slug,
        "title": title,
        "pdf_path": str(pdf_path),
        "md_path": str(md_path),
        "pages": spatial.page_count,
        "blocks": len(spatial.blocks),
    }
