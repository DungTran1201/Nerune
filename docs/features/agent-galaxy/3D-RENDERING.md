---
id: FEAT-AGX-3D
title: "SOLARIS Agent Galaxy — 3D Rendering, Orbits & Performance"
domain: features
status: verified
last_updated: 2026-12-10
owner: system-architect
---

# 3D Rendering, Orbital Mechanics & Performance Optimization

## 1. Keplerian Orbital Simulation (`OrbitSystem.ts`)

Instead of incremental frame-dependent rotation, planetary and satellite positions are evaluated directly from `simulationTimeSeconds`:

$$M = M_0 + \frac{2\pi}{T} \cdot t_{\text{sim}}, \qquad M = E - e \sin E$$

1. `solveKeplerEquation(M, e)` runs up to 7 Newton-Raphson iterations to achieve residual $|E - e \sin E - M| < 10^{-10}$ for $e \le 0.85$.
2. Orbital-plane coordinates $(a(\cos E - e),\, a\sqrt{1 - e^2}\sin E)$ are rotated successively by argument of periapsis ($\omega$), orbital inclination ($i$), and longitude of ascending node ($\Omega$).
3. Frame delta is clamped at `MAX_GALAXY_FRAME_DELTA_SECONDS = 0.05` so Pause/Resume or background tab throttling never causes orbital leaps.

## 2. Scene Graph & Decoupled Axial Spin (`StarSystemScene.ts`)

```text
StarSystemScene.root (system.orbit.position)
├── starRoot (axialTilt) -> starMesh (rotates by star.rotationPeriod & direction) + glowSprite + starHitMesh
├── skillBelt.group -> THREE.InstancedMesh (IcosahedronGeometry, resourceId-indexed) + guideLines
├── ruleBelt.group -> THREE.InstancedMesh (OctahedronGeometry, resourceId-indexed) + guideLines
├── boundaryRing (LineLoop)
└── planetOrbitRoot[]
    ├── orbitLine (LineLoop)
    └── positionAnchor (Kepler translation ONLY)
        ├── axialRotationGroup (axialTilt + spin) -> planetMesh + atmosphereMesh + optional ringMesh
        ├── selectionHalo
        ├── hitMesh
        └── satelliteSystemGroup (sibling of spin — never inherits planet rotation)
            └── satGroup[] -> satMesh (independent spin) + orbitLine + selectionRing + hitMesh
```

## 3. Instanced Asteroid Synchronization (`AsteroidBelt.ts`)

- Inner Skill Belts use `IcosahedronGeometry`; Outer Rule Belts use `OctahedronGeometry` with distinct metallic/roughness and per-instance colors (`instanceColor`) differentiating `global` vs `agent` rules.
- `diffAsteroidBeltItems(prev, next)` keys strictly on `resourceId` (never array index).
- Adding/removing a Skill or Rule adds/removes only the corresponding asteroid instance while preserving exact `orbitalRadius`, `orbitalAngle`, `size`, and `rotationAxis` for all unaffected asteroids.

## 4. Pooled Lighting, Shared Geometry & LOD (`GalaxyLighting.ts`, `GalaxyLOD.ts`, `CelestialBody.ts`)

- **Pooled Lighting**: `GalaxyLighting` maintains 3 global fill lights (`AmbientLight`, `HemisphereLight`, `DirectionalLight`) plus **1 pooled `PointLight`** (with `512x512` shadow map) moved dynamically to the currently focused Star System. Active light count never exceeds **4** across 10+ systems.
- **Shared Geometries & Textures**: `SharedCelestialResources` pools unit sphere, ring, hit-target, and asteroid geometries plus cached `CanvasTexture` instances across all systems.
- **3-Tier LOD (`resolveSystemLODPolicy`)**:
  - `overview`: Shows star cores, glows, planet markers, and boundary rings; hides satellites, asteroid belts, and orbit clutter.
  - `focused`: Enables full planetary detail, moons, both asteroid belts, orbit rings, and pooled star `PointLight` + shadows for the active system.
  - `peripheral`: Compresses non-focused systems to low-detail star cores + dimmed glow when zoomed into another system.

## 5. Camera Rig (`GalaxyCamera.ts`)

- Supports Orbit, Pan (clamped to galaxy bounds), Zoom (anti-clipping `activeMinDistance` prevents clipping inside stars/planets), Focus Overview/System/Star/Planet/Resource, Reset Camera, and smooth left-framing shift (`inspectorShiftFactor`) so the right-hand Inspector drawer never obscures the focused target.
