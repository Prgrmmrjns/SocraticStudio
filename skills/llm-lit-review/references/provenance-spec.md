# Provenance Specification

Every record in `extraction.json` and `quality_appraisal.json` MUST include a `provenance` block pointing to a local file in `reviews/<slug>/papers/`:

```json
"provenance": {
  "file_path": "papers/example-2025.xml",
  "fields": {
    "cohort_or_dataset": {
      "target_text": "exact verbatim substring copied from local XML or PDF"
    }
  }
}
```

## Deterministic Verification Rules (`provenance.py`)
- Normalization collapses line-break hyphens, ligatures (`fi`, `fl`), smart quotes, and repeated whitespace before exact substring search.
- For `.xml` (Europe PMC JATS XML), `verify_review_provenance(..., mode="full")` locates the enclosing `<sec>` title and character offset.
- For `.pdf`, `PyMuPDF` locates the page number and computes tight `[0, 1]` bounding boxes (`box: {x, y, width, height}`).
- **Fail-closed:** Any quote not found verbatim increments `rejected_count` and halts verification.
- **CI Mode (`--mode ci`):** Since raw downloaded full texts under `reviews/*/papers/` are gitignored, CI verifies `provenance_report.json` (`rejected_count == 0`), exact field-quote equality against `extraction.json` / `quality_appraisal.json`, and `manifest.sha256.json` checksum integrity.
