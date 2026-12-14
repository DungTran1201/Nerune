<div align="center">

<img src="assets/branding/nerune-banner.svg" alt="Nerune — Desktop-First Personal AI Companion & 3D VRM Stage" width="100%" />

<br />

<img src="assets/branding/nerune-logo.png" alt="Nerune Exclusive Emblem" width="112" />

<h1>Nerune</h1>

<p><strong>A Desktop-First Personal AI Companion with an Independent Transparent 3D VRM Avatar Stage, SOLARIS Agent Galaxy, and Local-First Neural Memory.</strong></p>

<p>
  <a href="https://github.com/DungTran1201/Nerune/releases/latest">
    <img src="https://img.shields.io/badge/Release-v1.0.0-38BDF8?style=for-the-badge&logo=github&logoColor=white" alt="Release v1.0.0" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20(x64)-8B5CF6?style=for-the-badge&logo=windows&logoColor=white" alt="Windows 10/11" />
  <img src="https://img.shields.io/badge/Runtime-Zero%20Prerequisites-10B981?style=for-the-badge" alt="Zero Prerequisites" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-5EEAD4?style=for-the-badge" alt="MIT License" />
  </a>
</p>

<p>
  <a href="#-installation-no-coding-or-commands-required">Download &amp; Install</a> •
  <a href="#-meet-nerune">Meet Nerune</a> •
  <a href="#-key-capabilities">Capabilities</a> •
  <a href="#%EF%B8%8F-desktop-controls--shortcuts">Shortcuts</a> •
  <a href="#-security--privacy">Security</a>
</p>

</div>

---

## ✨ Meet Nerune

**Nerune** (YourCustomWaifu) reimagines your personal AI assistant as a true native desktop companion rather than a disposable browser tab. Built on **Electron**, **Vue 3**, **Three.js (`@pixiv/three-vrm`)**, **Node.js `node:sqlite`**, and a bundled **Python 3.12 asyncio AI Sidecar**, Nerune runs privately on your PC with two decoupled native windows:

- **Workspace Window** — A calm, text-focused command center for conversations, agent personalization, SOLARIS 3D tool constellations, memory management, local/cloud model configuration, and encrypted account security.
- **Avatar Stage Window** — A separate frameless, transparent, always-on-top 3D VRM window that renders your companion with natural procedural breathing, periodic blinking, cursor gaze-tracking, and floating hover controls—remaining alive on your desktop even after you close the Workspace.

---

## 📦 Installation (No Coding or Commands Required)

You **do not** need to install Node.js, Python, Git, pnpm, or type a single terminal command. Everything required to run Nerune—including the Electron desktop shell, local SQLite engine, standalone Python 3.12 AI Sidecar (`ycw-ai-runtime`), GGUF inference engine, and default 3D VRM avatar—is pre-packaged automatically.

### Option A — Windows Installer (Recommended)

1. Open the **[Latest GitHub Release (v1.0.0)](https://github.com/DungTran1201/Nerune/releases/latest)**.
2. Under **Assets**, download **`Nerune-Setup-1.0.0.exe`**.
3. Double-click **`Nerune-Setup-1.0.0.exe`** and follow the setup wizard.
   - Automatically installs the application, embedded AI runtime, and default 3D VRM model.
   - Creates Desktop and Start Menu shortcuts and launches Nerune when finished.

### Option B — Zero-Install Portable Edition

1. Download **`Nerune-1.0.0-Portable.exe`** from **[Releases](https://github.com/DungTran1201/Nerune/releases/latest)**.
2. Double-click to launch immediately from any folder or USB drive—no installation wizard required.

> **First Launch Tip:** Create a local account (encrypted offline via Windows DPAPI) or launch straight into your companion workspace, open **Connections** to connect a cloud provider (Gemini, OpenAI, Anthropic) or download an offline **Qwen3** model, and toggle the **Avatar Stage** (`Ctrl+Shift+A`) to bring your 3D VRM companion onto your desktop.

---

## 🚀 Key Capabilities

| Pillar | What It Delivers |
| :--- | :--- |
| **🪟 Decoupled Workspace & 3D Stage** | Closing or minimizing the Workspace never interrupts the Avatar Stage or background AI runtime. Supports custom `.vrm` imports, orientation calibration, scale presets, and click-through desktop overlay mode. |
| **🌌 SOLARIS Agent Galaxy** | Interactive 3D orbital workbench (`Three.js`) to create specialized agents, bind modular **Skills**, enforce operational **Rules**, and grant fine-grained directory/system permissions to **Tools**. |
| **🧠 Autonomous Neural Memory Graph** | Local SQLite WAL knowledge graph (`Neuron` & `Synapse` nodes) combining lexical search, 128-d vector similarity, and cycle-safe 2-hop graph expansion inside a prompt-injection-sanitized `MemoryCapsule`. |
| **⚡ Adaptive Context & Compression (ACCE)** | Deterministic-first intent routing, dynamic skill/tool schema loading, prompt-cache analytics, and automatic context compression so conversations stay fast and token-efficient. |
| **🤖 Local Offline & Cloud Models** | Run offline **GGUF** (`llama-cpp-python`) and **`.safetensors`** weights with built-in hardware evaluation and HuggingFace downloading, or connect **Google Gemini**, **OpenAI**, and **Anthropic**. |
| **👁️ Screen & Vision Understanding** | Optional multimodal and ONNX vision analysis pipelines under strict OS sandbox and consent boundaries. |

---

## ⌨️ Desktop Controls & Shortcuts

| Control | Action |
| :--- | :--- |
| **`Ctrl + Shift + A`** | Toggle **Avatar Stage** visibility globally from any application |
| **`Ctrl + Shift + M`** | Toggle **Click-Through Overlay Mode** (mouse events pass straight to windows underneath) |
| **System Tray Icon** | Open Workspace, Show/Hide Stage, Pause/Resume Animation, Avatar Settings, or Quit App |
| **Stage Floating Kebab Menu** | Drag position, switch scale presets, toggle gaze/blink, hide Stage, or jump back to Workspace |

---

## 🔒 Security & Privacy

Nerune is engineered as a **local-first, security-hardened Electron desktop application**:

- **OS-Backed Key Vault**: API keys and the AES-256 master key are encrypted using Windows DPAPI (`safeStorage`) and never stored in plaintext.
- **Sandboxed Renderers**: `contextIsolation = true`, `nodeIntegration = false`, `sandbox = true`, `webSecurity = true`, and strict Content Security Policy (CSP) headers.
- **Typed IPC Boundary**: Renderer windows communicate strictly through allowlisted `window.desktopAPI` channels with sender-frame validation.
- **Permission-Gated Tools**: Filesystem and execution tools require explicit user directory grants and confirmation before execution.
- **Local Data Ownership**: Conversations, neural memory graphs, and preferences live locally in `%APPDATA%\Nerune\data\vrm.db`.

---

## 🛠️ Building from Source (For Developers)

<details>
<summary>Expand developer setup, test suites, and Windows packaging commands</summary>

### Prerequisites (Source Build Only)
- **Node.js** `>= 22.0.0` (built-in `node:sqlite`)
- **pnpm** `12.x`
- **Python** `3.12` (with `uv` for building the standalone runtime bundle)

### Quick Setup & Development

```powershell
# Automated Windows dev environment setup (Node, pnpm, Python .venv, build, sample VRM)
setup.bat

# Or manually via pnpm:
pnpm install
pnpm dev
```

### Verification & Packaging

```powershell
pnpm lint
pnpm typecheck
pnpm test
py -3.12 -m pytest services/ai-runtime/tests -v
pnpm test:smoke

# Build standalone Python AI runtime + Windows NSIS & Portable installers
powershell -ExecutionPolicy Bypass -File scripts/build-standalone-python.ps1
pnpm package
```

</details>

---

## 📄 License

Licensed under the [MIT License](LICENSE).
