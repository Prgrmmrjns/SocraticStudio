---
title: Causal Tabular Foundation Models
status: active
---

# Overview

Investigating whether prior-data fitted transformers can perform zero-shot interventional inference $P(Y \mid \text{do}(T = t), X)$ and well-calibrated uncertainty estimation across observational tabular benchmarks.

## Research Questions

1. When does synthetic structural prior pre-training generalize to unmeasured confounding or non-linear treatment heterogeneity?
2. How can split conformal wrappers tighten finite-sample coverage guarantees on top of in-context posterior predictive distributions?

# Core Papers

- [[Papers/DoPFN_Causal_ICL|DoPFN: In-Context Causal Inference with Prior-Data Fitted Networks]]
- [[Papers/Conformal_Tabular_FMs|Calibration and Conformal Prediction for Tabular Foundation Models]]

# Related Concepts

- [[Concepts/Structural_Causal_Models|Structural Causal Models]]
- [[Concepts/Graph_Surgery_Do_Operator|Graph Surgery & Do-Operator]]
- [[Concepts/In_Context_Learning|In-Context Learning]]
- [[Concepts/Conformal_Prediction|Conformal Prediction]]
- [[Concepts/Epistemic_Uncertainty|Epistemic Uncertainty]]
