---
title: In-Context Learning
---

# Definition

In Prior-Data Fitted Networks (PFNs), in-context learning performs amortized Bayesian inference in a single transformer forward pass without updating model weights at test time:

$$q_\theta(y \mid x, \mathcal{D}_{\text{train}}) \approx \int p(y \mid x, \psi)\, p(\psi \mid \mathcal{D}_{\text{train}})\, d\psi$$

Pre-training minimizes expected negative log-likelihood across synthetic datasets drawn from a structural prior $p(\psi)$:

$$\mathcal{L}(\theta) = \mathbb{E}_{\psi \sim p(\psi),\, (\mathcal{D}_{\text{train}}, x, y) \sim p(\cdot \mid \psi)}\!\left[-\log q_\theta(y \mid x, \mathcal{D}_{\text{train}})\right]$$

## Trade-offs

- Instant zero-shot adaptation on small tabular cohorts, with [[Concepts/Epistemic_Uncertainty|epistemic uncertainty]] shaped by the synthetic prior.
- Vulnerable to prior misspecification; pairing with [[Concepts/Conformal_Prediction|conformal prediction]] restores finite-sample coverage guarantees.

# Connections

- [[Concepts/Graph_Surgery_Do_Operator|Graph Surgery & Do-Operator]]
- [[Concepts/Conformal_Prediction|Conformal Prediction]]
- [[Concepts/Epistemic_Uncertainty|Epistemic Uncertainty]]
- [[Papers/DoPFN_Causal_ICL|DoPFN: In-Context Causal Inference]]
- [[Papers/Conformal_Tabular_FMs|Conformal Tabular FMs]]
