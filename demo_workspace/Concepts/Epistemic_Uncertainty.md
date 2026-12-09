---
title: Epistemic Uncertainty
---

# Definition

Epistemic (reducible) uncertainty reflects incomplete knowledge over model parameters or causal structure $\psi$, as opposed to aleatoric (irreducible) observation noise. By the law of total variance:

$$\text{Var}(Y \mid x) = \underbrace{\mathbb{E}_{\psi \mid \mathcal{D}}\!\left[\text{Var}(Y \mid x, \psi)\right]}_{\text{Aleatoric uncertainty}} + \underbrace{\text{Var}_{\psi \mid \mathcal{D}}\!\left(\mathbb{E}[Y \mid x, \psi]\right)}_{\text{Epistemic uncertainty}}$$

## Role Across Methods

- In [[Concepts/In_Context_Learning|in-context foundation models]], epistemic spread reflects posterior disagreement over synthetic priors.
- In [[Concepts/Hybrid_Modeling|hybrid ODEs]], separating mechanistic parameter uncertainty from neural residual uncertainty prevents overconfident extrapolation.
- Pairing epistemic scores with [[Concepts/Conformal_Prediction|conformal prediction]] enables reliable abstention on shifted clinical cohorts.

# Connections

- [[Concepts/In_Context_Learning|In-Context Learning]]
- [[Concepts/Hybrid_Modeling|Hybrid Modeling]]
- [[Concepts/Conformal_Prediction|Conformal Prediction]]
- [[Concepts/Shortcut_Learning|Shortcut Learning]]
- [[Projects/Trustworthy_Clinical_AI|Trustworthy Clinical AI]]
