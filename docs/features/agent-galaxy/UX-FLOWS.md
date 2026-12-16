---
id: FEAT-AGX-UX-FLOWS
title: "SOLARIS Agent Galaxy — Production UX Flows"
domain: features
status: implemented
last_updated: 2026-12-11
owner: system-architect
---

# Production UX Flows

## 1. Create Agent Flow
`Galaxy Overview` → `#galaxy-create-agent-btn` → `AgentCreationWorkbench` (`1. Identity & Model` [optional template, name, flexible role, connected provider/model] → `2. Skills & Tools` → `3. Effective Preview`) → `Save & Create Star System` → SQLite `POST /api/v1/agents` → incremental `GalaxyScene.sync` adds Star System → Camera / Inspector focuses newly created Star System.

## 2. Inspect & Configure Resources (3D + Accessible UI Parity)
- **Central Star / `Profile` Tab**: Edit profile fields with unsaved-changes state, `Start Conversation`, `Set Active Default`, `Clone`, `Save Template`, `Archive`, and `Delete` (with inline confirmation dialog).
- **Planet / `Tools` Tab**: View bound/ready/`not_executable`/disabled category counts; assign catalog tools without duplication; toggle per-agent binding; unassign without deleting catalog tools.
- **Satellite**: Inspect F08 vs metadata-only `NOT_EXECUTABLE` vs F13 isolated status, edit per-agent confirmation policy (`inherit` / `always`), and run **Authorized F08 Test** (with explicit confirmation checkbox when required).
- **Inner Asteroid Belt / `Skills` Tab**: Search, toggle per-agent activation, set priority / instruction override, assign catalog skills, create skills, import `.md`/`.txt` files, `Unassign` vs `Delete Definition`.
- **Outer Asteroid Belt / `Rules` Tab**: Search & scope filter (`All` | `Global` | `Agent`), toggle enabled, adjust priority, import `.md`/`.txt` with conflict detection, promote/restrict scope with explicit impact confirmation.
- **`Config` Tab (`EffectiveConfigInspector.vue`)**: Live server-verified effective skills/rules/allowed tools/ineligible tools/prompt preview + version snapshots + audit trail.
