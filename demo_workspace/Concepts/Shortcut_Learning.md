---
title: Shortcut Learning
---

# Definition

Shortcut learning occurs when an empirical risk minimizer achieves low training loss by relying on spurious features $X_{\text{spur}}$ (e.g., hospital scanner brand, portable X-ray tags, or ward timing) rather than causal pathology features $X_{\text{causal}}$. Across environments $e \in \mathcal{E}$:

$$R_e(f) = \mathbb{E}_{(X, Y) \sim P_e}\!\left[\ell(f(X), Y)\right], \qquad P_{\text{train}}(X_{\text{spur}} \mid Y) \neq P_{\text{test}}(X_{\text{spur}} \mid Y)$$

Because $P_e(Y \mid X_{\text{causal}})$ remains invariant while $P_e(Y \mid X_{\text{spur}})$ flips across deployment sites, in-distribution AUROC severely overestimates external clinical reliability.

# Connections

- [[Concepts/Structural_Causal_Models|Structural Causal Models]]
- [[Concepts/Conformal_Prediction|Conformal Prediction]]
- [[Concepts/Epistemic_Uncertainty|Epistemic Uncertainty]]
- [[Papers/Shortcut_Learning_Medical_AI|Shortcut Learning in Medical AI]]
- [[Projects/Trustworthy_Clinical_AI|Trustworthy Clinical AI]]
