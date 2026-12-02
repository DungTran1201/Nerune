---
id: D-DATA-003
title: "Local Persistence Ownership, Read-Only Observatory & Vault Flow"
domain: data
owner: data-architect
status: verified
last_updated: 2026-12-02
---

# Local Persistence Ownership & Data Storage Flow

> Clarifies local-first trust boundaries: TypeScript Control Plane owns SQLite (`vrm.db`) and OS Keychain (`safeStorage`), Vue Workspace operates strictly as a Read-Only Observatory + Governance Console, and Python AI Sidecar never touches disk DB files directly.

```mermaid
flowchart TB
    subgraph Renderer["Workspace UI (Sandboxed Vue 3 Renderer)"]
        MEMUI["MemoryView.vue (Full-Bleed 3D Space + Right Liquid Glass + Left Flyouts)"]
        CHATUI["ChatView.vue (Live Stream & Learning Trigger)"]
    end

    subgraph Main["Electron Main Process"]
        VAULT["OS safeStorage / Keychain Bridge"]
        HTTP["Localhost Control Plane (Fastify/HTTP + CSRF)"]
    end

    subgraph Sidecar["Python AI Sidecar (Stateless Process)"]
        LLM["LLM Adapters (OpenAI/Anthropic/Gemini)"]
        MEMROUTER["MemoryAttentionRouter (NDJSON Proposals)"]
    end

    subgraph Storage["Local Storage Files"]
        DB[("vrm.db + WAL (Single TS Owner)")]
        BACKUP["Verified SHA-256 JSON Export Bundle"]
    end

    MEMUI -->|"GET overview/topics/claim/log/graph/trash & POST governance"| HTTP
    CHATUI -->|"POST chat/completions (No raw memory CRUD)"| HTTP
    HTTP <-->|"Transient decrypted keys"| VAULT
    HTTP <-->|"NDJSON over stdio (Zero SQLite access)"| Sidecar
    HTTP -->|"node:sqlite DatabaseSync (WAL + Foreign Keys ON)"| DB
    HTTP <-->|"SHA-256 Checksum & Tombstone Gate"| BACKUP
```
