---
title: Hybrid Modeling
---

# Definition

Hybrid modeling couples a domain-specific mechanistic core $f_{\text{mech}}(y, u; \theta)$ with a regularized data-driven residual $g_{\text{NN}}(y, u; \phi)$ to preserve physical interpretability while capturing unmodeled dynamics:

$$\frac{dy}{dt} = f_{\text{mech}}(y, u; \theta) + g_{\text{NN}}(y, u; \phi), \qquad \mathcal{L}(\theta, \phi) = \mathcal{L}_{\text{data}}(y, \hat{y}) + \lambda \|\phi\|_2^2$$

## Core Failure Mode

Without structural regularization or orthogonality constraints, the flexible neural residual $g_{\text{NN}}$ can steal signal from $\theta$, breaking mechanistic identifiability under out-of-distribution forcing $u(t)$.

# Connections

- [[Concepts/Neural_ODEs|Neural ODEs]]
- [[Concepts/Conformal_Prediction|Conformal Prediction]]
- [[Concepts/Epistemic_Uncertainty|Epistemic Uncertainty]]
- [[Papers/Hybrid_Neural_ODEs|Hybrid Neural ODEs]]
- [[Projects/Hybrid_Neural_ODEs_Benchmark|Hybrid Neural ODEs Benchmark]]
