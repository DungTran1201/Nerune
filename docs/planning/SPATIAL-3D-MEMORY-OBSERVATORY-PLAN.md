---
id: PLAN-MEM-3D-OBSERVATORY
title: "Spatial 3D Memory Neural Graph & Liquid Glass Observatory — Upgrade Plan"
domain: planning
owner: principal-system-architect
status: draft
last_updated: 2026-12-02
---

# Kế Hoạch Nâng Cấp: Spatial 3D Memory Neural Graph & Liquid Glass Observatory

> **Trạng thái**: **PLAN ONLY (Chờ duyệt trước khi xây dựng)**
> **Phạm vi**: Nâng cấp trải nghiệm trực quan, kiến trúc 3D WebGL, Liquid Glass UI/UX, Backend Graph Partitioning, Tài liệu & Biểu đồ cho `MemoryView.vue` / `NeuralGraphCanvas.vue` trên nhánh `feat/autonomous-memory-redesign`.
> **Bất biến kiến trúc (`AGENTS.md`, `ADR-0009`)**: Tiếp tục giữ nguyên **Read-Only Autonomous Observatory + Safe Governance** (tuyệt đối không cho tạo/sửa/xóa Claim, Topic hay Synapse thủ công); giữ nguyên độc lập giữa **Workspace Window** và **Avatar Stage Window**; Local-First SQLite (`vrm.db`) là nguồn chuẩn duy nhất.

---

## 1. Phân Tích Hiện Trạng & Nguyên Nhân Gốc Rễ (Multi-Role Audit)

| Góc nhìn chuyên gia | Phát hiện từ mã nguồn hiện tại | Tác động UX/kỹ thuật |
|---|---|---|
| **UX/UI Designer** (`ui-ux-pro-max`, `tokens.css`, `MemoryView.vue`) | `tokens.css` đặt `--border-subtle: transparent`; `MemoryView.vue` dùng `.action-link-btn` (`border: 1px solid var(--border-subtle)`, `background: var(--bg-secondary)`, `color: var(--text-secondary)`) và thiếu icon SVG trên các nút hành động (`Corroborate`, `Contest`, `Hide`, `Soft Forget`, `Hard Forget`). | Nút bấm chìm vào nền kính, trông như văn bản thường, khó nhận diện vùng bấm và vi phạm chuẩn tương phản/affordance (`>= 4.5:1`). |
| **3D Designer** (`NeuralGraphCanvas.vue`, `package.json`) | `apps/desktop` đã có sẵn `three` (`^0.186.1`) & `@types/three`, nhưng `NeuralGraphCanvas.vue` hiện chỉ là khung 2D SVG phẳng nằm lọt trong một tab phụ (`activeAreaTab === 'graph'`), in cả chuỗi `statement` dài gây rối mắt. | Chưa tận dụng không gian 3D tương tác (xoay/zoom/pan), chưa gom vùng trực quan theo Topic mặc định, nhãn node quá dài. |
| **Fullstack / Layout Engineer** (`ShellLayout.vue`, `MemoryView.vue`) | `ShellLayout.vue` mới bật full-bleed `overflow: hidden` cho `chat-view-active`, còn `MemoryView.vue` cuộn dọc dạng trang form truyền thống gồm nhiều section xếp chồng. | Người dùng phải chuyển tab qua lại giữa Explorer, Graph, Activity và Trash thay vì điều hướng tập trung quanh đồ thị 3D. |
| **Data Engineer** (`migration-005.ts`, `policy.repo.ts`, `memory-observatory.routes.ts`) | `/api/v1/memory/graph` mới trả mảng phẳng `topics`, `claims`, `synapses`; chưa có metadata phân vùng (`regions`), tên tóm tắt ngắn (`shortTitle`), hay lưu cấu hình bố cục 3D (`partitionBy`, LOD/nhãn) vào `user_memory_profiles`. | Chưa hỗ trợ sắp xếp/phân vùng không gian theo `content` (embedding 128-d), `type`, `topic`, `trust`, `visibility`, `agent` một cách bền vững giữa các lần mở app. |
| **Test / QA Engineer** (`memory-graph-ui.spec.ts`) | Test hiện tại chạy trên `jsdom` (không có WebGL context thật). | Cần cơ chế fallback projection trong test & tách pure logic tính tọa độ vùng 3D / tóm tắt tên node thành module TypeScript kiểm thử độc lập được. |

---

## 2. Kiến Trúc Đích (Target Spatial UX & Technical Architecture)

### 2.1. Bố Cục 3 Lớp Không Gian Toàn Màn Hình (`MemoryView.vue`)
1. **Lớp 0 — Full-Bleed 3D Neural Space (`z-index: 1`)**:
   - Chiếm 100% khung Memory panel (`ShellLayout.vue` bổ sung `'memory-view-active': store.state.currentTab === 'memory'`), nền trong suốt hòa vào OS frosted backdrop (`platform-glass.ts`).
   - Điều khiển bằng **Three.js + `OrbitControls`** (xoay 360°, phóng to/thu nhỏ mượt với damping, kéo pan, nút `Reset Camera` / `Zoom In` / `Zoom Out` nổi góc trên trái cùng thanh thống kê nhanh).
   - **Region Halos**: Mỗi phân vùng hiển thị một vùng không gian riêng (vòng tròn/mặt cầu lưới mờ bán trong suốt + nhãn vùng gọn), mặc định chia theo **`Topic`**.
   - **Concise 3D Labels (LOD)**: Node 3D chỉ hiển thị tên tóm tắt ngắn (`<= 24` ký tự, trích từ `subjectSlot` hoặc cụm từ khóa đầu của `statement`), tự động mờ ở khoảng cách xa và ưu tiên rõ ở node đang hover/chọn hoặc cụm trung tâm.
2. **Lớp 1 — Right-Docked Liquid Glass Navigator (`z-index: 10`, chiều rộng `340px–380px`)**:
   - Neo cố định bên phải màn hình với chất liệu **Liquid Glass** (blur `16px`, saturate `135%`, nền trong mờ có viền highlight quang học sắc nét).
   - **Trên cùng (Sticky Header)**: Ô **Tìm kiếm** có icon `search` + nút mở bộ lọc **Filter** (`domainKind`, `trustState`, `visibilityScope`).
   - **Phần giữa (Scrollable Neural List)**: Danh sách Neural nhóm thành từng khối theo **chế độ phân vùng đang chọn** (có thể thu gọn/mở rộng từng nhóm). Khi click vào 1 node trong 3D, danh sách tự động **mở nhóm chứa node đó và cuộn mượt (`scrollIntoView`) tới đúng card**.
   - **Dưới đáy (Pinned Bottom Bar)**: Nút nổi bật **"Cài đặt Neural Graph & Policy"** (icon `sliders`) kèm shortcut nhanh trạng thái bộ nhớ / số lượng Trash & Learning Jobs.
3. **Lớp 2 — Left-Expanding Liquid Glass Flyout Drawer (`z-index: 20`, chiều rộng `380px–430px`)**:
   - Dính sát mép trái của thanh Liquid Glass bên phải và mở trượt mượt sang trái (`transform` / `opacity`, tôn trọng `prefers-reduced-motion`).
   - Hoạt động ở hai chế độ loại trừ lẫn nhau (`flyoutMode: 'claim' | 'settings' | null`):
     - **Cửa sổ Chi tiết Neural (`claim`)**: Mở tự động khi click 1 node 3D hoặc 1 item trong danh sách. Hiển thị đầy đủ nội dung claim, Topic, Domain, Trust, Độ tin cậy, **Thanh nút chức năng nổi bật kèm icon SVG** (`Corroborate`, `Contest`, `Hide/Unhide`, `Soft Forget`, `Hard Forget` xác nhận inline 2 bước), danh sách **Evidence**, **Version History**, và **Connected Synapses** (bấm vào synapse để nhảy thẳng camera tới node liên kết).
     - **Cửa sổ Cài đặt Neural Graph (`settings`)**: Mở khi bấm nút Settings dưới đáy thanh phải. Gồm 4 mục gọn dạng sub-tabs:
       1. *Bố cục & Phân vùng 3D*: Chọn cách sắp xếp vùng (`Topic [Mặc định]`, `Content [Cụm ngữ nghĩa 128-d]`, `Type [domainKind]`, `Trust State`, `Visibility`, `Agent`), mật độ nhãn 3D, hiện/ẩn đường nối Synapse, mật độ hiển thị.
       2. *Chính sách 5 thiết lập (5-Setting Matrix)*: Global Learning, Global Recall Usage, Sensitive Memory Policy (`redact` / `block` / `allow_with_consent`), Per-Agent toggles.
       3. *Nhật ký học & Working Memory*: Feed sự kiện `LearningJobScheduler` + ghi chú tạm thời TTL.
       4. *Thùng rác & Sao lưu (Trash & Backup)*: Khôi phục claim Soft-Forgotten (`30d`), Hard Forget, Forget All xác nhận 2 bước, Export/Restore JSON ký SHA-256 + Tombstone.

### 2.2. Hệ Thống Nút Bấm & Icon Chuẩn UI/UX (`ui-ux-pro-max` + `ui-styling`)
- Khắc phục triệt để tình trạng nút chìm như text thường:
  - Bổ sung nhóm semantic button tokens trong `apps/desktop/src/assets/tokens.css` (tương thích cả `[data-theme="light"]` và `[data-theme="dark"]`, kèm `[data-glass-backdrop="frosted-fallback"]`):
    - `--btn-glass-bg`, `--btn-glass-border` (không dùng `transparent` cho button border!), `--btn-glass-hover-bg`, `--btn-glass-hover-border`, `--btn-glass-shadow`.
    - Các variant màu rõ nét (`confirm/success`, `contest/warning`, `danger/forget`, `visibility/info`, `primary/settings`) với độ tương phản chữ/nền `>= 4.5:1` và vòng focus `--focus-ring` rõ ràng.
  - Mở rộng `AppIcon.vue` với các biểu tượng SVG sắc nét cho Memory Observatory: `check-circle`, `alert` (đã có), `eye` / `eye-off`, `archive`, `flame` (hoặc `trash`), `rotate-ccw`, `sliders` (đã có), `layers`, `filter`, `compass`, `zoom-in`, `zoom-out`, `download`, `upload`, `search` (đã có).
  - Mỗi nút đều đặt `min-height: 32px` (chính `>= 36px`), `gap: 6px`, icon bên trái + nhãn rõ ràng + `aria-label` đầy đủ.

### 2.3. Thuật Toán Phân Vùng & Bố Cục 3D (`spatial-graph-layout.ts`)
- Tách module pure TypeScript `apps/desktop/src/workspace/utils/spatial-graph-layout.ts`:
  - `summarizeClaimLabel(claim, maxChars = 24)`: Tạo nhãn tóm tắt súc tích cho node 3D (loại bỏ tiền tố thừa như *"User prefers..."* / *"Người dùng thích..."*, cắt theo ranh giới từ + `…`).
  - `computePartitionRegions(topics, claims, synapses, options)`: Gom claim vào các `SpatialRegion` dựa theo `partitionBy` (`topic` | `type` | `content` | `trust` | `visibility` | `agent`).
    - Riêng chế độ **`content`**: Dùng vector embedding 128-d hoặc token TF-IDF từ `/api/v1/memory/graph?partitionBy=content` để gom cụm k-cluster deterministic dựa trên cosine similarity, đặt nhãn cụm theo top keywords đại diện của cụm đó.
  - Sắp đặt centroid của các `SpatialRegion` theo lưới cầu/Fibonacci disk bán kính tỷ lệ theo số node để các vùng không đè lên nhau; bố trí các node con quanh tâm vùng theo trọng số bậc synapse & confidence; hỗ trợ nội suy vị trí khi đổi phân vùng.

---

## 3. Kế Hoạch Thực Hiện Theo Work Items (`MEM3D-01` → `MEM3D-06`)

### `MEM3D-01` — Thiết kế Contracts, Schema & Lưu Cấu Hình Phân Vùng (Data + Backend)
- **Mục tiêu**: Hỗ trợ lưu tùy chọn phân vùng 3D & tính toán cụm ngữ nghĩa `content` trên Backend.
- **Tệp dự kiến**:
  - `packages/platform-contracts/src/autonomous-memory.ts` (thêm `MemoryGraphPartitionMode`, `MemoryGraphPreferencesDTO`, `SpatialGraphRegionDTO`, `shortLabel?: string`, mở rộng `UserMemoryProfileDTO` & `MemoryGraphViewResponseDTO`).
  - `schemas/ai-runtime/` hoặc `schemas/openapi/memory-observatory-api.yaml` (cập nhật contract `GET /api/v1/memory/graph` & `PATCH /api/v1/memory/policies/global`).
  - `apps/desktop/electron/server/database.ts` / `migration-005.ts` (bổ sung cột `graph_preferences_json TEXT NOT NULL DEFAULT '{}'` idempotent nếu thiếu trên `user_memory_profiles`).
  - `apps/desktop/electron/server/memory/repos/policy.repo.ts`, `memory-policy.service.ts`, `memory-observatory.routes.ts` (validate & persist `graphPreferences`; hỗ trợ `?partitionBy=content|topic|type|trust|visibility|agent`).
- **Nghiệm thu**: Cập nhật & reload vẫn giữ chế độ phân vùng đã chọn; validate 400 nếu truyền `partitionBy` hoặc preferences không hợp lệ.

### `MEM3D-02` — Tài Liệu UX, Kiến Trúc & Biểu Đồ Mermaid (`docs/` + `diagrams/`)
- **Mục tiêu**: Đồng bộ đầy đủ tài liệu thiết kế & sơ đồ trước/cùng lúc với mã nguồn, đảm bảo `validate_repo.py` sạch lỗi mới.
- **Tệp dự kiến**:
  - `docs/ux/design-system.md`: Quy chuẩn **Interactive Control Surface** cho nút trên nền Liquid Glass + token màu semantic.
  - `docs/ux/information-architecture.md` & `docs/features/F07-memory/SPEC.md`: Cập nhật kiến trúc 3 lớp không gian 3D + Liquid Glass Rail + Left-Expanding Flyouts cho Memory Panel.
  - `diagrams/data/D-DATA-001-companion-erd.md`: Bổ sung `graph_preferences_json` vào `user_memory_profiles`.
  - `diagrams/data/D-DATA-003-persistence-flow.md` & `diagrams/data/D-MEM-004-neuron-synapse-graph-model.md`: Cập nhật luồng 3D Observatory projection & partition preferences.
  - **Diagram mới** `diagrams/data/D-MEM-005-spatial-3d-observatory-interaction.md` (+ khai báo trong `diagrams/catalog.yaml` & `docs/TRACEABILITY-INDEX.md`): Sơ đồ tương tác 2 chiều 3D Scene ↔ Right Glass List ↔ Left Flyout (Claim Detail / Settings).

### `MEM3D-03` — Hệ Thống Design Tokens, Nút Bấm Nổi Bật & SVG Icons (`tokens.css` + `AppIcon.vue`)
- **Mục tiêu**: Giải quyết triệt để vấn đề nút bấm mờ như text thường; chuẩn hóa thư viện icon cơ bản.
- **Tệp dự kiến**:
  - `apps/desktop/src/assets/tokens.css`: Bổ sung semantic interactive button tokens cho Light/Dark & frosted fallback.
  - `apps/desktop/src/components/AppIcon.vue`: Bổ sung đủ bộ icon cho Memory Observatory (`check-circle`, `eye-off`, `archive`, `flame`, `rotate-ccw`, `layers`, `filter`, `compass`, `zoom-in`, `zoom-out`, `download`, `upload`).
  - `apps/desktop/src/components/ShellLayout.vue`: Hỗ trợ `'memory-view-active': store.state.currentTab === 'memory'` để Memory Panel có full-bleed viewport cho không gian 3D.

### `MEM3D-04` — Động Cơ Bố Cục 3D & Component Three.js Tương Tác (`NeuralGraphCanvas.vue`)
- **Mục tiêu**: Thay SVG 2D bằng cảnh Three.js WebGL 3D mượt, phân vùng theo Topic/Type/Content/..., nhãn tóm tắt thông minh, kèm fallback an toàn khi thiếu WebGL.
- **Tệp dự kiến**:
  - `apps/desktop/src/workspace/utils/spatial-graph-layout.ts` *(mới)*: Hàm thuần tính `summarizeClaimLabel`, `computeSpatialGraphLayout`, phân vùng không gian và thuật toán tránh chồng lấn vùng/node.
  - `apps/desktop/src/workspace/components/NeuralGraphCanvas.vue`:
    - Khởi tạo `THREE.WebGLRenderer({ alpha: true, antialias: true })`, `OrbitControls` (xoay, zoom, pan, damping, camera fly-to target mượt khi `selectedClaimId` thay đổi từ danh sách).
    - Render Region Halos, Instanced/Grouped Neural Spheres, Batched Synapse `LineSegments`, Raycaster click/hover (`@select-claim`, `@select-synapse`), chiếu nhãn tóm tắt 2D overlay với LOD khoảng cách.
    - Cleanup đầy đủ GPU geometry/material/controls trong `onBeforeUnmount`.
    - Fallback chế độ 2D Spatial Canvas gọn gàng nếu `getContext('webgl2')`/`webgl` trả về `null` (như trong môi trường headless test).

### `MEM3D-05` — Giao Diện Memory Panel Liquid Glass & Cửa Sổ Mở Rộng Sang Trái (`MemoryView.vue` + `store.ts`)
- **Mục tiêu**: Xây dựng bố cục mới tập trung quanh không gian 3D toàn màn hình.
- **Tệp dự kiến**:
  - `apps/desktop/src/stores/store.ts`: Quản lý state `memoryPartitionBy`, `memoryGraphPreferences`, `memoryFlyoutMode` (`'claim' | 'settings' | null`), action `updateMemoryGraphPreferences` & `focusMemoryClaim` đồng bộ.
  - `apps/desktop/src/workspace/views/MemoryView.vue`:
    - Khung nền 100% là `NeuralGraphCanvas` 3D + Floating HUD điều khiển góc nhìn/zoom.
    - Thanh **Liquid Glass bên phải**: Search + Filter + Danh sách neural nhóm theo vùng phân chia (bấm node trên 3D sẽ mở nhóm & `scrollIntoView` tới card tương ứng) + Nút **Settings** cố định ở đáy danh sách.
    - **Cửa sổ Liquid Glass mở rộng sang bên trái** của thanh bên phải:
      - Khi bấm Neural node → mở cửa sổ **Thông tin Neural & Chức năng** (Corroborate, Contest, Hide/Unhide, Soft Forget, Hard Forget với nút nổi bật + icon + Evidence + Versions + Synapses).
      - Khi bấm **Settings** ở đáy → mở cửa sổ **Cài đặt Neural Graph** (chọn phân vùng `Topic` / `Content` / `Type` / `Trust` / `Visibility` / `Agent`, tùy chọn nhãn/cạnh + 5-Setting Privacy Matrix + Learning Log & Working Memory + Trash & SHA-256 Backup Export/Restore).
    - Hỗ trợ responsive trên cửa sổ nhỏ (thu gọn chiều rộng drawer hoặc chuyển sang overlay gọn, đảm bảo không tràn ngang `overflow-x`).

### `MEM3D-06` — Kiểm Thử Tự Động & Kiểm Chứng Thực Tế (QA / Tester)
- **Tệp kiểm thử dự kiến**:
  - `apps/desktop/tests/spatial-graph-layout.spec.ts` *(mới)*: Unit test pure logic cho `summarizeClaimLabel` (tóm tắt tên `<= 24` ký tự, không cắt giữa từ vô nghĩa), `computeSpatialGraphLayout` cho tất cả 6 chế độ phân vùng (`topic` mặc định, `content`, `type`, `trust`, `visibility`, `agent`), kiểm tra các vùng không trùng tâm.
  - `apps/desktop/tests/memory-graph-ui.spec.ts`: Cập nhật test UI cho bố cục 3D full-bleed + Liquid Glass bên phải + cửa sổ mở rộng sang bên trái:
    - Click node từ graph → gọi `scrollIntoView` tới đúng item trong danh sách bên phải + mở Left Flyout Claim Detail.
    - Click nút Settings dưới đáy → chuyển Left Flyout sang Settings + đổi chế độ phân vùng (`topic` → `content` / `type`).
    - Kiểm tra mọi nút chức năng (`Corroborate`, `Contest`, `Hide`, `Soft Forget`, `Hard Forget`) hiển thị kèm icon SVG (`svg.app-icon`), `aria-label` và class nút nổi bật.
  - `apps/desktop/tests/autonomous-memory-retrieval-cutover.spec.ts`: Bổ sung test API cho `GET /api/v1/memory/graph?partitionBy=content` và lưu `graphPreferences` qua `PATCH /api/v1/memory/policies/global`.
- **Verification Gates bắt buộc trước hoàn thành**:
  - `pnpm.cmd lint`, `pnpm.cmd typecheck`, `pnpm.cmd build`
  - `pnpm.cmd test -- --maxWorkers=2`
  - `services\ai-runtime\.venv\Scripts\python.exe -m pytest services/ai-runtime/tests -v`
  - `services\ai-runtime\.venv\Scripts\python.exe scripts/governance/validate_repo.py`
  - Checklist kiểm thử tay Electron GPU: xoay/zoom 3D ở 60fps, kiểm tra Liquid Glass Light & Dark mode, kiểm tra Workspace & Avatar Stage giữ vòng đời độc lập.
