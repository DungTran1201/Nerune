# Architecture Documentation (`docs/architecture/`)

## Scope & Agent Navigation
Use this directory for canonical system architecture blueprints, component boundaries, cross-runtime communication protocols, and Architecture Decision Records (`decisions/` and `docs/03-architecture/ADRs/`).

- `README.md`: Directory index and ownership boundaries.
- `AI-RUNTIME-ARCHITECTURE.md`: Two-plane TypeScript Control Plane + Python AI Sidecar architecture, concurrency, security, and extensibility (RAG, multimodal, PyO3/Maturin).
- `TYPESCRIPT-PYTHON-PROTOCOL.md`: Versioned (`v1.0`) NDJSON `stdin`/`stdout` protocol specification and structured tool-calling state machine.
- `COMPONENT-AND-DEPLOYMENT.md`: Component decomposition of `apps/desktop/electron/server/` and `services/ai-runtime/`, plus runtime deployment topology.
- `COMPANION-DOMAIN-ARCHITECTURE.md`: Companion domain SQLite tables and persona/skills/rules/memory invariants.
- `decisions/`: ADR index linking formal architecture decisions (`ADR-0001` through `ADR-0004`).
