from __future__ import annotations

import os
import time
from pathlib import Path
import pytest

from home_app.pdf_index import (
    crop_region_jpeg,
    index_paper_pdf,
    resolve_pointer,
    search_vault_fts,
)

_TEST_WS_ENV = (
    os.environ.get("HOME_TEST_WORKSPACE", "").strip()
    or os.environ.get("SOCRATIC_TEST_WORKSPACE", "").strip()
)
REAL_VAULT = Path(_TEST_WS_ENV) if _TEST_WS_ENV else None
PDF_PATH = (
    REAL_VAULT / "Wiki/Sources/gottweis-2026-coscientist-accelerating-scientific-discovery.pdf"
    if REAL_VAULT is not None
    else None
)


def test_spatial_index_pointer_and_crop() -> None:
    if PDF_PATH is None or not PDF_PATH.exists():
        pytest.skip("Optional external test PDF not configured")

    idx = index_paper_pdf("gottweis-2026-coscientist", PDF_PATH)
    assert idx.page_count >= 25
    assert len(idx.blocks) > 50

    # Cached read should be <100ms
    idx2 = index_paper_pdf("gottweis-2026-coscientist", PDF_PATH)
    assert idx2.index_ms < 100.0

    # Pointer by block_id (<20ms)
    t0 = time.perf_counter()
    ptr = resolve_pointer("gottweis-2026-coscientist", PDF_PATH, block_id=idx.blocks[0].block_id)
    assert (time.perf_counter() - t0) * 1000 < 50.0
    assert ptr is not None
    assert ptr.page == idx.blocks[0].page
    assert len(ptr.rects) >= 1

    # Pointer by quote
    ptr_q = resolve_pointer(
        "gottweis-2026-coscientist",
        PDF_PATH,
        quote="tournament evolution process",
        page_hint=1,
    )
    assert ptr_q is not None
    assert ptr_q.page == 1

    # JPEG crop
    jpeg = crop_region_jpeg(PDF_PATH, page=2, box={"x": 0.05, "y": 0.05, "width": 0.9, "height": 0.4})
    assert jpeg.startswith(b"\xff\xd8\xff")
    assert len(jpeg) > 5_000


def test_vault_fts_search() -> None:
    if REAL_VAULT is None or not REAL_VAULT.exists():
        pytest.skip("Optional external test workspace not configured")
    hits = search_vault_fts(REAL_VAULT, "DOCAS alignment error", scope="all", limit=5)
    assert len(hits) >= 1


def test_demo_pdf_index_pointer_and_fts() -> None:
    demo_dir = Path(__file__).resolve().parents[1] / "demo_workspace"
    demo_pdf = demo_dir / "Sources" / "hybrid_ode_neural_nets.pdf"
    assert demo_pdf.exists()

    idx = index_paper_pdf("Hybrid_Neural_ODEs", demo_pdf)
    assert idx.page_count >= 1
    assert len(idx.blocks) >= 1

    ptr = resolve_pointer("Hybrid_Neural_ODEs", demo_pdf, block_id=idx.blocks[0].block_id)
    assert ptr is not None
    assert ptr.page == idx.blocks[0].page

    jpeg = crop_region_jpeg(demo_pdf, page=1, box={"x": 0.05, "y": 0.05, "width": 0.9, "height": 0.4})
    assert jpeg.startswith(b"\xff\xd8\xff")

    hits = search_vault_fts(demo_dir, "Hybrid Neural", scope="all", limit=5)
    assert len(hits) >= 1
    assert any(h.get("rel_path") == "Papers/Hybrid_Neural_ODEs.md" for h in hits)

    # Index DoPFN 3-page PDF and verify FTS5 searches inside indexed PDF blocks
    dopfn_pdf = demo_dir / "Sources" / "dopfn_causal_icl.pdf"
    assert dopfn_pdf.exists()
    dopfn_idx = index_paper_pdf("DoPFN_Causal_ICL", dopfn_pdf)
    assert dopfn_idx.page_count == 3
    assert len(dopfn_idx.blocks) >= 10

    pdf_hits = search_vault_fts(demo_dir, "propensity clipping", scope="all", limit=8)
    pdf_blocks = [h for h in pdf_hits if h["doc_type"] == "pdf_block"]
    assert 1 <= len(pdf_blocks) <= 4
    assert any(h["slug"] == "DoPFN_Causal_ICL" and isinstance(h.get("page"), int) for h in pdf_blocks)
