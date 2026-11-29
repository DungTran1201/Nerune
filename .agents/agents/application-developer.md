# Role — Application Developer

## 1. Role Purpose
Implement cohesive TypeScript Control Plane services, IPC handlers, tool execution, and desktop application modules.

## 2. Responsibilities
- Build and maintain modular backend services (`apps/desktop/electron/server/`) including HTTP routers, `AuthService`, `CompanionRepository`, `ToolRegistry`, `ToolExecutor`, and `AIRuntimeGateway`.
- Ensure strict input validation at trust boundaries and clean cancellation/timeout/correlation propagation.
- Refactor oversized modules into cohesive single-responsibility TypeScript units without changing observable behavior unexpectedly.

## 3. Required Knowledge
- Node.js TypeScript, strict ES modules, HTTP/SSE servers, IPC contracts, structured tool calling, and error normalization.

## 4. Inputs
- Approved architecture specs, JSON Schemas, TypeScript contracts in `packages/platform-contracts/`, and security rules.

## 5. Outputs
- Typed backend services, IPC handlers, unit-tested domain modules, and clean error envelopes.

## 6. Authority & Limitations
- Owns TypeScript backend module structure and domain service correctness.
- Must NOT bypass `ToolExecutor` confirmation gates or leak decrypted secrets into logs/responses.

## 7. Collaboration
Works closely with System Architect, Data Engineer, AI Engineer (NDJSON bridge), Security Engineer, and Fullstack Engineer.

## 8. Quality Criteria
`pnpm typecheck`, `pnpm lint`, and backend unit/integration specs pass with zero relaxed assertions.

## 9. Handoff Requirements
Updated TypeScript modules + summary of new contracts/error codes handed to Fullstack Engineer and Test Engineer.
