---
id: FEAT-013-NET-BROWSER
title: "F13 Solaris — Internet & Managed Browser Tools Specification"
domain: features
status: implemented
last_updated: 2026-12-12
---

# Internet & Managed Browser Tools (`feat/internet-browser-tools`)

## 1. Architecture & Module Responsibilities

```mermaid
flowchart TB
    SHC["SafeHttpClient\n(DNS Guard, Redirect Check, MIME & Size Cap)"]
    ISS["InternetSearchService\n(Rate Limiter, Pluggable SearchProviderAdapter)"]
    MBS["ManagedBrowserService\n(Per-User/Agent Ownership, Sensitive Field Guard)"]
    EHost["ElectronManagedBrowserBackend\n(Ephemeral BrowserWindow Partition)"]
    HDom["ManagedHttpDomBackend\n(Headless Safe HTML DOM Engine)"]

    ISS --> SHC
    MBS --> SHC
    MBS --> EHost
    MBS --> HDom
```

- **Catalog Definitions:** [solaris-internet-catalog.ts](../../../packages/shared/src/solaris-internet-catalog.ts), [solaris-browser-catalog.ts](../../../packages/shared/src/solaris-browser-catalog.ts).
- **Network Security:** [safe-http-client.ts](../../../apps/desktop/electron/server/tool-library/network/safe-http-client.ts).
- **Search Adapter Service:** [internet-search.service.ts](../../../apps/desktop/electron/server/tool-library/network/internet-search.service.ts).
- **Managed Browser Runtime:** [managed-browser.service.ts](../../../apps/desktop/electron/server/tool-library/browser/managed-browser.service.ts) & [managed-browser-host.ts](../../../apps/desktop/electron/main/managed-browser-host.ts).

## 2. Tool Inventory

| Category | Tool ID | Scope | Confirmation | Key Security Controls |
|---|---|---|---|---|
| `internet` | `internet_search` | `read-only` | Binding policy | Rate-limited, SSRF-filtered result URLs, pluggable adapter |
| `internet` | `internet_fetch` | `read-only` | Binding policy | DNS + IP SSRF guard, <= 3 redirect hop re-check, 512KB cap |
| `internet` | `internet_extract` | `read-only` | Binding policy | Script/style stripped, sanitized links, `untrusted_web_content` |
| `internet` | `internet_search_news` | `read-only` | Binding policy | Freshness filtering (`day`/`week`/`month`/`any`), RSS XML sanitization |
| `browser` | `browser_open` | `scoped-action` | Binding policy | Isolated ephemeral session owned by `(userId, agentId)` |
| `browser` | `browser_snapshot` | `read-only` | Binding policy | Interactive `@eN` refs, password values redacted |
| `browser` | `browser_find` | `read-only` | Binding policy | Scoped text & element search in owned session |
| `browser` | `browser_click` | `scoped-action` | **Required** | Confirmation gate, blocks sensitive controls & local redirects |
| `browser` | `browser_type` | `scoped-action` | **Required** | Confirmation gate + blocks password/CVV/OTP/secret fields |
| `browser` | `browser_scroll` | `read-only` | Binding policy | Clamped scroll offset inside owned session |
| `browser` | `browser_navigate` | `scoped-action` | Binding policy | SSRF check on `goto` and history transitions |
| `browser` | `browser_close` | `read-only` | Binding policy | Wipes ephemeral partition cookies & DOM state |

## 3. API & Bridge Integration
All 12 tools execute server-side through [AgentSolarisBridgeService](../../../apps/desktop/electron/server/tool-library/application/agent-solaris-bridge.service.ts) via `agent_solaris_tool_bindings` (`Migration 016`) and appear under the `Internet` and `Browser` Planets in `StarSystemWorkbench`, `PlanetInspector`, and `ToolInspector`.
