---
id: D-SOL-010
title: "Solaris Three.js Resource Lifecycle"
domain: solaris
type: state
status: approved
owner: threejs-engineer
---

# Solaris Three.js Resource Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Unmounted
    Unmounted --> FallbackActive: WebGL2 & WebGL unavailable
    Unmounted --> Running: Canvas mounted + WebGLRenderer created + 1 RAF loop
    Running --> Running: ResizeObserver / Planet Switch / Overlay Open-Close (No scene recreate)
    Running --> Suspended: visibilitychange(hidden) or zero container size
    Suspended --> Running: visibilitychange(visible) (Reuses single RAF slot)
    Running --> Disposed: Component onBeforeUnmount -> dispose()
    Suspended --> Disposed: Component onBeforeUnmount -> dispose()
    FallbackActive --> Disposed: Component onBeforeUnmount
    Disposed --> [*]: RAF cancelled, listeners removed, geometries/materials/textures/renderer disposed
```
