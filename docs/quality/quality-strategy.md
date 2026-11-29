---
id: QUAL-STRAT
title: Engineering Quality Gates Strategy
domain: quality
status: verified
owner: qa-engineer
last_verified: 2026-11-29
---

# Quality Gates Strategy

Every pull request or phase milestone must pass:
1. Repository governance checks (structure, relative links, Mermaid `.md` diagrams, catalog sync, JSON Schemas, OpenAPI syntax, `.agents/` pack validator).
2. Code formatting & strict typing (`pnpm lint`, `pnpm typecheck`).
3. Node/Vue/E2E suite (`pnpm test` — 31 suites, 261 tests).
4. Python AI Runtime suite (`py -3.12 -m pytest services/ai-runtime/tests -v` — 9 tests).
5. Desktop production bundle & Electron smoke (`pnpm build`, `pnpm test:smoke`, `pnpm test:guest`).
