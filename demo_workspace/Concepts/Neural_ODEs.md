---
title: Neural ODEs
---

# Definition

Neural Ordinary Differential Equations parameterize the continuous-time derivative of a latent or physiological state $\mathbf{h}(t)$ with a neural network and integrate trajectories numerically:

$$\mathbf{h}(t_1) = \mathbf{h}(t_0) + \int_{t_0}^{t_1} f(\mathbf{h}(t), t; \phi)\, dt$$

Gradients can be computed in $\mathcal{O}(1)$ memory via the continuous adjoint state $\mathbf{a}(t) = \frac{\partial \mathcal{L}}{\partial \mathbf{h}(t)}$:

$$\frac{d\mathbf{a}(t)}{dt} = -\mathbf{a}(t)^\top \frac{\partial f(\mathbf{h}(t), t; \phi)}{\partial \mathbf{h}}$$

## Connection to Hybrid Models

Pure Neural ODEs handle irregular sampling naturally, while [[Concepts/Hybrid_Modeling|Hybrid Modeling]] anchors their drift with mechanistic conservation equations.

# Connections

- [[Concepts/Hybrid_Modeling|Hybrid Modeling]]
- [[Papers/Hybrid_Neural_ODEs|Hybrid Neural ODEs]]
- [[Projects/Hybrid_Neural_ODEs_Benchmark|Hybrid Neural ODEs Benchmark]]
