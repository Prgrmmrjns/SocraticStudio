---
title: Hybrid Neural Ordinary Differential Equations for Physiological Dynamics
authors:
  - Demo Author A
  - Demo Author B
year: 2025
venue: Sample Journal of Computational Modeling
status: done
readDate: "2026-10-15"
suggested: false
source_pdf: "[[Sources/hybrid_ode_neural_nets.pdf]]"
projects:
  - "[[Projects/Hybrid_Neural_ODEs_Benchmark]]"
  - "[[Projects/Trustworthy_Clinical_AI]]"
concepts:
  - "[[Concepts/Hybrid_Modeling]]"
  - "[[Concepts/Neural_ODEs]]"
  - "[[Concepts/Epistemic_Uncertainty]]"
related:
  - "[[Papers/Conformal_Tabular_FMs]]"
why: Establishes the parallel mechanistic-plus-residual ODE baseline and L2 identifiability penalty for physiological trajectory modeling.
---

# Summary

This paper combines a mechanistic ODE core $f_{\text{mech}}(y, u; \theta)$ with a regularized neural residual $g_{\text{NN}}(y, u; \phi)$ to model physiological state trajectories:

$$\frac{dy}{dt} = f_{\text{mech}}(y, u; \theta) + g_{\text{NN}}(y, u; \phi)$$

# Key Concepts

- [[Concepts/Hybrid_Modeling|Hybrid Modeling]]
- [[Concepts/Neural_ODEs|Neural ODEs]]
- [[Concepts/Epistemic_Uncertainty|Epistemic Uncertainty]]

# Notes

- Check Eq. 1 and Eq. 2 on page 1 for the $L_2$ regularization penalty $\lambda \|\phi\|_2^2$ preventing parameter stealing from $\theta$.
- Figure 1 on page 2 illustrates the parallel summation before the numerical ODE solver.

# Socratic Dialogue Summary

- Penalizing the neural residual norm $\|\phi\|_2^2$ preserves mechanistic parameter identifiability only when $g_{\text{NN}}$ is approximately orthogonal to the structural span of $f_{\text{mech}}$.
- Under dosing-protocol shift, pure [[Concepts/Neural_ODEs|Neural ODEs]] diverge rapidly while [[Concepts/Hybrid_Modeling|hybrid ODEs]] stay bounded by conservation laws, though residual [[Concepts/Epistemic_Uncertainty|epistemic uncertainty]] still requires explicit quantification.
