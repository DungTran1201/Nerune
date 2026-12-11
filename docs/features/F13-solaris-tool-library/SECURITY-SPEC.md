---
id: FEAT-013-SECURITY
title: "F13 Solaris — Security Specification"
domain: features
owner: security-engineer
status: approved
last_updated: 2026-12-10
---

# Solaris — Security Specification

See [`D-SOL-009`](../../../diagrams/solaris/D-SOL-009-filesystem-security-boundary.md).

## 1. Electron Process & IPC Boundary

- Renderer retains `contextIsolation = true`, `nodeIntegration = false`, `sandbox = true`.
- `window.desktopAPI.toolLibrary` exposes only `pickDirectory()` and `pickFile()`, validated via `validateIpcSender()` in Electron Main.
- Renderer never receives raw `fs`, `os`, `child_process`, or arbitrary IPC channel access.

## 2. Filesystem Tool Authorization & Containment (`DirectoryGrantService` + `FileAccessPolicy`)

1. **Explicit Grant Required**: Filesystem tools (`directory_explorer`, `file_search`, `file_metadata`, `file_reader`) require a valid `grantId` issued by Main's native dialog (or test fixture grant registry in unit/integration tests). Arbitrary renderer-supplied OS paths without a matching grant are rejected with `403 path_not_granted`.
2. **Input Hygiene**: Rejects null bytes (`\0`), UNC paths (`\\server\share`), Windows device namespaces (`\\?\`, `\\.\`), and reserved Windows device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`..`LPT9`).
3. **Canonical Containment**: Uses `fs.lstatSync` + `fs.realpathSync` and case-normalized containment check (`isPathContained`) on Windows/POSIX so `..` traversal and symlinks pointing outside the granted root are rejected (`403 symlink_escape` / `path_traversal_blocked`).
4. **Sensitive Denylists**: Blocks sensitive directories (`.git`, `.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, `node_modules`, `.venv`, `venv`, `__pycache__`, OS system directories like `C:\Windows`, `/etc`, `/proc`, `/sys`, `/root`) and sensitive files (`.env`, `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.kdbx`, `id_rsa*`, `id_ed25519*`, `*.db`, `*.sqlite*`, `credentials*.json`, `*.npmrc`, `*.netrc`).
5. **Read-Only Limits**: Extension allowlist for `file_reader`, binary null-byte detection, max file size (`<= 512 KB` default, `2 MB` ceiling), max depth (`<= 6`), max result count (`<= 200`), 5000ms execution timeout, and sanitized error messages.

## 3. System Tool Safety

- Read-only telemetry only (`os`, `process`, `fsp.statfs`, fixed-argument `execFile` without shell interpolation). Never terminates, modifies, or launches user-specified processes.
