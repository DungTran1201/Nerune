---
id: ENG-INDEX
title: Engineering Governance & Development Standards Index
domain: engineering
owner: project-manager
status: verified
last_updated: 2026-11-29
---

# Engineering Governance (`docs/engineering/`)

## Purpose
Stores canonical engineering standards for Git/GitHub execution, branching, commits, pull requests, semantic versioning, CI quality gates, and multi-role agent coordination.

## Contents & Naming Rules
- [`DEVELOPMENT-AND-GIT-GOVERNANCE.md`](DEVELOPMENT-AND-GIT-GOVERNANCE.md) (`ENG-GIT-GOV`): Authoritative GitHub Flow branching, Conventional Commits, PR review policy, Semantic Versioning, and 11-step Development Execution Protocol.
- [`CODE-STANDARDS.md`](CODE-STANDARDS.md) (`ENG-CODE-STANDARDS`): Clean Code, SOLID, Design Patterns, process boundaries, error handling, and automated review thresholds.
- Related release & agent governance pointers (single source of truth — never duplicate):
  - Release compliance: [`DEVELOPMENT-AND-GIT-GOVERNANCE.md`](DEVELOPMENT-AND-GIT-GOVERNANCE.md) (`ENG-GIT-GOV`) & [`.agents/workflows/release-lifecycle.md`](../../.agents/workflows/release-lifecycle.md)
  - Agent RACI, DoR/DoD & Handoffs: [`.agents/workflows/README.md`](../../.agents/workflows/README.md)
  - Work Item tracking & phase reports: [`docs/planning/README.md`](../planning/README.md) (`PLAN-INDEX`)

## Agent Responsibilities
- **Before starting any Work Item**: Read `ENG-GIT-GOV`, verify `git status` & branch, and ensure work runs on a scoped `<type>/<WORK-ITEM>-<slug>` branch.
- **When updating governance**: Keep rules synchronized with `scripts/governance/validate_repo.py` and `.github/` templates without creating duplicate policy files.
