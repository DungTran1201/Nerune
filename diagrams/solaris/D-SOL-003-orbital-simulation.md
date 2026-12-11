---
id: D-SOL-003
title: "Solaris Planetary & Satellite Orbital Simulation"
domain: solaris
type: flowchart
status: approved
owner: threejs-engineer
---

# Solaris Planetary & Satellite Orbital Simulation

```mermaid
flowchart LR
    Clock["SimulationClock\n(dt clamped <= 50ms)"] --> Motion["AdaptiveMotionController\n(Interpolated Multipliers)"]
    Motion -->|"planetOrbitMult * dt"| PlanetPhase["Update Planet Orbital Phase\ntheta = (theta + speed * mult * dt) mod 2pi"]
    PlanetPhase --> Ellipse["Compute 3D Elliptical Position\nx = a*cos(theta)-a*e, z = b*sin(theta)\nRotate by inclination & ascendingNode"]
    Ellipse --> Anchor["Update PlanetPositionAnchor.position"]

    Motion -->|"axialSpinMult * dt"| Axial["Update AxialRotationGroup.rotation.y"]

    Motion -->|"satOrbitMult * dt"| SatCheck{"Planet Focused?"}
    SatCheck -->|No| HideSats["SatelliteOrbitSystem.visible = false"]
    SatCheck -->|Yes| ShowSats["SatelliteOrbitSystem.visible = true\nUpdate each satellite orbital phase"]
    ShowSats --> SatPos["Position Satellite around PlanetPositionAnchor"]

    Anchor --> Matrices["Update World Matrices"]
    SatPos --> Matrices
    Matrices --> Cam["CameraController Follow Update"]
```
