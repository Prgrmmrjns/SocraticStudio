---
title: Graph Surgery & Do-Operator
---

# Definition

An atomic intervention $\text{do}(T = t)$ modifies an [[Concepts/Structural_Causal_Models|SCM]] by deleting all incoming arrows into $T$ (yielding the mutilated graph $\mathcal{G}_{\overline{T}}$) and replacing its structural assignment with the constant $T := t$. When confounders $Z$ satisfy the backdoor criterion, the interventional distribution obeys the adjustment formula:

$$P(Y = y \mid \text{do}(T = t)) = \sum_{z} P(Y = y \mid T = t, Z = z)\, P(Z = z)$$

## Key Distinction

Observational conditioning $P(Y \mid T = t)$ absorbs selection bias through $Z \to T$, whereas $\text{do}(T = t)$ severs $Z \to T$ and isolates the causal effect.

# Connections

- [[Concepts/Structural_Causal_Models|Structural Causal Models]]
- [[Concepts/In_Context_Learning|In-Context Learning]]
- [[Papers/DoPFN_Causal_ICL|DoPFN: In-Context Causal Inference]]
- [[Projects/Causal_Tabular_FMs|Causal Tabular Foundation Models]]
