---
id: D-SOL-002
title: "Solaris 3D Solar System Scene Graph"
domain: solaris
type: architecture
status: approved
owner: threejs-engineer
---

# Solaris 3D Solar System Scene Graph

```mermaid
graph TD
    Scene["SolarisScene (THREE.Scene)"]
    Scene --> Galaxy["GalaxyEnvironment"]
    Galaxy --> Stars["StarField (3x THREE.Points layers)"]
    Galaxy --> Nebula["NebulaBackdrop (Restrained sprite)"]

    Scene --> Root["SolarSystemRoot"]
    Root --> SunRoot["SunRoot (Overview Anchor)"]
    SunRoot --> SunMesh["SunMesh + CoronaGlow"]

    Root --> SysOrbit["SystemPlanetOrbit"]
    SysOrbit --> SysPath["OrbitPath (THREE.LineLoop)"]
    SysOrbit --> SysPivot["OrbitPivot (Inclination & AscendingNode)"]
    SysPivot --> SysAnchor["PlanetPositionAnchor (Orbital Translation)"]
    SysAnchor --> SysSpin["AxialRotationGroup (AxialTilt + Spin)"]
    SysSpin --> SysMesh["PlanetMesh + Ring + Atmosphere"]
    SysAnchor --> SysSats["SatelliteOrbitSystem (Sibling — No Axial Spin!)"]
    SysSats --> Sat1["system_info"]
    SysSats --> Sat2["resource_monitor"]
    SysSats --> Sat3["process_inspector"]

    Root --> FsOrbit["FilesystemPlanetOrbit"]
    FsOrbit --> FsPath["OrbitPath"]
    FsOrbit --> FsPivot["OrbitPivot"]
    FsPivot --> FsAnchor["PlanetPositionAnchor"]
    FsAnchor --> FsSpin["AxialRotationGroup"]
    FsSpin --> FsMesh["PlanetMesh + Atmosphere"]
    FsAnchor --> FsSats["SatelliteOrbitSystem (Sibling — No Axial Spin!)"]
    FsSats --> Sat4["directory_explorer"]
    FsSats --> Sat5["file_search"]
    FsSats --> Sat6["file_metadata"]
    FsSats --> Sat7["file_reader"]
```
