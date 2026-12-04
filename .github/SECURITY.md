# Security Policy — YourCustomWaifu

## Supported Versions
| Version | Supported |
|---|---|
| `0.4.x` / `0.5.x` | Yes |
| `< 0.4.0` | Historical baseline |

## Security Invariants
1. **Strict Credential Vault**: Provider API keys are encrypted via OS `safeStorage` + AES-256-GCM (`kms-master.enc`), transmitted exclusively via HTTP headers, and scrubbed from all logs.
2. **Process & Trust Isolation**: Electron Renderers run sandboxed without unrestricted Node APIs; Python AI Sidecar has zero direct SQLite, filesystem, or OS credential access; all tools pass through TypeScript `ToolExecutor`.
3. **Memory Data Boundary**: Stored memories, URLs, and attachments are untrusted user/external data and must never be interpreted as system instructions or tool-execution grants.

## Reporting a Vulnerability
Do **not** open public GitHub issues containing exploit payloads, live credentials, or user `.db` files. Report privately via GitHub Security Advisories on `DungTran1201/YourCustomWaifu` with reproduction steps and affected component paths.
