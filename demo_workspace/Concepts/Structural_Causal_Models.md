---
title: Structural Causal Models
---

# Definition

A Structural Causal Model (SCM) is a tuple $\mathcal{M} = (\mathbf{U}, \mathbf{V}, \mathbf{F}, P(\mathbf{U}))$ specifying exogenous noise variables $\mathbf{U}$, endogenous variables $\mathbf{V}$, and deterministic structural assignments:

$$V_i := f_i(\text{PA}_i, U_i), \qquad i = 1, \dots, d$$

The induced causal graph $\mathcal{G}$ encodes direct causal parents $\text{PA}_i$ and supports both observational queries and interventional reasoning via [[Concepts/Graph_Surgery_Do_Operator|Graph Surgery]].

## Why It Matters

- Separates stable physical or clinical mechanisms from dataset-specific [[Concepts/Shortcut_Learning|shortcuts]].
- Defines the generative prior used by amortized causal foundation models such as [[Papers/DoPFN_Causal_ICL|DoPFN]].

# Connections

- [[Concepts/Graph_Surgery_Do_Operator|Graph Surgery & Do-Operator]]
- [[Concepts/Shortcut_Learning|Shortcut Learning]]
- [[Papers/DoPFN_Causal_ICL|DoPFN: In-Context Causal Inference]]
- [[Papers/Shortcut_Learning_Medical_AI|Shortcut Learning in Medical AI]]
- [[Projects/Causal_Tabular_FMs|Causal Tabular Foundation Models]]
