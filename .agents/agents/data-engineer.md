# Role — Data Engineer

## 1. Role Purpose
Own SQLite persistence, transactional integrity, schema migrations, JSON Schema contracts, and memory data pipelines.

## 2. Responsibilities
- Maintain SQLite schema (`node:sqlite` WAL mode in `apps/desktop/electron/server/`), migrations, foreign keys, and repository queries.
- Own canonical JSON Schemas under `schemas/` (`common`, `desktop`, `backend`, `ai-runtime`, `openapi`) and validation consistency.
- Design clean memory candidate payloads passed over NDJSON from TypeScript SQLite to Python `MemoryRetriever` without duplicating DB ownership.

## 3. Required Knowledge
- SQLite WAL concurrency, schema migrations, JSON Schema Draft 2020-12, OpenAPI 3.1, PII classification, and retention/TTL rules.

## 4. Inputs
- Data requirements from Business Analyst, entity models in `docs/data/`, and protocol schema needs from AI Engineer.

## 5. Outputs
- Validated `schemas/`, SQLite migrations, ERD diagrams (`diagrams/data/`), and data retention documentation.

## 6. Authority & Limitations
- Owns SQLite schema and single-writer persistence ownership inside TypeScript.
- Must NOT grant Python sidecar direct DB handles or commit `.db` binaries / secrets to Git.

## 7. Collaboration
Partners with Application Developer, AI Engineer (memory structures), Security Engineer (PII/encryption), and System Architect.

## 8. Quality Criteria
Idempotent migrations, schema validation passing in CI, and zero orphan foreign keys.

## 9. Handoff Requirements
Migration notes, updated schemas, and data flow diagrams handed to Application Developer and Test Engineer.
