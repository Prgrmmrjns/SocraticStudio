---
title: Shortcut Learning and Spurious Correlations in Medical AI
authors:
  - Clara Kowalski
  - Devon Brooks
  - Kenji Takahashi
year: 2025
venue: Open Workshop on Robust Clinical Machine Learning
status: to-read
suggested: true
source_pdf: "[[Sources/shortcut_learning_medical_ai.pdf]]"
projects:
  - "[[Projects/Trustworthy_Clinical_AI]]"
  - "[[Projects/Hybrid_Neural_ODEs_Benchmark]]"
concepts:
  - "[[Concepts/Shortcut_Learning]]"
  - "[[Concepts/Structural_Causal_Models]]"
  - "[[Concepts/Conformal_Prediction]]"
  - "[[Concepts/Epistemic_Uncertainty]]"
related:
  - "[[Papers/DoPFN_Causal_ICL]]"
  - "[[Papers/Conformal_Tabular_FMs]]"
why: Formalizes hospital-site and acquisition-device shortcuts using causal graphs and tests whether conformal abstention catches external-site failures.
---

# Summary

Dissects why high-AUROC medical classifiers degrade sharply across external hospitals: models exploit low-complexity [[Concepts/Shortcut_Learning|shortcuts]] (scanner artifacts, ward prevalence, protocol timestamps) whose correlation with disease flips outside the training environment.

# Key Concepts

- [[Concepts/Shortcut_Learning|Shortcut Learning]]
- [[Concepts/Structural_Causal_Models|Structural Causal Models]]
- [[Concepts/Conformal_Prediction|Conformal Prediction]]
- [[Concepts/Epistemic_Uncertainty|Epistemic Uncertainty]]

# Notes

- Examine Eq. 1 on page 1 separating causal feature risk $X_{\text{causal}}$ from environment-dependent spurious risk $X_{\text{spur}}$.
- Inspect Figure 1 on page 2 showing the hospital-confounded DAG and the external-site AUROC collapse.
- Review Table 1 on page 3 comparing ERM, group-DRO, and conformal abstention on external cohorts.
