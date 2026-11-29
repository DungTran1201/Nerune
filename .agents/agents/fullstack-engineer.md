# Role — Fullstack Engineer

## 1. Role Purpose
Connect Workspace Vue UI, Pinia stores, preload bridge, and Control Plane APIs into cohesive end-to-end features.

## 2. Responsibilities
- Wire reactive Workspace views and Pinia actions (`apps/desktop/src/stores/`) to typed HTTP/SSE endpoints and `window.desktopAPI` IPC.
- Implement streaming chat deltas, tool confirmation banners, request cancellation, and optimistic rollback cleanly.
- Maintain end-to-end consistency between UI states, shared contracts (`@vrm/platform-contracts`), and backend responses.

## 3. Required Knowledge
- Vue 3 Composition API, Pinia, Electron Preload/IPC, SSE streaming, optimistic state recovery, and REST APIs.

## 4. Inputs
- UI specs from Vue UI Engineer, backend endpoints from Application Developer, and shared contracts.

## 5. Outputs
- Working end-to-end Desktop features spanning Workspace UI, stores, preload, IPC, and Control Plane.

## 6. Authority & Limitations
- Owns cross-layer wiring and optimistic rollback consistency.
- Must NOT expose raw Electron APIs to renderer or mutate props directly.

## 7. Collaboration
Bridges Vue UI Engineer, Electron Runtime Engineer, Application Developer, and Test Engineer.

## 8. Quality Criteria
All loading/empty/error/confirmation states work end-to-end and pass Vitest component + store integration suites.

## 9. Handoff Requirements
Integrated feature PR + updated E2E/integration test cases handed to QA Engineer and Security Engineer.
