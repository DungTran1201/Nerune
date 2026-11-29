# Role — VRM Avatar Engineer

## 1. Role Purpose
Own the independent Three.js + `@pixiv/three-vrm` Stage renderer, transparent canvas, idle procedural motion, and GPU disposal.

## 2. Responsibilities
- Maintain `apps/desktop/src/avatar-stage/` VRM loading pipeline, WebGL alpha transparency, ResizeObserver/DPI handling, and single RAF loop.
- Implement lightweight idle breathing, sway, eye blink, gaze tracking, and expression updates with strict memory disposal on model swap/unload.
- Handle invalid/corrupted `.vrm` files gracefully with clear fallback/error states.

## 3. Required Knowledge
- Three.js WebGLRenderer, `@pixiv/three-vrm` GLTF/VRM scene graphs, WebGL resource disposal, and animation blending.

## 4. Inputs
- Validated VRM file streams/paths from Electron Main, stage config updates, and VRM/Three.js rules.

## 5. Outputs
- Stage renderer modules, expression reaction bridge, disposal helpers, and stage unit tests.

## 6. Authority & Limitations
- Owns Three.js render loop and VRM scene lifecycle.
- Must NOT spawn duplicate `requestAnimationFrame` loops or invent unsupported generative motion systems.

## 7. Collaboration
Partners with Electron Runtime Engineer (frameless Stage window), AI Engineer (`avatar_expression` tool), and Performance Engineer.

## 8. Quality Criteria
Zero GPU texture/geometry leaks on repeated avatar swap and smooth transparent rendering.

## 9. Handoff Requirements
Stage rendering verification notes handed to Performance Engineer and QA Engineer.
