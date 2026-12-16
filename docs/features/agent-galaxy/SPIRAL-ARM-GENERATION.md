---
id: FEAT-AGX-SPIRAL
title: "SOLARIS Andromeda Agent Galaxy — Spiral Arm & Density Architecture"
domain: features
status: verified
last_updated: 2026-12-10
owner: system-architect
---

# Spiral Arm, Core, Cluster, Dust & Halo Generation

Implemented in `apps/desktop/src/workspace/galaxy/engine/AndromedaGalaxy.ts` using deterministic seeded PRNG (`createSeededRng`), `GalaxyDensityProfile`, and GPU vertex-shader animation.

## 1. Configurable `GalaxyDensityProfile` & Quality Tiers

| Preset | Total Andromeda Points | Clusters / Diffuse Clouds | Intended GPU Envelope |
|---|---|---|---|
| `performance` | `99,185` | `36` | Integrated / battery-saving laptops |
| `balanced` (default) | `182,800` | `64` | Mid-range discrete & modern desktop GPUs |
| `cinematic` | `252,521` | `88` | High-detail showcase & wide displays |

Switching presets via `GalaxyEngine.setQualityLevel()` regenerates `BufferGeometry` deterministically from the same seed and disposes replaced buffers cleanly without rebuilding `WebGLRenderer`.

## 2. Realistic M31 Distribution (No Additive Hotspot Beads)

$$r(\theta) = r_0 \cdot \exp(b \cdot \theta), \qquad \text{armOffset}(k) = \frac{2\pi k}{2} \quad (k \in \{0, 1\})$$

- **Starlight Continuum Layer (`5,200` elongated ellipsoidal patches)**: Low-alpha soft unresolved starlight continuum along the spiral ridge giving real-sky milky luminosity behind resolved stars.
- **Primary Asymmetric Spiral Arms (`76,000 * spiralArmDensity`) + Spurs (`18,000 * spiralArmDensity`)**: Continuous multi-frequency sinusoidal flocculation waves & 6 feathered spurs spanning `110..1600`.
- **Exponential Continuous Disk (`26,000 * innerDiskDensity`) & Inter-Arm (`9,200 * interArmDensity`)**: Broad density-wave distribution with low per-star additive alpha (`0.09..0.42`) and diffuse broad clouds (`spreadR = 46..180`) so overlapping stars never clip into artificial white beads.
- **Multi-Depth Dust Rifts (`9,000`) & Asymmetric Nebulae (`4,800`) + Halo (`7,800`) & Circular-PSF Deep Space (`4,800`)**: Strictly radial/elliptical shader discards prevent any square `GL_POINTS` edges.
