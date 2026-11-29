---
title: Test Taxonomy & Verification Matrix
domain: quality
owner: test-engineer
status: verified
last_updated: 2026-11-29
---

# Test Taxonomy & Verification Matrix

See [`apps/desktop/tests/README.md`](../../apps/desktop/tests/README.md) for the exact per-file classification across **Unit**, **Integration**, **E2E / Flow**, **Security**, **Visual / UI**, **AI Evaluation**, and **Native Smoke / Performance** suites.

## Execution Gates
1. **Static**: `pnpm lint`, `pnpm typecheck`, `pnpm validate:governance`
2. **Automated Suites**: `pnpm test` (TypeScript Vitest), `py -3.12 -m pytest services/ai-runtime/tests -v` (Python asyncio sidecar)
3. **Desktop Native & Build**: `pnpm build`, `pnpm test:smoke`, `pnpm test:guest`
4. **Benchmarks**: `py -3.12 services/ai-runtime/scripts/benchmark_sidecar.py`
