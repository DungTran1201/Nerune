---
id: QUAL-TEST-PLAN
title: Execution Test Plan
domain: quality
status: verified
owner: test-engineer
last_verified: 2026-11-29
---

# Test Plan

Run full verification with:
```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
pnpm lint
pnpm typecheck
pnpm test
pnpm build
py -3.12 -m pytest services/ai-runtime/tests -v
pnpm test:smoke
pnpm test:guest
```
Detailed benchmark results & manual UI checklist live in [`reports/AI-RUNTIME-TEST-AND-BENCHMARK-PLAN.md`](reports/AI-RUNTIME-TEST-AND-BENCHMARK-PLAN.md).
