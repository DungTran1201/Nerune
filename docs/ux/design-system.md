---
id: UX-DESIGN-SYSTEM
title: Desktop Frosted Glass Design System
domain: ux
status: verified
owner: vue-ui-engineer
last_verified: 2026-12-02
---

# Desktop Design System

- **Dual Themes**: Switchable `light` (default Pure White) and `dark` (Pure Black) via `[data-theme]` in `apps/desktop/src/assets/tokens.css`.
- **Crisp Windows-Matched Corner Geometry**: Both floating Panel (`mainWindow`) and Menubar (`menubarWindow`) use `10px` native/CSS corner radius (`--radius-window: 10px`, `--radius-card: 10px`, `--radius-sm: 6px`), synchronized with `platform-glass.ts` (`WINDOW_GLASS_RADIUS_DIP = 10`).
- **Frosted Backdrop Engine (`platform-glass.ts`)**: Probes `DWMWA_USE_HOSTBACKDROPBRUSH` (`17`) at startup; uses `HostBackdropBrush` on Windows 11+ and minimal-tint `ACCENT_ENABLE_ACRYLICBLURBEHIND` (`04FFFFFF`/`04000000`) on Windows 10 so live background windows/videos blur without opaque black wedges.
- **Interactive Control Surface Tokens**: Functional buttons use explicit surface, contrast, and crisp stroke tokens (`--btn-glass-bg`, `--btn-glass-border`, `--btn-glass-hover-bg`, plus semantic `success`, `warning`, `info`, `danger` variants) paired with `<AppIcon>` SVG symbols (`>= 4.5:1` contrast on Light & Dark glass).
- **Menubar Notch Geometry (`packages/shared/src/notch-geometry.ts`)**: Floating rounded pill snaps cleanly to horizontal/vertical screen edges and 90-degree L-corners using matching SVG `<clipPath>` and Win32 GDI `PathToRegion` (`CLEAR_BLUR` keeps outer concave pockets transparent).
