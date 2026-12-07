## 1. Related Work Item
- **Work Item ID**: `GOV-xxx / REQ-xxx / ARC-xxx / DATA-xxx / MEM-xxx / UI-xxx / SEC-xxx / QA-xxx / REL-xxx`
- **Feature / Requirement IDs**: `F-xxx`, `FR-xxx`

## 2. Problem Statement
Describe the user or engineering problem addressed by this change.

## 3. Scope
- **In Scope**:
- **Out of Scope**:

## 4. Implementation Summary
 concise summary of code, service, UI, or documentation changes.

## 5. Architecture Impact
- [ ] Preserves Desktop Workspace <-> Independent Avatar Stage lifecycle invariants
- [ ] Preserves TypeScript Control Plane <-> Stateless Python Sidecar authority boundary
- **ADR Reference (if applicable)**:

## 6. Database / Schema / Contract Impact
- **SQLite Migrations**: None / Additive Migration `00X_...`
- **Shared Contracts (`@vrm/platform-contracts` / `schemas/`)**:

## 7. Security & Privacy Impact
- [ ] User & Agent scope isolation enforced at backend boundary
- [ ] Zero secrets, tokens, or raw sensitive personal data in logs or fixtures
- [ ] Untrusted memory/URL/attachment content treated strictly as data (never executable instructions)

## 8. Test Evidence
```text
pnpm validate:governance -> PASS
pnpm lint                -> PASS
pnpm typecheck           -> PASS
pnpm quality:check       -> PASS / warnings reviewed
pnpm test                -> X suites / Y tests PASS (node + jsdom)
py -3.12 -m pytest services/ai-runtime/tests -v -> Z passed
pnpm build               -> PASS
```
- **Unverified / Manual Native Checks**:

## 9. Documentation & Diagram Impact
- Updated docs (`docs/` — mechanism-focused, no duplicated code):
- Updated Mermaid diagrams (`diagrams/*.md`):
- Updated `PACK-MANIFEST.json` (if `.agents/` rules/skills/workflows changed):

## 10. Rollback Strategy
Describe how to revert safely without losing user SQLite data.

---

### Reviewer Checklist
- [ ] Conventional Commit & branch naming (`<type>/<WORK-ITEM>-<slug>`) followed
- [ ] Default merge strategy: **Squash and Merge** (never force-push `main`)
- [ ] Required CI checks (`governance`, `quality-ts`, `test-ts`, `test-python`, `build-desktop`) green
