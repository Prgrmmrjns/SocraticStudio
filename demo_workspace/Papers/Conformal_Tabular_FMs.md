---
title: Calibration and Conformal Prediction for Tabular Foundation Models
authors:
  - Demo Author C
  - Demo Author D
year: 2026
venue: Sample Conference on Reliable ML
status: done
readDate: "2026-10-22"
suggested: false
source_pdf: "[[Sources/tabular_foundation_calibration.pdf]]"
projects:
  - "[[Projects/Causal_Tabular_FMs]]"
  - "[[Projects/Trustworthy_Clinical_AI]]"
concepts:
  - "[[Concepts/Conformal_Prediction]]"
  - "[[Concepts/In_Context_Learning]]"
  - "[[Concepts/Epistemic_Uncertainty]]"
  - "[[Concepts/Hybrid_Modeling]]"
related:
  - "[[Papers/DoPFN_Causal_ICL]]"
  - "[[Papers/Hybrid_Neural_ODEs]]"
why: Demonstrates how split conformal wrappers add finite-sample coverage guarantees to zero-shot tabular foundation models.
---

# Summary

Evaluates split [[Concepts/Conformal_Prediction|conformal prediction]] as a post-hoc wrapper for [[Concepts/In_Context_Learning|in-context]] tabular foundation models to guarantee finite-sample marginal coverage $1 - \alpha$ under exchangeability.

# Key Concepts

- [[Concepts/Conformal_Prediction|Conformal Prediction]]
- [[Concepts/In_Context_Learning|In-Context Learning]]
- [[Concepts/Epistemic_Uncertainty|Epistemic Uncertainty]]
- [[Concepts/Hybrid_Modeling|Hybrid Modeling]]

# Notes

- Review Eq. 1 and Eq. 2 on page 1 for the finite-sample quantile threshold $\hat{q}_{1-\alpha}$.
- Compare the uncalibrated vs. conformal coverage curves in Figure 1 on page 2.

# Socratic Dialogue Summary

- Split [[Concepts/Conformal_Prediction|conformal prediction]] corrects miscalibrated in-context logits without retraining, guaranteeing $\mathbb{P}(Y_{n+1} \in \mathcal{C}(X_{n+1})) \ge 1 - \alpha$ marginally on exchangeable test points.
- Marginal guarantees do not imply subgroup or covariate-shift conditional coverage; combining conformal wrappers with [[Concepts/Epistemic_Uncertainty|epistemic uncertainty]] weighting and [[Concepts/Hybrid_Modeling|mechanistic priors]] improves adaptivity under shift.
