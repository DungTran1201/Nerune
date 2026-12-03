---
name: Technical Task / Work Item
about: Architecture, refactoring, database migration, benchmark, or governance task
title: "[TASK] "
labels: ["engineering"]
---

## Work Item ID
`ARC-xxx / DATA-xxx / QA-xxx / GOV-xxx`

## Objective

## Dependencies & Risks

## Acceptance Criteria & Verification Commands
- [ ] `pnpm validate:governance`
- [ ] `pnpm lint && pnpm typecheck`
- [ ] `pnpm test`
- [ ] `py -3.12 -m pytest services/ai-runtime/tests -v`
