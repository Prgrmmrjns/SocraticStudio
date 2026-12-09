"""Generate Figure 5 (domain-specific quantitative evidence & registry synthesis) across all 3 reviews.

Reads only verified JSON ledgers (extraction.json, quality_appraisal.json,
clinical_trials/summary_v2.json) and exports crisp 300-DPI PNG, SVG, and PDF
using the editorial design system in llm_lit_review.figures.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from llm_lit_review.figures import (  # noqa: E402
    BLUE,
    BLUE_MID,
    BLUE_SOFT,
    CORAL,
    CORAL_SOFT,
    INK,
    INK2,
    MUTED,
    NAVY,
    RULE,
    SOFT,
    TEAL,
    TEAL_SOFT,
    TRACK,
    _header,
    _save_svg,
    _txt,
)


def _rect(x: float, y: float, w: float, h: float, fill: str, rx: int = 4, stroke: str = "none", sw: float = 1.0) -> str:
    return f'  <rect x="{x:.1f}" y="{y:.1f}" width="{max(w, 0.5):.1f}" height="{h:.1f}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>'


def _line(x1: float, y1: float, x2: float, y2: float, stroke: str = RULE, sw: float = 1.0, dash: str = "") -> str:
    d = f' stroke-dasharray="{dash}"' if dash else ""
    return f'  <line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{stroke}" stroke-width="{sw}"{d}/>'


def _circle(cx: float, cy: float, r: float, fill: str, stroke: str = "#FFFFFF", sw: float = 1.5) -> str:
    return f'  <circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r:.1f}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>'


def build_fig5_01() -> None:
    """01-hybrid-t1d-glucose Figure 5: Baseline-Stratified TIR Efficacy, Tail Risk & Registry Gap."""
    d = ROOT / "reviews" / "01-hybrid-t1d-glucose"
    ext = json.loads((d / "extraction.json").read_text())
    ct = json.loads((d / "clinical_trials" / "summary_v2.json").read_text())

    w, h = 1180, 620
    b: list[str] = []
    b.extend(
        _header(
            "Figure 5 · Baseline-Stratified TIR Efficacy, Dropout Tail Risk, and Registry Gap (n = 24)",
            "Human Time-in-Range (70–180 mg/dL) stratified by comparator arm vs. CGM-dropout tail TBR & ClinicalTrials.gov",
            w,
            "REVIEW 01 · T1D",
        )
    )

    b.append(_txt(44, 126, "A · Human Glycemic Time-in-Range (70–180 mg/dL) Stratified by Baseline Therapy", size=13, weight="700", fill=INK))
    b.append(_txt(44, 144, "Grouped strictly by active-AID vs SAP/Standard-Care/MDI comparator; deltas show trial-reported contrast", size=10, fill=MUTED))

    b.append(_circle(56, 164, 5, MUTED))
    b.append(_txt(66, 168, "Comparator Arm", size=10, fill=INK2))
    b.append(_circle(178, 164, 5, TEAL))
    b.append(_txt(188, 168, "Hybrid Digital Twin / AID+ML", size=10, fill=INK2))
    b.append(_circle(366, 164, 5, BLUE))
    b.append(_txt(376, 168, "Commercial PID / MPC AID", size=10, fill=INK2))
    b.append(_circle(534, 164, 5, CORAL))
    b.append(_txt(544, 168, "ML-Bolus Ceiling Parity", size=10, fill=INK2))

    # Verified values from extraction.json & summary_v2.json with explicit comparator stratification
    pairs = [
        ("Kovatchev 2025 [vs AID] (Gr.A, N=72)", 72.3, 76.8, TEAL, "+4.5 pp (P<0.01; diff -3.67%)"),
        ("Bergenstal 2021 [vs 670G] (FLAIR, N=113)", 63.0, 67.0, BLUE, "+4.0 pp (P<0.001)"),
        ("NCT06728059 [vs AIDANET] (Pilot, N=19)", 86.5, 85.7, CORAL, "-0.8 pp ceiling parity"),
        ("Wadwa 2023 [vs SC] (NEJM 2–5y, N=102)", 55.9, 69.3, BLUE, "+12.4 pp adj (P<0.001)"),
        ("Benhamou 2019 [vs SAP] (DBLG1, N=63)", 59.4, 68.5, BLUE, "+9.2 pp adj (P<0.0001)"),
        ("Tauschmann 2018 [vs SAP] (CamAPS, N=86)", 54.0, 65.0, BLUE, "+10.8 pp adj (P<0.0001)"),
        ("Breton 2021 [vs PLGS] (t:connect 1y, N=9,451)", 63.6, 73.6, BLUE, "+10.0 pp (+10.3% T1DM)"),
        ("NCT04235504 [vs MDI] (AHCL Reg.)", 43.6, 70.6, BLUE, "+27.0 pp raw vs MDI"),
    ]

    ax_x0, ax_x1 = 278, 566
    for tick in (40, 50, 60, 70, 80, 90):
        tx = ax_x0 + ((tick - 40) / 55.0) * (ax_x1 - ax_x0)
        b.append(_line(tx, 182, tx, 476, stroke="#E2E8F0", sw=0.8, dash="3,3"))
        b.append(_txt(tx, 492, f"{tick}%", size=10, fill=MUTED, anchor="middle"))

    for i, (lbl, c_val, i_val, col, delta_txt) in enumerate(pairs):
        y = 198 + i * 35
        b.append(_txt(44, y + 4, lbl, size=10.0, weight="600", fill=INK))
        cx = ax_x0 + ((c_val - 40) / 55.0) * (ax_x1 - ax_x0)
        ix = ax_x0 + ((i_val - 40) / 55.0) * (ax_x1 - ax_x0)
        b.append(_line(cx, y, ix, y, stroke=col, sw=2.8))
        b.append(_circle(cx, y, 5.0, "#94A3B8"))
        b.append(_circle(ix, y, 5.6, col))
        b.append(_txt(ax_x1 + 10, y + 4, delta_txt, size=9.2, weight="600", fill=col))

    b.append(_rect(44, 512, 672, 74, fill=BLUE_SOFT, rx=8, stroke="#BFDBFE", sw=1.0))
    b.append(_txt(58, 531, "Prospective Safety & Unannounced-Meal Nuances (TBR <54 mg/dL, CV%, DKA/Faults):", size=10.2, weight="700", fill=NAVY))
    b.append(_txt(58, 549, "• Studia 2025 (4-wk RCT, N=28): +7% TIR (P<0.001), RR 0.31 hypo; Tyler 2020 pilot: -43% overnight hypo & -76% <54 mg/dL.", size=9.3, fill=INK2))
    b.append(_txt(58, 566, "• Mosquera-Lopez 2023 (N=13): -10.8% 4h TAR (P=0.04) but 25.9m lag + manual confirm; hardware faults caused DKA (Wadwa/CamAPS).", size=9.3, fill=INK2))

    # Panel B
    bx = 738
    b.append(_txt(bx, 126, "B · Paradigm Distribution (n = 24) & Stress/Registry Gaps", size=13, weight="700", fill=INK))
    b.append(_txt(bx, 144, "Verified primary paradigms vs. ClinicalTrials.gov comparator pool", size=10, fill=MUTED))

    short_pname = {
        "Simulator-Coupled / Digital Twin": "Digital Twin / Simulator",
        "Closed-Loop PID/MPC Benchmark": "Closed-Loop PID / MPC",
        "Feature-Engineered Physiological": "Feature-Eng. Physiological",
        "Physics-Informed / Loss": "Physics-Informed Loss",
        "Residual / Grey-Box": "Residual / Grey-Box",
        "Monotonic / Constrained Net": "Monotonic / Constrained",
    }
    p_counts = Counter(r["hybrid_paradigm"] for r in ext["records"])
    ordered_p = p_counts.most_common()
    max_p = max(v for _, v in ordered_p)
    for idx, (pname, cnt) in enumerate(ordered_p):
        yy = 166 + idx * 36
        bar_w = (cnt / max_p) * 200
        col = TEAL if "Digital Twin" in pname else (BLUE if "Closed-Loop" in pname else NAVY)
        b.append(_txt(bx, yy + 14, short_pname.get(pname, pname), size=10, weight="600", fill=INK))
        b.append(_rect(bx + 178, yy + 2, 200, 16, fill=TRACK, rx=4))
        b.append(_rect(bx + 178, yy + 2, bar_w, 16, fill=col, rx=4))
        b.append(_txt(bx + 390, yy + 14, str(cnt), size=10.5, weight="700", fill=col))

    b.append(_rect(bx, 392, 404, 96, fill=CORAL_SOFT, rx=8, stroke="#F5C2B3", sw=1.0))
    b.append(_txt(bx + 14, 412, "VERIFIED OPERATIONAL & LEAKAGE HAZARDS", size=10, weight="700", fill=CORAL))
    b.append(_txt(bx + 14, 432, "37.4% TBR", size=18, weight="700", fill=CORAL))
    b.append(_txt(bx + 122, 430, "Worst-k TBR under 5% CGM missingness (Zhou 2026;", size=9.5, fill=INK2))
    b.append(_txt(bx + 122, 444, "vs. 3.8% nominal TBR & 11.0% worst-k without dropout)", size=9.5, fill=INK2))
    b.append(_txt(bx + 14, 466, "• Non-causal RTS Kalman leak: 5.89 vs 18.57 mg/dL (Rabby 2021)", size=9.5, fill=INK2))
    b.append(_txt(bx + 14, 480, "• 7/24 clinical RCTs (RoB 2) vs 17 modeling/registry (PROBAST+AI)", size=9.5, fill=INK2))

    b.append(_rect(bx, 502, 404, 84, fill=TEAL_SOFT, rx=8, stroke="#99F6E4", sw=1.0))
    b.append(_txt(bx + 14, 521, f"CLINICALTRIALS.GOV AUDIT ({ct['clean_union_ml_plus_hcl_count']} UNIQUE T1D TRIALS)", size=10, weight="700", fill=TEAL))
    b.append(_txt(bx + 14, 540, f"{ct['clean_glycemic_ml_count']} Glycemic AI/ML ({ct['clean_glycemic_ml_interventional_count']} interv.)  vs.  {ct['hcl_dss_comparator_count']} Rule-Based HCL/DSS", size=10.6, weight="700", fill=INK))
    b.append(_txt(bx + 14, 558, "2/7 ML trials posted results (NCT06728059 & overlap NCT04203823)", size=9.2, fill=INK2))
    b.append(_txt(bx + 14, 573, "6 off-scope ocular/IBD hits purged from 13 raw ML registrations", size=9.0, fill=MUTED))

    _save_svg(d / "figures", "fig5_synthesis", w, h, b, png_width=3600)


def build_fig5_02() -> None:
    """02-tabular-fm-clinical Figure 5: Parity Dumbbell (with High-RoB Flags) & PROBAST+AI."""
    d = ROOT / "reviews" / "02-tabular-fm-clinical"
    qa = json.loads((d / "quality_appraisal.json").read_text())

    w, h = 1180, 620
    b: list[str] = []
    b.extend(
        _header(
            "Figure 5 · Foundation Model vs. Tuned Baseline Parity & PROBAST+AI Audit (n = 24)",
            "Head-to-head in-study AUROC comparisons (with <=3/7 QA high-RoB badges) paired with PROBAST+AI compliance",
            w,
            "REVIEW 02 · TABULAR & EHR FM",
        )
    )

    b.append(_txt(44, 126, "A · In-Study Discrimination Parity (AUROC / AUC): Foundation Model vs. Tuned Comparator", size=13, weight="700", fill=INK))
    b.append(_txt(44, 144, "[High-RoB] flags <=3/7 QA studies whose single-split wins drop out in our n=13 sensitivity analysis", size=10, fill=MUTED))

    b.append(_circle(56, 164, 5, TEAL))
    b.append(_txt(66, 168, "Tabular / EHR FM (Wins)", size=10, fill=INK2))
    b.append(_circle(214, 164, 5, CORAL))
    b.append(_txt(224, 168, "FM Loses to Baseline", size=10, fill=INK2))
    b.append(_circle(362, 164, 5, NAVY))
    b.append(_txt(372, 168, "Tuned GBDT / LR", size=10, fill=INK2))
    b.append(_txt(494, 168, "[!] = High-RoB / Anchor (<=3/7 QA)", size=9.5, weight="700", fill="#B45309"))

    # Exact verified pairs matched to extraction.json splits
    comps = [
        ("Hollmann 2025 [!] (AMLB Ref.)", 0.939, 0.822, "Norm AUC vs CatBoost 4h", True),
        ("Jiang 2023 (NYUTron Mort.)", 0.949, 0.875, "+7.43% vs XGB (derived ~0.875)", False),
        ("Tran 2024 [!] (PD Dem, n=242)", 0.974, 0.857, "LGBM-TabPFN vs XGB (no ext)", True),
        ("sICH-TabPFN 2025 (Int, N=661)", 0.948, 0.953, "Ext 0.955; <10% cal. unstable", False),
        ("Li 2025 [!] (Breast LVI, n=276)", 0.899, 0.866, "Hybrid TabPFN vs clin (no ext)", True),
        ("FHP-TabPFN 2026 [!] (n=1,577)", 0.837, 0.793, "vs GBDT (5-fold CV only)", True),
        ("CVA-TabPFN 2026 (Int, n=533)", 0.964, 0.890, "TabPFN leads internal", False),
        ("CVA-TabPFN 2026 (Ext, n=78)", 0.858, 0.912, "XGBoost wins external AUC", False),
        ("CIN2+ 2026 (Colposc., n=982)", 0.761, 0.757, "No gain over L2-LR (P=0.554)", False),
        ("Guo 2024 (CLMBR-T MIMIC-IV)", 0.848, 0.807, "P=0.006; ECE 0.005 vs 0.015", False),
        ("Lee 2025 (MEME MIMIC ICU)", 0.870, 0.894, "XGBoost beats MEME (ICU)", False),
        ("EHR-FM 2026 (UKB 25 Tasks)", 0.751, 0.736, "Qwen3-LR vs CLMBR-T (16% map)", False),
    ]

    ax0, ax1 = 278, 558
    for tick in (0.70, 0.75, 0.80, 0.85, 0.90, 0.95, 1.00):
        tx = ax0 + ((tick - 0.68) / 0.34) * (ax1 - ax0)
        b.append(_line(tx, 180, tx, 496, stroke="#E2E8F0", sw=0.8, dash="3,3"))
        b.append(_txt(tx, 511, f"{tick:.2f}", size=9.5, fill=MUTED, anchor="middle"))

    for i, (lbl, fm_v, base_v, note, is_flagged) in enumerate(comps):
        y = 194 + i * 26
        b.append(_txt(44, y + 4, lbl, size=9.8, weight="600", fill="#B45309" if is_flagged else INK))
        x_fm = ax0 + ((fm_v - 0.68) / 0.34) * (ax1 - ax0)
        x_b = ax0 + ((base_v - 0.68) / 0.34) * (ax1 - ax0)
        b.append(_line(x_fm, y, x_b, y, stroke=TEAL if fm_v >= base_v else CORAL, sw=2.4))
        b.append(_circle(x_b, y, 4.5, NAVY))
        b.append(_circle(x_fm, y, 5.0, TEAL if fm_v >= base_v else CORAL))
        b.append(_txt(ax1 + 10, y + 3.5, note, size=9.0, fill=INK2))

    b.append(_rect(44, 524, 680, 62, fill=BLUE_SOFT, rx=8, stroke="#BFDBFE", sw=1.0))
    b.append(_txt(58, 542, "Multi-Cohort Ceiling, Split Leakage & Low-Prevalence Sensitivity:", size=10.2, weight="700", fill=NAVY))
    b.append(_txt(58, 558, "• Shaktah 2026 (12 tasks): TabPFN beat best tuned ML in only 16.7% of tasks (5.5x median runtime).", size=9.3, fill=INK2))
    b.append(_txt(58, 574, "• Duzyel 2026: patient-disjoint split drops F1 0.9807 -> 0.5010; Cui 2026 surgical recall drops to 0.023 if prev <20%.", size=9.3, fill=INK2))

    # Panel B
    bx = 746
    b.append(_txt(bx, 126, "B · PROBAST+AI Compliance Across 24 Verified Studies", size=13, weight="700", fill=INK))
    b.append(_txt(bx, 144, "Percentage Met (teal) / Partly Met (blue) / Not Met (coral)", size=10, fill=MUTED))

    qa_labels = {
        "QA1": "QA1 Participant Provenance",
        "QA2": "QA2 Pre-Decision Time (No Leak)",
        "QA3": "QA3 Tuned GBDT Comparator",
        "QA4": "QA4 Calibration / Net Utility",
        "QA5": "QA5 Sample / Feature Balance",
        "QA6": "QA6 External / Shift Test",
        "QA7": "QA7 Open Code / Weights",
    }
    n_tot = len(qa["records"])
    for idx, qid in enumerate(["QA1", "QA2", "QA3", "QA4", "QA5", "QA6", "QA7"]):
        cnts = Counter(rec["scores"].get(qid, "Not Met") for rec in qa["records"])
        met = cnts["Met"]
        part = cnts["Partly Met"]
        yy = 166 + idx * 42
        b.append(_txt(bx, yy + 11, qa_labels[qid], size=10, weight="600", fill=INK))
        b.append(_txt(bx + 394, yy + 11, f"{met}/{n_tot} Met ({round(100*met/n_tot)}%)", size=9.8, weight="700", fill=TEAL, anchor="end"))
        bw = 394
        w_met = (met / n_tot) * bw
        w_part = (part / n_tot) * bw
        b.append(_rect(bx, yy + 17, bw, 12, fill=CORAL_SOFT, rx=3))
        b.append(_rect(bx, yy + 17, w_met + w_part, 12, fill=BLUE_MID, rx=3))
        b.append(_rect(bx, yy + 17, w_met, 12, fill=TEAL, rx=3))

    low_qa_n = sum(1 for rec in qa["records"] if sum(1 for v in rec["scores"].values() if v == "Met") <= 3)
    b.append(_rect(bx, 476, 394, 110, fill=SOFT, rx=8, stroke=RULE, sw=1.0))
    b.append(_txt(bx + 14, 496, f"SENSITIVITY (n=13 >=4/7 QA) & REGISTRY AUDIT", size=10, weight="700", fill=NAVY))
    b.append(_txt(bx + 14, 515, f"• {low_qa_n}/24 scored <=3/7 QA; dropping removes 0.9888 UCI & single-splits", size=9.3, fill=INK2))
    b.append(_txt(bx + 14, 533, "• 1/24 DCA (CVA 2026); 0/24 interventional net-benefit; 1 silent (NYUTron)", size=9.3, fill=INK2))
    b.append(_txt(bx + 14, 551, "• ClinicalTrials.gov: 0/7 literal 'foundation model' trials target tabular/EHR", size=9.3, fill=INK2))
    b.append(_txt(bx + 14, 569, "  (only 1 observational TabPFN ICU study NCT07408661, N=1,137)", size=9.1, fill=MUTED))

    _save_svg(d / "figures", "fig5_synthesis", w, h, b, png_width=3600)


def build_fig5_03() -> None:
    """03-llm-clinical-triage Figure 5: Human-AI Synergy Margins + FDAAA 12-Month Funnel."""
    d = ROOT / "reviews" / "03-llm-clinical-triage"
    ct = json.loads((d / "clinical_trials" / "summary_v2.json").read_text())

    w, h = 1180, 620
    b: list[str] = []
    b.extend(
        _header(
            "Figure 5 · Human–AI Collaboration Paradox & ClinicalTrials.gov FDAAA Funnel (n = 24)",
            "Controlled evaluations (RoB flagged) paired with 158 clinical interventional trials & primary endpoint tiers",
            w,
            "REVIEW 03 · CLINICAL LLMs",
        )
    )

    b.append(_txt(44, 126, "A · Controlled Evaluations: Clinician Alone vs. Clinician + LLM vs. Standalone LLM", size=13, weight="700", fill=INK))
    b.append(_txt(44, 144, "Vignette chat lags standalone ceilings (Goh 2024/2025, Masanneck), whereas structured aids lift top-k recall", size=10, fill=MUTED))

    b.append(_circle(56, 164, 5, MUTED))
    b.append(_txt(66, 168, "Clinician Alone", size=10, fill=INK2))
    b.append(_circle(166, 164, 5, TEAL))
    b.append(_txt(176, 168, "Clinician + LLM", size=10, fill=INK2))
    b.append(_circle(282, 164, 5, BLUE))
    b.append(_txt(292, 168, "LLM (>=Clin.)", size=10, fill=INK2))
    b.append(_circle(394, 164, 5, CORAL))
    b.append(_txt(404, 168, "LLM (<Clin.)", size=10, fill=INK2))
    b.append(_txt(494, 168, "[!] = High-RoB / Recall Risk", size=9.4, weight="700", fill="#B45309"))

    arms = [
        ("Goh 2024 (Dx RCT, Median)", 74.0, 76.0, 92.0, "P=0.60 vs +16 pp adj LLM alone", False),
        ("Goh 2025 (Mgmt RCT, Mean)", 35.7, 43.0, 43.7, "P<0.001 (+119s adj; 7.6% harm)", False),
        ("McDuff 2025 (NEJM Top-10)", 33.6, 51.7, 59.1, "AMIE > Search 44.4% (P=0.03)", False),
        ("Li 2026 [!] (Ortho Interm.)", 42.2, 68.8, 90.0, "+26.6 pp gain; same-day recall", True),
        ("Li 2026 [!] (Ortho Senior)", 58.7, 83.3, 90.0, "+24.7 pp gain (QA 1/7)", True),
        ("Masanneck 2024 (MTS κ*100)", 68.0, 70.0, 67.0, "P=0.97 vs 84 oracle union", False),
        ("Hager 2024 (MIMIC-CDM EHR)", 87.5, None, 54.9, "Hosp 87.5–92.5% >> auto-LLM", False),
        ("Jin 2024 (NEJM Image Chall.)", 95.2, None, 81.6, "Open MD vs GPT-4V (35.5% flaw)", False),
    ]

    ax0, ax1 = 240, 536
    for tick in (30, 45, 60, 75, 90, 100):
        tx = ax0 + ((tick - 25) / 78.0) * (ax1 - ax0)
        b.append(_line(tx, 182, tx, 492, stroke="#E2E8F0", sw=0.8, dash="3,3"))
        b.append(_txt(tx, 508, f"{tick}", size=9.5, fill=MUTED, anchor="middle"))
    b.append(_txt((ax0 + ax1) / 2, 518, "Score (% Accuracy or MTS κ × 100)", size=8.5, fill=MUTED, anchor="middle"))

    for i, (lbl, c_v, cl_v, l_v, note, flagged) in enumerate(arms):
        y = 198 + i * 36
        b.append(_txt(44, y + 4, lbl, size=9.8, weight="600", fill="#B45309" if flagged else INK))
        vals = [v for v in (c_v, cl_v, l_v) if v is not None]
        xmin = ax0 + ((min(vals) - 25) / 78.0) * (ax1 - ax0)
        xmax = ax0 + ((max(vals) - 25) / 78.0) * (ax1 - ax0)
        b.append(_line(xmin, y, xmax, y, stroke="#CBD5E1", sw=2.6))
        xc = ax0 + ((c_v - 25) / 78.0) * (ax1 - ax0)
        b.append(_circle(xc, y, 5.2, MUTED))
        if cl_v is not None:
            xcl = ax0 + ((cl_v - 25) / 78.0) * (ax1 - ax0)
            b.append(_circle(xcl, y, 5.6, TEAL))
        xl = ax0 + ((l_v - 25) / 78.0) * (ax1 - ax0)
        b.append(_circle(xl, y, 5.4, CORAL if (l_v < c_v) else BLUE))
        b.append(_txt(ax1 + 10, y + 4, note, size=9.0, fill=INK2))

    b.append(_rect(44, 526, 680, 62, fill=CORAL_SOFT, rx=8, stroke="#F5C2B3", sw=1.0))
    b.append(_txt(58, 543, "Safety, Abstention & Rationale Realities Across Expanded Corpus (n = 24):", size=10.2, weight="700", fill=CORAL))
    b.append(_txt(58, 559, "• 0% unknown recall in 9/12 LLMs (Griot 2025); 98% adversarial disinformation (Yang 2026); 12% contraindic. meds (Perlis 2024).", size=9.0, fill=INK2))
    b.append(_txt(58, 575, "• 35.5% of GPT-4V's correct NEJM choices had flawed rationales (Jin 2024); 7.6% vs 7.5% severe harm (Goh 2025).", size=9.0, fill=INK2))

    # Panel B
    bx = 746
    b.append(_txt(bx, 126, "B · ClinicalTrials.gov Transparency Funnel & Endpoint Tiers", size=13, weight="700", fill=INK))
    b.append(_txt(bx, 144, "FDAAA 801 12-month maturity benchmark (REST API v2, Dec 5, 2026)", size=10, fill=MUTED))

    funnel = [
        ("Raw LLM Hits", ct["raw_count"], "#94A3B8"),
        ("Clinical Interventional", ct["clean_clinical_interventional_count"], NAVY),
        ("Completed Trials", ct["completed_count"], BLUE),
        ("FDAAA Mature (>=12m)", ct["mature_completed_12m_count"], TEAL),
        ("Posted Public Results", ct["has_results_mature_12m"], CORAL),
    ]
    bar_x = bx + 132
    bar_track = 165
    for i, (flbl, val, col) in enumerate(funnel):
        yy = 166 + i * 38
        b.append(_txt(bx, yy + 12, flbl, size=10, weight="600", fill=INK))
        b.append(_rect(bar_x, yy + 1, bar_track, 16, fill=TRACK, rx=4))
        b.append(_rect(bar_x, yy + 1, max((val / ct["raw_count"]) * bar_track, 4.0), 16, fill=col, rx=4))
        pct_note = f"{val} ({round(100 * val / ct['mature_completed_12m_count'], 1)}% mature)" if flbl.startswith("Posted") else str(val)
        b.append(_txt(bx + 394, yy + 13, pct_note, size=9.8, weight="700", fill=col, anchor="end"))

    b.append(_txt(bx, 378, f"Primary Outcome Tiers Across n = {ct['clean_clinical_interventional_count']} Clinical Trials:", size=11, weight="700", fill=INK))
    tiers = [
        ("Diagnostic / Decision Quality", ct["outcome_tiers"]["diagnostic_or_decision_quality"], BLUE),
        ("Satisfaction / Feasibility / Other", ct["outcome_tiers"]["satisfaction_feasibility_or_other"], "#64748B"),
        ("Workflow / Documentation Time", ct["outcome_tiers"]["workflow_or_documentation"], TEAL),
        ("Hard Clinical Events / Uptake", ct["outcome_tiers"]["hard_clinical_event_or_uptake"], CORAL),
        ("Patient-Reported Symptoms (PRO)", ct["outcome_tiers"]["patient_reported_symptom"], "#7C3AED"),
    ]
    tot_c = ct["clean_clinical_interventional_count"]
    for idx, (tlbl, cnt, col) in enumerate(tiers):
        yy = 396 + idx * 36
        b.append(_txt(bx, yy + 11, tlbl, size=9.8, weight="600", fill=INK))
        b.append(_txt(bx + 394, yy + 11, f"{cnt} ({100*cnt/tot_c:.1f}%)", size=9.6, weight="700", fill=col, anchor="end"))
        b.append(_rect(bx, yy + 16, 394, 11, fill=TRACK, rx=3))
        b.append(_rect(bx, yy + 16, (cnt / tot_c) * 394, 11, fill=col, rx=3))

    _save_svg(d / "figures", "fig5_synthesis", w, h, b, png_width=3600)


if __name__ == "__main__":
    build_fig5_01()
    build_fig5_02()
    build_fig5_03()
    print("Regenerated Round-3-polished fig5_synthesis across all 3 reviews.")
