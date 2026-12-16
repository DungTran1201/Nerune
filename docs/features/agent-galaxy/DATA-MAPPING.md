---
id: FEAT-AGX-MAPPING
title: "SOLARIS Agent Galaxy — Domain Model & Resource Mapping"
domain: features
status: verified
last_updated: 2026-12-10
owner: system-architect
---

# Domain Model & Resource Mapping

## 1. Resource-to-Celestial Mapping

- **Agent Profile -> Central Star (`StarDefinition`)**:
  Maps `AgentProfile` (`name`, `description`, `personality`, `conversationalStyle`, `systemInstructions`, `preferredModel`, `preferredProvider`, `behaviorPreferences`) alongside stellar visual metadata (`spectralType`, `radius`, `rotationPeriod`, `rotationDirection`, `axialTilt`, `luminosity`).
- **Tools -> Planets & Satellites (`PlanetDefinition`, `ToolSatelliteDefinition`)**:
  Tools are grouped by `category` into Planets; each tool becomes a Moon/Satellite orbiting its category Planet.
  - F08 Companion tools are wrapped via `adaptF08ToolToGalaxy()` (`source: "f08-companion"`).
  - F13 SOLARIS tools are wrapped via `adaptF13SolarisToolToGalaxy()` (`source: "f13-solaris"`, `agentAuthorized: false` unless explicitly bound).
  - Demo tools are marked `source: "demo-fixture"` and `isDemo: true`.
- **Skills -> Inner Asteroid Belt (`AsteroidBeltDefinition` with `type: "skills"`)**:
  Each `SkillItem` maps 1-to-1 to an `AsteroidDefinition` keyed by stable `resourceId`. Orbital radius, angle, band index, size, and rotation axis are deterministically seeded via FNV-1a + Mulberry32 (`hashStringToUint32` + `createSeededRng`) so adding/removing one skill never shifts sibling asteroids.
- **Rules -> Outer Asteroid Belt (`AsteroidBeltDefinition` with `type: "rules"`)**:
  Each `RuleItem` maps 1-to-1 to an `AsteroidDefinition` outside all planetary orbits.
  - `scope === "global"` rules are placed on the outermost sentinel band with blue-tinted crystalline accent (`accentColorHex`) and larger silhouette.
  - `scope === "agent"` rules are placed on the inner-perimeter band with agent-specific ID attribution (`applicableAgentId`).

## 2. Spatial Containment & Uniqueness Validators

Implemented in `apps/desktop/src/workspace/galaxy/domain/star-system-model.ts`:

- `validateStarSystemClearance(system)`: Enforces strict ordering:
  `Star Radius < Skill Belt [inner, outer] < Planet[0..N] (periapsis/apoapsis ± Moon Envelope) < Rule Belt [inner, outer] < System Boundary`.
- `validateGalaxyLayoutUniqueness(systems)`: Computes `layoutSignature.signatureKey` (`planetCount`, `satelliteCountsPerPlanet`, `orbitBandProfile`, `skillBeltPattern`, `ruleBeltPattern`) and rejects duplicate system layouts.

## 3. Ten Deterministic Demo Star Systems

| # | System ID | System Name | Role | Spectral | Planets | Tools | Skills | Rules (Global+Agent) |
|---|---|---|---|---|---|---|---|---|
| 01 | `sys_researcher` | Researcher System | Nghiên cứu | `B` | 3 (`Research`, `Sources`, `Analysis`) | 10 | 6 | 5 (3+2) |
| 02 | `sys_developer` | Developer System | Phát triển phần mềm | `A` | 4 (`Backend`, `Frontend`, `Testing`, `DevOps`) | 14 | 5 | 6 (3+3) |
| 03 | `sys_data_engineer` | Data Engineer System | Kỹ thuật dữ liệu | `G` | 5 (`Ingestion`, `Processing`, `Storage`, `Quality`, `Lineage`) | 14 | 7 | 5 (3+2) |
| 04 | `sys_ai_engineer` | AI Engineer System | Kỹ thuật AI | `O` | 3 (`Models`, `Prompt`, `Evaluation`) | 10 | 4 | 5 (3+2) |
| 05 | `sys_security_analyst` | Security Analyst System | Phân tích bảo mật | `M` | 4 (`Threat Analysis`, `Access`, `Audit`, `Incident`) | 11 | 4 | 7 (3+4) |
| 06 | `sys_devops_engineer` | DevOps Engineer System | Hạ tầng và triển khai | `K` | 3 (`Infrastructure`, `CI/CD`, `Monitoring`) | 11 | 5 | 5 (3+2) |
| 07 | `sys_business_analyst` | Business Analyst System | Phân tích nghiệp vụ | `F` | 4 (`Requirements`, `Workflow`, `Documentation`, `Stakeholders`) | 9 | 4 | 5 (3+2) |
| 08 | `sys_qa_engineer` | QA Engineer System | Kiểm thử | `A` | 3 (`Test Design`, `Automation`, `Quality`) | 10 | 5 | 5 (3+2) |
| 09 | `sys_technical_writer` | Technical Writer System | Tài liệu kỹ thuật | `K` | 4 (`API Documentation`, `Knowledge`, `Guides`, `Glossaries`) | 9 | 4 | 5 (3+2) |
| 10 | `sys_system_architect` | System Architect System | Kiến trúc hệ thống | `O` | 5 (`Architecture`, `Integration`, `Governance`, `Observability`, `Resilience`) | 14 | 6 | 6 (3+3) |

When authenticated with live store agents (e.g., `Aiko`), `loadAgentGalaxy()` additionally maps live `CompanionRepository` agents (`LIVE`) alongside the 10 `DEMO` systems.
