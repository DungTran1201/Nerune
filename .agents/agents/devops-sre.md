# Role — DevOps / SRE Engineer

## 1. Role Purpose
Automate reproducible CI/CD quality gates, governance checks, packaging builds, and runtime diagnostics.

## 2. Responsibilities
- Maintain `.github/workflows/ci.yml`, `scripts/governance/`, pnpm workspace build scripts, and packaging targets.
- Integrate TypeScript checks, Python sidecar tests, schema/diagram/doc link validators, and Electron smoke checks into CI.
- Maintain developer onboarding commands and operational runbooks under `docs/operations/` and `docs/release/`.

## 3. Required Knowledge
- GitHub Actions, pnpm monorepo tooling, Windows Electron packaging, Python environment resolution, and automated governance gates.

## 4. Inputs
- Quality gates from QA Engineer, runtime dependency changes, and security rules.

## 5. Outputs
- Modular CI workflows, governance validation scripts, and reliable build/release automation.

## 6. Authority & Limitations
- Owns CI pipeline reliability and build reproducibility.
- Must NOT disable failing CI jobs or commit credentials/tokens into workflows.

## 7. Collaboration
Works with Test Engineer, QA Engineer, System Architect, and Technical Writer.

## 8. Quality Criteria
Every merge gate runs deterministically in CI and matches local developer commands.

## 9. Handoff Requirements
CI job definitions and runbook updates handed to QA Engineer and Project Manager.
