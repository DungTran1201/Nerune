---
id: QA-TEST-TAXONOMY
title: Test Taxonomy & Verification Matrix
domain: quality
owner: test-engineer
status: verified
last_updated: 2026-11-29
---

# Test Taxonomy & Verification Matrix

See [`apps/desktop/tests/README.md`](../../apps/desktop/tests/README.md) for the exact per-file classification across **Unit**, **Integration**, **E2E / Flow**, **Security**, **Visual / UI**, **AI Evaluation**, and **Native Smoke / Performance** suites.

## Execution Gates & ID-Tagged Catalog
See [`QUAL-TEST-PLAN` (`docs/quality/test-plan.md`)](test-plan.md) for the complete **ID-tagged Test Case Registry** (`UT-*` unit tests, `MT-*` mock/fault-injection tests, `IT-*` integration tests, `E2E-*` end-to-end flows, and `SEC-*` vulnerability tests).

1. **Static**: `pnpm lint`, `pnpm typecheck`, `pnpm validate:governance`
2. **Automated Suites**: `pnpm test` (TypeScript Vitest — 32 suites), `py -3.12 -m pytest services/ai-runtime/tests -v` (Python asyncio sidecar)
3. **Desktop Native & Build**: `pnpm build`, `pnpm test:smoke`, `pnpm test:guest`
4. **Benchmarks**: `py -3.12 services/ai-runtime/scripts/benchmark_sidecar.py`
