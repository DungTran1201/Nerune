---
id: FEAT-AGX-REPORT
title: "SOLARIS Andromeda Galaxy & Hyperspace Upgrade — Completion Report"
domain: features
status: verified
last_updated: 2026-12-10
---

# Implementation Report — SOLARIS Andromeda Galaxy & Hyperspace Upgrade

## 1. Kiến trúc phân tách môi trường & Thành phần thay đổi

- **Hai môi trường không gian độc lập trong cùng `THREE.Scene` ([GalaxyScene.ts](../../../apps/desktop/src/workspace/galaxy/engine/GalaxyScene.ts))**:
  - **Galaxy Environment (`galaxy`)**: `AndromedaGalaxy` (`GalacticCore`, `SpiralArms`, secondary spurs, 4 cluster archetypes, `InterArmDisk`, `DustLanes`, `NebulaClouds`, `GalacticHalo`, `DeepSpaceStarfield`) + toàn bộ 11 `StarSystemScene` + nhãn hệ sao.
  - **Local Deep Space Environment (`local`)**: `LocalDeepSpace.ts` (3 tầng sao riêng biệt `LocalFarStars`, `LocalMidStars` với scintillation nhẹ, `LocalNearStars` đặt ngoài boundary radius + faint cosmic wisps), chỉ hiển thị duy nhất Star System đang chọn, **ẩn hoàn toàn** `AndromedaGalaxy` (`group.visible = false`), toàn bộ Galactic Core, Spiral Arms, 10 hệ sao còn lại, Galactic Orbits và Galaxy Labels.
- **Không sửa SQLite schema**, bảo toàn F04/F05/F08 `ToolExecutor`, F13 `tool-library` (ADR-0020) và toàn bộ 11 Star Systems (`Aiko System` `SAVED` + 10 hệ sao `DEMO`).

## 2. Hyperspace Travel & Return State Machines ([HyperspaceController.ts](../../../apps/desktop/src/workspace/galaxy/engine/HyperspaceController.ts))

- **Outbound Journey**: `GALAXY_OVERVIEW` -> `TARGET_LOCK` -> `GALAXY_FADE_OUT` -> `HYPERSPACE_ACCELERATION` -> `INTERSTELLAR_TRAVEL` -> `HYPERSPACE_DECELERATION` -> `SYSTEM_ARRIVAL` -> `LOCAL_ENVIRONMENT_REVEAL` -> `STAR_SYSTEM_FOCUS`.
- **Return Journey**: `STAR_SYSTEM_FOCUS` -> `SYSTEM_FADE_OUT` -> `HYPERSPACE_ACCELERATION` -> `INTERSTELLAR_RETURN` -> `HYPERSPACE_DECELERATION` -> `GALAXY_REVEAL` -> `GALAXY_OVERVIEW` (khôi phục chính xác `azimuth`, `polar`, `distance`, `panOffset` và mục tiêu trước đó).
- **Direct System-to-System Jump**: Hỗ trợ chuyển tiếp mượt từ Hệ A sang Hệ B qua `SYSTEM_FADE_OUT` -> un-rebase Hệ A -> bay Bezier qua không gian Andromeda -> rebase Hệ B.

## 3. Camera Flight, Directional Star Streaks & Coordinate Rebasing

- **Camera ([GalaxyCamera.ts](../../../apps/desktop/src/workspace/galaxy/engine/GalaxyCamera.ts))**: Quỹ đạo bay Bezier bậc 2 né Galactic Core, mở rộng nhẹ FOV khi tăng tốc và thu về `44°` khi giảm tốc, khoảng cách focus tính động theo `StarSystemBoundaryRadius` (`max(76, boundary * 2.08)`).
- **GPU Star Streaks ([HyperspaceTunnel.ts](../../../apps/desktop/src/workspace/galaxy/engine/HyperspaceTunnel.ts))**: Vẽ toàn bộ vệt sao trong **1 Draw Call** (`BufferGeometry` + `ShaderMaterial`), căn trục vệt sáng trực tiếp theo vector vận tốc camera `uTravelDir` với parallax tốc độ theo bán kính đường hầm.
- **Local Origin Rebasing ([StarSystemScene.ts](../../../apps/desktop/src/workspace/galaxy/engine/StarSystemScene.ts))**: Tại `SYSTEM_ARRIVAL`, `setLocalRebaseActive(true)` đặt presentation root về `(0, 0, 0)` đồng thời dịch khung camera `-galPos` (`shiftFrameOffset`, `near = 0.22 / far = 6200`) để giữ nguyên khung hình mà không thay đổi tọa độ thiên hà trong domain; rời hệ sao sẽ khôi phục chính xác tọa độ thiên hà mà không làm gián đoạn quỹ đạo Kepler hay thời gian mô phỏng.

## 4. Galaxy Density Upgrade & Scoped UI ([AndromedaGalaxy.ts](../../../apps/desktop/src/workspace/galaxy/engine/AndromedaGalaxy.ts), [GalaxyHUD.vue](../../../apps/desktop/src/workspace/components/galaxy/GalaxyHUD.vue))

- `GalaxyDensityProfile` hỗ trợ 3 mức chất lượng (`performance`: `99,185` điểm, `balanced`: `182,800` điểm, `cinematic`: `252,521` điểm) với **Galactic Core đa tầng**, **AndromedaStarlightContinuum** mềm, **đĩa mũ hàm liên tục + 2 cánh tay xoắn ốc + 6 nhánh phụ (spurs)**, **cụm sao phân tán rộng** (loại bỏ hoàn toàn điểm bão hòa dạng chuỗi hạt trắng), **Dust Lanes & Nebula sợi** và Deep Space shader tròn mượt.
- HUD tách bạch: Overview hiển thị `Fit Galaxy`, `Arm View`, `Labels`, `Quality`, tầng Andromeda; Hyperspace ẩn Inspector và hiện góc nhỏ `#galaxy-hyperspace-hud` (`Phase`, `%`, `Target`, `Arrive Now`); Local System hiện breadcrumb + **`Return to Galaxy`**, ẩn các nút chỉ dành cho Overview.

## 5. Kết quả Kiểm thử

- `pnpm --filter @vrm/desktop typecheck`: **PASS**.
- `pnpm lint` (`prettier --check`): **PASS** (`All matched files use Prettier code style!`).
- `pnpm --filter @vrm/desktop build`: **PASS**.
- `vitest run` trên 11 test files: **11 passed (11), 57 passed (57)**.
- `pnpm --filter @vrm/desktop test:smoke`: **PASS** (`=== ALL REAL RUNTIME ELECTRON SMOKE CHECKS PASSED ===`).

## 6. Số liệu hiệu năng Electron WebGL (Trước vs Sau)

Cấu hình đo thực tế: `12th Gen Intel(R) Core(TM) i5-12400F` (`12` logical processors), `NVIDIA GeForce GTX 1650`, `7.85 GB RAM`, Windows, Electron `45.0.0`, viewport `1360x840`:

| Chế độ | Trước nâng cấp (`35,200` pts) | Sau nâng cấp |
|---|---|---|
| **Galaxy Overview (Balanced)** | `165 FPS` · `1.42–1.56 ms` · `35–38 DC` · `35,200 pts` | `165 FPS` · `1.24 ms` · `40 DC` · `182,800 pts` |
| **Galaxy Overview (Cinematic)** | *Không có* | `165 FPS` · `1.67 ms` · `40 DC` · `16,870 tri` · **`252,521 pts`** · `3 Lights` |
| **Galaxy Overview (Performance)** | *Không có* | `165 FPS` · `1.54 ms` · `39 DC` · `15,398 tri` · **`99,185 pts`** · `3 Lights` |
| **Hyperspace Outbound (`42%`)** | *Không có* | **`165 FPS` · `1.54 ms` · `4 DC`** (vệt sao GPU) |
| **Isolated Local System Focus** | `165 FPS` · `1.89–3.09 ms` · `118–127 DC` (bị Galactic Core che sáng) | **`162 FPS` · `3.45 ms` · `113 DC`** (cách ly `(0,0,0)`, không còn Core) |
| **Hyperspace Return (`45%`)** | *Không có* | **`165 FPS` · `1.51 ms` · `1 DC`** |
| **Heap JS / Electron RSS** | `14 MB` JS Heap · `107 MB` Main RSS | `25 MB` / `38 MB` JS Heap · `331 MB` Main RSS |

## 7. Files Changed

- **New**: `apps/desktop/src/workspace/galaxy/engine/{HyperspaceController.ts,HyperspaceTunnel.ts,LocalDeepSpace.ts}`, `docs/features/agent-galaxy/INTERSTELLAR-EXPERIENCE-ANALYSIS.md`.
- **Updated**: `apps/desktop/src/workspace/galaxy/engine/{galaxy-types.ts,AndromedaGalaxy.ts,GalaxyCamera.ts,GalaxyLOD.ts,GalaxyScene.ts,GalaxyEngine.ts,StarSystemScene.ts}`, `apps/desktop/src/workspace/components/galaxy/{GalaxyCanvas.vue,GalaxyHUD.vue}`, `apps/desktop/src/workspace/views/GalaxyView.vue`, `apps/desktop/tests/{galaxy-simulation-sync.spec.ts,galaxy-ui.spec.ts}`, `docs/features/agent-galaxy/{README.md,SPIRAL-ARM-GENERATION.md,CAMERA-AND-LOD.md,RENDERING-PERFORMANCE.md,TEST-PLAN.md,IMPLEMENTATION-REPORT.md}`.

## 8. Vấn đề còn tồn tại & Checklist thủ công

- Kéo chuột Orbit / Pan / Zoom tự do trong không gian `(0,0,0)` Local Deep Space, bấm `Arrive Now` / `Arrive Galaxy` giữa chuyến bay thực tế, và click raycast trực tiếp lên từng Asteroid Skill/Rule cần kiểm tra thủ công thêm khi chạy `pnpm dev`.
