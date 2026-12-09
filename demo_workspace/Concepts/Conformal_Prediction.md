---
title: Conformal Prediction
---

# Definition

Split conformal prediction converts any base predictor's nonconformity scores $\{s_i = s(X_i, Y_i)\}_{i=1}^n$ on a held-out calibration set into finite-sample prediction sets $\mathcal{C}(X_{n+1}) = \{y : s(X_{n+1}, y) \le \hat{q}_{1-\alpha}\}$ where:

$$\hat{q}_{1-\alpha} = \text{Quantile}\!\left(\frac{\lceil (n + 1)(1 - \alpha) \rceil}{n};\, \{s_1, \dots, s_n\}\right)$$

Under exchangeability of $(X_1, Y_1), \dots, (X_{n+1}, Y_{n+1})$, split conformal prediction guarantees distribution-free marginal coverage:

$$\mathbb{P}\!\left(Y_{n+1} \in \mathcal{C}(X_{n+1})\right) \ge 1 - \alpha$$

## Limitations Under Shift

When hospital acquisition or covariate shifts break exchangeability (as in [[Concepts/Shortcut_Learning|Shortcut Learning]]), unweighted split conformal coverage can degrade on minority subgroups.

# Connections

- [[Concepts/In_Context_Learning|In-Context Learning]]
- [[Concepts/Epistemic_Uncertainty|Epistemic Uncertainty]]
- [[Concepts/Shortcut_Learning|Shortcut Learning]]
- [[Papers/Conformal_Tabular_FMs|Conformal Tabular FMs]]
- [[Projects/Trustworthy_Clinical_AI|Trustworthy Clinical AI]]
