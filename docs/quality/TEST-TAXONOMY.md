---
id: QA-TEST-TAXONOMY
title: Test Taxonomy & Verification Matrix
domain: quality
owner: test-engineer
status: verified
last_updated: 2026-12-16
---

# Test Taxonomy & Verification Matrix

See [`apps/desktop/tests/README.md`](../../apps/desktop/tests/README.md) for the per-file classification across **Unit**, **Integration**, **E2E / Flow**, **Security**, **Visual / UI**, **AI Evaluation / ACCE**, and **Native Smoke / Performance** suites.

## Execution Gates & ID-Tagged Catalog
See [`QUAL-TEST-PLAN` (`docs/quality/test-plan.md`)](test-plan.md) for the complete **ID-tagged Test Case Registry** (`UT-*` unit tests, `MT-*` mock/fault-injection tests, `IT-*` integration tests, `E2E-*` end-to-end flows, and `SEC-*` vulnerability tests).

1. **Static**: `pnpm lint`, `pnpm typecheck`, `pnpm validate:governance`
2. **Automated Suites**: `pnpm test` (TypeScript Vitest — 72 suites across `node` and `jsdom` projects, 462 tests), `py -3.12 -m pytest services/ai-runtime/tests -v` (Python asyncio sidecar — 11 modules, 46 tests)
3. **Desktop Native & Build**: `pnpm build`, `pnpm package:dir`, `pnpm test:smoke`, `pnpm test:guest`
4. **Benchmarks**: `pnpm --filter @vrm/desktop bench:memory`, `py -3.12 services/ai-runtime/scripts/benchmark_sidecar.py`
