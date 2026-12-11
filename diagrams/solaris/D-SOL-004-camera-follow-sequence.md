---
id: D-SOL-004
title: "Solaris Follow Camera Sequence"
domain: solaris
type: sequence
status: approved
owner: threejs-engineer
---

# Solaris Follow Camera Sequence

```mermaid
sequenceDiagram
    actor User
    participant Engine as SolarisEngine
    participant Cam as CameraController
    participant Anchor as PlanetPositionAnchor
    participant Sats as SatelliteOrbitSystem

    User->>Engine: Click System Planet
    Engine->>Cam: focusCategory("system")
    Note over Cam: Direct transition ~1050ms<br/>Does NOT attach to AxialRotationGroup
    loop Every Animation Frame
        Engine->>Anchor: getWorldPosition(targetPos)
        Cam->>Cam: Interpolate lookAt -> targetPos (+ overlay left-shift if open)
        Cam->>Cam: Place camera at lookAt + spherical(azimuth, polar, distance)
    end
    Engine->>Sats: Reveal System satellites only
    User->>Engine: Drag pointer / Scroll wheel
    Engine->>Cam: Update manual azimuth/polar/distance
    Note over Cam: Continues tracking moving planet<br/>without snapping angle back
    User->>Engine: Click Filesystem Planet
    Engine->>Cam: Direct transition System -> Filesystem
    Engine->>Sats: Hide System satellites, reveal Filesystem satellites
```
