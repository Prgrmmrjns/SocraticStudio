---
title: "DoPFN: In-Context Causal Inference with Prior-Data Fitted Networks"
authors:
  - Elena Vance
  - Marcus Lindholm
  - Priya Nair
year: 2025
venue: Open ML Symposium on Causal Foundation Models
status: reading
suggested: true
source_pdf: "[[Sources/dopfn_causal_icl.pdf]]"
projects:
  - "[[Projects/Causal_Tabular_FMs]]"
  - "[[Projects/Trustworthy_Clinical_AI]]"
concepts:
  - "[[Concepts/Structural_Causal_Models]]"
  - "[[Concepts/Graph_Surgery_Do_Operator]]"
  - "[[Concepts/In_Context_Learning]]"
  - "[[Concepts/Epistemic_Uncertainty]]"
related:
  - "[[Papers/Conformal_Tabular_FMs]]"
  - "[[Papers/Shortcut_Learning_Medical_AI]]"
why: Tests whether amortized in-context Bayesian inference over synthetic SCMs can estimate interventional CATE without per-dataset retraining.
---

# Summary

DoPFN trains a transformer meta-model on millions of synthetic datasets sampled from randomized [[Concepts/Structural_Causal_Models|Structural Causal Models]] (SCMs) paired with mutilated interventional distributions under [[Concepts/Graph_Surgery_Do_Operator|do(T = t)]]. At test time, given an observational context dataset $\mathcal{D}_{\text{obs}}$, a single forward pass approximates the posterior predictive CATE:

$$\widehat{\tau}(x) = \mathbb{E}_{q_\theta}[Y \mid x, \text{do}(T=1), \mathcal{D}_{\text{obs}}] - \mathbb{E}_{q_\theta}[Y \mid x, \text{do}(T=0), \mathcal{D}_{\text{obs}}]$$

# Key Concepts

- [[Concepts/Structural_Causal_Models|Structural Causal Models]]
- [[Concepts/Graph_Surgery_Do_Operator|Graph Surgery & Do-Operator]]
- [[Concepts/In_Context_Learning|In-Context Learning]]
- [[Concepts/Epistemic_Uncertainty|Epistemic Uncertainty]]

# Notes

- Check Eq. 1 and Eq. 2 on page 1 for the synthetic SCM prior factorization and cross-entropy meta-training objective over mutilated targets.
- Inspect Figure 1 on page 2 comparing observational conditioning $P(Y \mid T, X)$ against graph-surgery intervention $P(Y \mid \text{do}(T), X)$.
- Table 1 on page 3 highlights sensitivity when hidden confounding exceeds the prior support.

# Socratic Dialogue Summary

- Amortizing [[Concepts/Graph_Surgery_Do_Operator|graph surgery]] into [[Concepts/In_Context_Learning|in-context learning]] eliminates per-dataset doubly robust fitting, but shifts the identifiability burden directly onto the synthetic SCM prior distribution.
- Posterior predictive spread captures [[Concepts/Epistemic_Uncertainty|epistemic uncertainty]] only for structural mechanisms covered by the prior; unmodeled confounders cause silent overconfidence unless paired with sensitivity bounds.
