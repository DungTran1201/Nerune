---
id: ADR-0022
title: SSRF-Hardened Internet Tools & Isolated Managed Browser Sessions via Agent Bridge
status: Accepted
date: 2026-12-12
supersedes: null
related:
  - ADR-0020
  - ADR-0021
---

# ADR-0022: SSRF-Hardened Internet Tools & Isolated Managed Browser Sessions via Agent Bridge

## Context
Agents operating inside **SOLARIS Agent Galaxy** need real web search, public URL retrieval, structured page extraction, and interactive browsing capabilities without:
1. Merging F13 handlers into legacy F08 `ToolExecutor` (`ADR-0020`).
2. Reusing user Chrome/Edge personal browser profiles, saved passwords, cookies, or Playwright test CLI scaffolding at runtime.
3. Exposing the desktop host or local private services (`127.0.0.1`, LAN, cloud metadata) to SSRF, DNS rebinding, or prompt-injection escalation.

## Decision

```mermaid
flowchart LR
    Agent["Agent Runtime / Galaxy ToolInspector"] --> Bridge["AgentSolarisBridgeService (ADR-0021)"]
    Bridge -->|internet_*| SearchSvc["InternetSearchService + SafeHttpClient"]
    SearchSvc --> ProviderAdapter["Pluggable SearchProviderAdapter (DuckDuckGo / Future API)"]
    Bridge -->|browser_*| BrowserSvc["ManagedBrowserService (Per-User/Per-Agent Session)"]
    BrowserSvc -->|Desktop Electron| ChromiumHost["Electron BrowserWindow (Ephemeral Partition)"]
    BrowserSvc -->|Headless / Test| HttpDom["ManagedHttpDomBackend (SafeHttpClient)"]
    SafeHttpClient["DNS + Private IP + Redirect Hop Validator"] --> SearchSvc
    SafeHttpClient --> BrowserSvc
```

1. **Dedicated Solaris Categories**: `internet` (`Internet`, 4 tools) and `browser` (`Browser`, 8 tools), mapped to separate Planets and Satellites in `Agent Galaxy`.
2. **SafeHttpClient SSRF & Redirect Pipeline**: Validates `http/https` schemes, allowed ports, DNS A/AAAA resolution rejecting private/loopback/link-local/CGNAT ranges, re-validates every manual redirect hop (`<= 3` hops), bounds retries (`<= 2` on transient `429/502/503/504`), caps response streams (`<= 512KB`), and marks returned text `trust: "untrusted_web_content"`.
3. **Ephemeral Managed Browser**:
   - Electron runs a hidden sandboxed `BrowserWindow` with an ephemeral partition (`solaris-agent-<sessionId>`, cache disabled), `webRequest.onBeforeRequest` SSRF enforcement, download blocking, and partition wipe on close.
   - Non-GUI environments use `ManagedHttpDomBackend` backed by `SafeHttpClient` with interactive `@e1` element refs and per-session history/scroll state.
   - `browser_click` and `browser_type` require explicit user confirmation; password/OTP/CVV/payment/secret inputs are strictly blocked (`sensitive_field_blocked`).

## Consequences
- Zero external heavy Playwright/Puppeteer runtime dependencies added to production bundles.
- Search backends can be swapped cleanly via `SearchProviderAdapter` registration.
- User credentials, OS browser profiles, and local internal services remain strictly isolated from agent web execution.
