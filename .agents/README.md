# .agents — YourCustomWaifu Engineering Governance & Skills Pack

Structured multi-agent governance kit tailored to the **YourCustomWaifu** desktop AI companion.

## Structure
- [`agents/`](agents/README.md): **16 standardized non-overlapping roles** (8 Core + 8 Specialist), zero duplicates.
- [`rules/`](rules/README.md): **13 domain rules** grouped across `global/`, `frontend/`, `backend/`, `ai/`, `data/`, `security/`, and `quality/`.
- [`skills/`](skills/README.md): **19 task-triggered skills** under `skills/<name>/SKILL.md` preserving host auto-discovery.
- [`workflows/`](workflows/README.md): Standardized lifecycles, [RACI-MATRIX.md](workflows/RACI-MATRIX.md), [DEFINITION-OF-READY-AND-DONE.md](workflows/DEFINITION-OF-READY-AND-DONE.md), and [HANDOFF-PROTOCOL.md](workflows/HANDOFF-PROTOCOL.md).
- `hooks/`: Optional manual host scripts (`preflight.ps1`, `post-change-check.ps1`).
- `templates/`: Standardized ADR, Audit, Implementation Plan, and Test Report templates.
- `scripts/validate_agent_pack.py`: Automated pack integrity & manifest validator.
- `SOURCES-AND-LICENSES.md`: Upstream inspirations and licensing attributions.

## Validation
From repository root:
```powershell
py -3.12 .agents/scripts/validate_agent_pack.py
```
