---
id: D-SOL-001
title: "Solaris Component Architecture"
domain: solaris
type: architecture
status: approved
owner: system-architect
---

# Solaris Component Architecture

```mermaid
flowchart TB
    subgraph WorkspaceRenderer["Workspace Renderer (Vue 3 + Three.js)"]
        TV["ToolsView.vue"]
        SC["SolarisCanvas.vue"]
        HUD["SolarisHUD / Breadcrumb / Search / MotionControls"]
        WB["ToolWorkbenchOverlay.vue\n(Overview · Configuration · Test Playground)"]
        ENG["SolarisEngine\n(Three.js, Camera, Simulation, Lifecycle)"]
        SVC["solaris-service.ts\n(HTTP + desktopAPI.toolLibrary client)"]
    end

    subgraph ElectronMain["Electron Main & Preload"]
        PRE["Preload contextBridge\n(window.desktopAPI.toolLibrary)"]
        IPC["Main IPC Handlers\n(tool-library:pick-directory / pick-file)"]
        DGS["DirectoryGrantService\n(SolarisDirectoryGrantRegistry)"]
    end

    subgraph ControlPlane["TypeScript Control Plane (Node.js)"]
        RT["tool-library.routes.ts\n(/api/v1/tool-library/*)"]
        CAT["ToolCatalogService &\nToolDefinitionRegistry"]
        CFG["ToolConfigurationService"]
        TST["ToolTestService"]
        SYS["System Handlers\n(system_info, resource_monitor, process_inspector)"]
        FS["Filesystem Handlers\n(directory_explorer, file_search, file_metadata, file_reader)"]
        FAP["FileAccessPolicy\n(Canonical Realpath & Denylist)"]
        REPO["ToolLibraryRepository\n(SQLite Migration 013)"]
    end

    TV --> SC
    TV --> HUD
    TV --> WB
    SC --> ENG
    TV --> SVC
    WB --> SVC
    SVC -->|HTTP + CSRF + Bearer| RT
    SVC -->|Typed IPC| PRE
    PRE --> IPC
    IPC --> DGS
    RT --> CAT
    RT --> CFG
    RT --> TST
    CFG --> REPO
    TST --> REPO
    TST --> SYS
    TST --> FS
    FS --> DGS
    FS --> FAP
```
