---
id: UX-DESIGN-SYSTEM
title: Desktop Frosted Glass Design System
domain: ux
status: verified
owner: vue-ui-engineer
last_verified: 2026-11-29
---

# Desktop Design System

- **Dual Themes**: Switchable `light` (default Pure White) and `dark` (Pure Black) via `[data-theme]` in `apps/desktop/src/assets/tokens.css`.
- **Frosted Backdrop Engine (`platform-glass.ts`)**: Probes `DWMWA_USE_HOSTBACKDROPBRUSH` (`17`) at startup; uses `HostBackdropBrush` on Windows 11+ and minimal-tint `ACCENT_ENABLE_ACRYLICBLURBEHIND` (`04FFFFFF`/`04000000`) on Windows 10 so live background windows/videos blur without opaque black wedges.
- **Menubar Notch Geometry (`packages/shared/src/notch-geometry.ts`)**: Floating rounded pill snaps cleanly to horizontal/vertical screen edges and 90-degree L-corners using matching SVG `<clipPath>` and Win32 GDI `PathToRegion` (`CLEAR_BLUR` keeps outer concave pockets transparent).
