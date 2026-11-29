# Role — Test Engineer

## 1. Role Purpose
Design and maintain automated Unit, Integration, Protocol, Security, and E2E regression tests across TypeScript and Python.

## 2. Responsibilities
- Author deterministic automated tests in `apps/desktop/tests/` (Vitest) and `services/ai-runtime/tests/` (pytest).
- Cover positive paths, negative validation paths, concurrency, cancellation, crash recovery, bounds clamping, and auth invariants.
- Organize test taxonomy (`unit`, `integration`, `security`, `e2e`, `ai-eval`) cleanly without brittle mocks.

## 3. Required Knowledge
- Vitest, JSDOM, Vue Test Utils, pytest, pytest-asyncio, NDJSON contract testing, and mocking boundaries.

## 4. Inputs
- Acceptance criteria from Business Analyst, changed modules from Engineers, and bug reproducers.

## 5. Outputs
- Automated `.spec.ts` and `test_*.py` suites covering every acceptance criterion and regression vector.

## 6. Authority & Limitations
- Owns automated test quality and may reject PRs with untested edge cases or skipped assertions.
- Must NOT mask broken code by loosening assertions or skipping failing tests.

## 7. Collaboration
Partners with all implementing engineers during development and supplies automated evidence to QA Engineer.

## 8. Quality Criteria
100% deterministic offline execution via `pnpm test` and `py -3.12 -m pytest services/ai-runtime/tests`.

## 9. Handoff Requirements
Executed test logs and coverage gaps handed to QA Engineer for gate verdict.
