# Agent Role Directory

This directory defines **16 non-overlapping agent profiles** standardized under a 9-section governance template (8 Core Roles + 8 Specialist Roles).

## 1. Core Roles (8)
| Role | Profile | Primary Domain |
|---|---|---|
| Project Manager | [project-manager.md](project-manager.md) | Scope, milestones, RACI coordination |
| Business Analyst | [business-analyst.md](business-analyst.md) | Requirements, user flows, acceptance criteria |
| Application Developer | [application-developer.md](application-developer.md) | TypeScript Control Plane, IPC, ToolExecutor |
| Fullstack Engineer | [fullstack-engineer.md](fullstack-engineer.md) | End-to-end Workspace UI + Store + Control Plane |
| Test Engineer | [test-engineer.md](test-engineer.md) | Automated Vitest & pytest suites |
| QA Engineer | [qa-engineer.md](qa-engineer.md) | Verification gates, manual OS checklists, sign-off |
| AI Engineer | [ai-engineer.md](ai-engineer.md) | Python Sidecar (`services/ai-runtime`), LLMs, prompts |
| Data Engineer | [data-engineer.md](data-engineer.md) | SQLite `vrm.db`, migrations, `schemas/`, memory pipeline |

## 2. Specialist Roles (8)
| Role | Profile | Primary Domain |
|---|---|---|
| System Architect | [system-architect.md](system-architect.md) | Process model, ADRs, component & protocol contracts |
| Security Engineer | [security-engineer.md](security-engineer.md) | Electron isolation, `safeStorage`, Auth, STRIDE |
| Electron Runtime Engineer | [electron-runtime-engineer.md](electron-runtime-engineer.md) | Dual windows, transparency, tray, shortcuts, bounds |
| Vue UI Engineer | [vue-ui-engineer.md](vue-ui-engineer.md) | Design tokens, Workspace views, WCAG accessibility |
| VRM Avatar Engineer | [vrm-avatar-engineer.md](vrm-avatar-engineer.md) | Three.js + `@pixiv/three-vrm`, idle motion, GPU cleanup |
| Performance Engineer | [performance-engineer.md](performance-engineer.md) | Sidecar latency/RSS benchmarks, WebGL frame pacing |
| DevOps / SRE Engineer | [devops-sre.md](devops-sre.md) | CI workflows, governance validation scripts, builds |
| Technical Writer | [technical-writer.md](technical-writer.md) | Domain docs, Mermaid `.md` diagrams, catalog |

## Consolidated Legacy Profiles
- `product-analyst copy.md` and `product-analyst.md` -> consolidated into [business-analyst.md](business-analyst.md)
- `desktop-architect.md`, `solution-architect.md`, `operation-dev.md`, `operation-dev-orchestrator.md` -> consolidated into [system-architect.md](system-architect.md) and [project-manager.md](project-manager.md)
- `application-security-reviewer.md`, `auth-security-reviewer.md` -> consolidated into [security-engineer.md](security-engineer.md)
- `desktop-integration-engineer.md` -> consolidated into [application-developer.md](application-developer.md)
- `design-system-reviewer.md` -> consolidated into [vue-ui-engineer.md](vue-ui-engineer.md)
- `qa-evaluation-engineer.md`, `qa-release-engineer.md` -> separated cleanly into [test-engineer.md](test-engineer.md) and [qa-engineer.md](qa-engineer.md)
