---
title: Hybrid Neural ODEs Benchmark
status: active
---

# Overview

Evaluating parallel mechanistic-neural differential equation models $\frac{dy}{dt} = f_{\text{mech}}(y, u; \theta) + g_{\text{NN}}(y, u; \phi)$ on physiological and dynamical systems under out-of-distribution dosing and protocol shifts.

## Benchmark Design

- **Identifiability stress test:** Compare unregularized vs. $L_2$-penalized neural residuals on whether mechanistic parameters $\theta$ are absorbed by $g_{\text{NN}}$.
- **Shift robustness:** Measure rollout drift and calibration error under shifted forcing inputs $u(t)$ and shortcut confounders.

# Core Papers

- [[Papers/Hybrid_Neural_ODEs|Hybrid Neural Ordinary Differential Equations for Physiological Dynamics]]
- [[Papers/Shortcut_Learning_Medical_AI|Shortcut Learning and Spurious Correlations in Medical AI]]

# Related Concepts

- [[Concepts/Hybrid_Modeling|Hybrid Modeling]]
- [[Concepts/Neural_ODEs|Neural ODEs]]
- [[Concepts/Shortcut_Learning|Shortcut Learning]]
- [[Concepts/Epistemic_Uncertainty|Epistemic Uncertainty]]
