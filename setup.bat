@echo off
<<<<<<< HEAD
<<<<<<< HEAD
setlocal EnableExtensions EnableDelayedExpansion

chcp 65001 >nul 2>&1
cd /d "%~dp0"

set "ROOT_DIR=%CD%"
set "WITH_ML=0"
set "WITH_RUST=0"
set "SKIP_VRM=0"
set "SKIP_VERIFY=0"
set "NO_PAUSE=0"
set "HAS_WARN=0"

:parse_args
if "%~1"=="" goto :args_done
if /i "%~1"=="--with-ml" (set "WITH_ML=1" & shift & goto :parse_args)
if /i "%~1"=="--with-rust" (set "WITH_RUST=1" & shift & goto :parse_args)
if /i "%~1"=="--skip-vrm" (set "SKIP_VRM=1" & shift & goto :parse_args)
if /i "%~1"=="--skip-verify" (set "SKIP_VERIFY=1" & shift & goto :parse_args)
if /i "%~1"=="--no-pause" (set "NO_PAUSE=1" & shift & goto :parse_args)
if /i "%~1"=="--help" goto :show_help
if /i "%~1"=="-h" goto :show_help
if /i "%~1"=="/?" goto :show_help
echo [ERROR] Unknown option: %~1
goto :show_help_error

:args_done
if not exist "%ROOT_DIR%\package.json" (
    echo [ERROR] package.json not found in %ROOT_DIR%. Run setup.bat from the repository root.
    set "EXIT_CODE=1"
    goto :finish
)
if not exist "%ROOT_DIR%\services\ai-runtime\pyproject.toml" (
    echo [ERROR] services\ai-runtime\pyproject.toml not found in %ROOT_DIR%.
    set "EXIT_CODE=1"
    goto :finish
)

rem Clear ELECTRON_RUN_AS_NODE in case setup.bat was launched from VS Code or another Electron host
if defined ELECTRON_RUN_AS_NODE (
    echo [INFO] Clearing ELECTRON_RUN_AS_NODE for this session so Electron commands run properly.
    set "ELECTRON_RUN_AS_NODE="
)

echo ============================================================================
echo  YourCustomWaifu - Automated Windows Environment Setup
echo ============================================================================
echo  Repository : %ROOT_DIR%
echo  Node target: ^>= 22.x + pnpm 12.x
echo  Python     : ^>= 3.11 (prefer 3.12) in services\ai-runtime\.venv
echo  Extras     : WITH_ML=%WITH_ML%, WITH_RUST=%WITH_RUST%, SKIP_VRM=%SKIP_VRM%, SKIP_VERIFY=%SKIP_VERIFY%
echo ============================================================================
echo.

rem ---------------------------------------------------------------------------
rem Step 1: Ensure Node.js (>= 22)
rem ---------------------------------------------------------------------------
echo [1/7] Checking Node.js (^>= 22)...
call :ensure_node
if errorlevel 1 (
    set "EXIT_CODE=1"
    goto :finish
)
echo [OK] Node.js !NODE_VERSION! at !NODE_EXE!
echo.

rem ---------------------------------------------------------------------------
rem Step 2: Ensure pnpm (12.x matching pnpm-workspace.yaml & development-guide.md)
rem ---------------------------------------------------------------------------
echo [2/7] Checking pnpm...
call :ensure_pnpm
if errorlevel 1 (
    set "EXIT_CODE=1"
    goto :finish
)
echo [OK] pnpm !PNPM_VERSION! at !PNPM_EXE!
echo.

rem ---------------------------------------------------------------------------
rem Step 3: Ensure Python (>= 3.11, preferring 3.12)
rem ---------------------------------------------------------------------------
echo [3/7] Checking Python (^>= 3.11, preferring 3.12)...
call :ensure_python
if errorlevel 1 (
    set "EXIT_CODE=1"
    goto :finish
)
echo [OK] Python !PY_VERSION! at !PY_EXE!
echo.

rem ---------------------------------------------------------------------------
rem Step 4: Optional Supporting Languages (Rust for future PyO3/Maturin seam)
rem ---------------------------------------------------------------------------
echo [4/7] Checking optional supporting toolchains...
if "%WITH_RUST%"=="1" (
    call :ensure_rust
    if errorlevel 1 (
        set "EXIT_CODE=1"
        goto :finish
    )
) else (
    echo [INFO] Rust/Maturin ^(ycw_native PyO3 seam^) is optional and not required; pass --with-rust to install.
)
echo.

rem ---------------------------------------------------------------------------
rem Step 5: Install Monorepo Node.js / Electron / Vue Dependencies
rem ---------------------------------------------------------------------------
echo [5/7] Installing monorepo workspace dependencies with pnpm...
call "!PNPM_EXE!" install --frozen-lockfile
if errorlevel 1 (
    echo [ERROR] pnpm install --frozen-lockfile failed.
    set "EXIT_CODE=1"
    goto :finish
)
if exist "%ROOT_DIR%\apps\desktop\node_modules\electron\install.js" (
    if not exist "%ROOT_DIR%\apps\desktop\node_modules\electron\dist\electron.exe" (
        echo [INFO] Ensuring Electron desktop runtime binary is downloaded...
        "!NODE_EXE!" "%ROOT_DIR%\apps\desktop\node_modules\electron\install.js"
        if errorlevel 1 (
            echo [ERROR] Failed to download Electron runtime binary.
            set "EXIT_CODE=1"
            goto :finish
        )
    )
)
echo [INFO] Building shared workspace packages ^(@vrm/platform-contracts, @vrm/shared^)...
call "!PNPM_EXE!" --filter @vrm/desktop build:packages
if errorlevel 1 (
    echo [ERROR] Failed to build shared workspace packages.
    set "EXIT_CODE=1"
    goto :finish
)
echo [OK] Node.js dependencies and shared packages are ready.
echo.

rem ---------------------------------------------------------------------------
rem Step 6: Setup Python Virtual Environment & AI Sidecar Packages
rem ---------------------------------------------------------------------------
echo [6/7] Setting up Python virtual environment ^(services\ai-runtime\.venv^)...
call :setup_python_venv
if errorlevel 1 (
    set "EXIT_CODE=1"
    goto :finish
)
echo [OK] Python AI sidecar environment is ready.
echo.

rem ---------------------------------------------------------------------------
rem Step 7: Download Verified Sample VRM & Run Verification Gate
rem ---------------------------------------------------------------------------
echo [7/7] Finalizing assets and verifying project setup...
if "%SKIP_VRM%"=="0" (
    echo [INFO] Checking/downloading verified sample VRM ^(AvatarSample_B.vrm^)...
    call "!PNPM_EXE!" download:sample-vrm
    if errorlevel 1 (
        echo [WARN] Could not download sample VRM ^(offline or network issue^). You can retry later with: pnpm download:sample-vrm
        set "HAS_WARN=1"
    )
) else (
    echo [INFO] Skipping sample VRM download ^(--skip-vrm^).
)

if "%SKIP_VERIFY%"=="0" (
    call :run_verification
    if errorlevel 1 (
        set "EXIT_CODE=1"
        goto :finish
    )
) else (
    echo [INFO] Skipping automated verification suite ^(--skip-verify^).
)

echo.
echo ============================================================================
if "%HAS_WARN%"=="1" (
    echo  Setup completed with warnings. Check [WARN] lines above.
) else (
    echo  Setup completed successfully!
)
echo ============================================================================
echo  Next commands:
echo    pnpm dev          - Launch Electron Desktop ^(Workspace + Avatar Stage + Python AI Sidecar^)
echo    pnpm dev:guest    - Launch Guest Preview without auth setup
echo    pnpm test         - Run TypeScript ^& Sidecar integration tests
echo    services\ai-runtime\.venv\Scripts\python.exe -m pytest services\ai-runtime\tests -v
echo    pnpm package      - Build Windows NSIS/Portable installers
echo ============================================================================
set "EXIT_CODE=0"
goto :finish

rem ===========================================================================
rem Subroutines
rem ===========================================================================

:ensure_node
call :find_node
if not errorlevel 1 exit /b 0

echo [INFO] Node.js ^>= 22 not found. Attempting automatic installation...
call :install_package "OpenJS.NodeJS.LTS" "nodejs-lts" "Node.js LTS"
if errorlevel 1 exit /b 1

call :refresh_path
call :find_node
if not errorlevel 1 exit /b 0

echo [ERROR] Node.js ^>= 22 is still unavailable. Please install Node.js 22+ manually from https://nodejs.org/ and re-run setup.bat.
exit /b 1

:find_node
set "NODE_EXE="
set "NODE_VERSION="
for /f "delims=" %%p in ('where node.exe 2^>nul') do (
    if not defined NODE_EXE set "NODE_EXE=%%p"
)
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LocalAppData%\Programs\nodejs\node.exe" set "NODE_EXE=%LocalAppData%\Programs\nodejs\node.exe"
if not defined NODE_EXE exit /b 1

for /f "delims=" %%v in ('"!NODE_EXE!" -v 2^>nul') do set "NODE_VERSION=%%v"
if not defined NODE_VERSION exit /b 1

for /f "tokens=1 delims=v." %%m in ("!NODE_VERSION!") do set "NODE_MAJOR=%%m"
echo(!NODE_MAJOR!| findstr /r "^[0-9][0-9]*$" >nul 2>&1
if errorlevel 1 exit /b 1

if !NODE_MAJOR! LSS 22 (
    echo [WARN] Found Node.js !NODE_VERSION!, but Node.js ^>= 22 is required ^(node:sqlite^).
    exit /b 1
)
for %%d in ("!NODE_EXE!") do call :prepend_path "%%~dpd"
exit /b 0

:ensure_pnpm
call :find_pnpm
if not errorlevel 1 (
    for /f "tokens=1 delims=." %%p in ("!PNPM_VERSION!") do set "PNPM_MAJOR=%%p"
    if !PNPM_MAJOR! GEQ 10 exit /b 0
    echo [WARN] Found pnpm !PNPM_VERSION!, upgrading to pnpm 12.x to match pnpm-workspace.yaml...
)

echo [INFO] Installing pnpm 12.x...
where corepack.cmd >nul 2>&1
if not errorlevel 1 (
    call corepack.cmd enable >nul 2>&1
    call corepack.cmd prepare pnpm@latest --activate >nul 2>&1
    call :find_pnpm
    if not errorlevel 1 (
        for /f "tokens=1 delims=." %%p in ("!PNPM_VERSION!") do set "PNPM_MAJOR=%%p"
        if !PNPM_MAJOR! GEQ 10 exit /b 0
    )
)

call :find_npm
if errorlevel 1 (
    echo [ERROR] npm.cmd not found; cannot install pnpm automatically.
    exit /b 1
)
call "!NPM_EXE!" install -g pnpm@12
if errorlevel 1 (
    echo [ERROR] Failed to install pnpm via npm.
    exit /b 1
)
if exist "%AppData%\npm" call :prepend_path "%AppData%\npm"
call :refresh_path
call :find_pnpm
if not errorlevel 1 exit /b 0

echo [ERROR] pnpm was installed but could not be located on PATH. Open a new terminal and re-run setup.bat.
exit /b 1

:find_pnpm
set "PNPM_EXE="
set "PNPM_VERSION="
for /f "delims=" %%p in ('where pnpm.cmd 2^>nul') do (
    if not defined PNPM_EXE set "PNPM_EXE=%%p"
)
if not defined PNPM_EXE if exist "%AppData%\npm\pnpm.cmd" set "PNPM_EXE=%AppData%\npm\pnpm.cmd"
if not defined PNPM_EXE if exist "%LocalAppData%\pnpm\pnpm.cmd" set "PNPM_EXE=%LocalAppData%\pnpm\pnpm.cmd"
if not defined PNPM_EXE (
    for /f "delims=" %%p in ('where pnpm 2^>nul') do (
        if not defined PNPM_EXE set "PNPM_EXE=%%p"
    )
)
if not defined PNPM_EXE exit /b 1

for /f "delims=" %%v in ('call "!PNPM_EXE!" -v 2^>nul') do set "PNPM_VERSION=%%v"
if not defined PNPM_VERSION exit /b 1
for %%d in ("!PNPM_EXE!") do call :prepend_path "%%~dpd"
exit /b 0

:find_npm
set "NPM_EXE="
for /f "delims=" %%p in ('where npm.cmd 2^>nul') do (
    if not defined NPM_EXE set "NPM_EXE=%%p"
)
if not defined NPM_EXE if exist "%ProgramFiles%\nodejs\npm.cmd" set "NPM_EXE=%ProgramFiles%\nodejs\npm.cmd"
if not defined NPM_EXE if exist "%LocalAppData%\Programs\nodejs\npm.cmd" set "NPM_EXE=%LocalAppData%\Programs\nodejs\npm.cmd"
if not defined NPM_EXE exit /b 1
exit /b 0

:ensure_python
call :find_python
if not errorlevel 1 exit /b 0

echo [INFO] Compatible Python ^>= 3.11 not found. Installing Python 3.12...
call :install_package "Python.Python.3.12" "python312" "Python 3.12"
if errorlevel 1 exit /b 1

call :refresh_path
call :find_python
if not errorlevel 1 exit /b 0

echo [ERROR] Python ^>= 3.11 is still unavailable. Please install Python 3.12 from https://www.python.org/downloads/ and re-run setup.bat.
exit /b 1

:find_python
set "PY_EXE="
set "PY_VERSION="
rem Prefer Python 3.12 > 3.11 > 3.13 (best binary wheel support for pydantic/langchain/onnxruntime)
call :try_python_launcher "py -3.12"
if not errorlevel 1 exit /b 0
call :try_python_launcher "py -3.11"
if not errorlevel 1 exit /b 0
call :try_python_launcher "py -3.13"
if not errorlevel 1 exit /b 0
call :try_python_exe "%LocalAppData%\Programs\Python\Python312\python.exe"
if not errorlevel 1 exit /b 0
call :try_python_exe "%LocalAppData%\Programs\Python\Python311\python.exe"
if not errorlevel 1 exit /b 0
call :try_python_exe "%ProgramFiles%\Python312\python.exe"
if not errorlevel 1 exit /b 0
call :try_python_exe "%ProgramFiles%\Python311\python.exe"
if not errorlevel 1 exit /b 0
call :try_python_launcher "python3"
if not errorlevel 1 exit /b 0
call :try_python_launcher "python"
if not errorlevel 1 exit /b 0
call :try_python_launcher "py -3"
if not errorlevel 1 exit /b 0
exit /b 1

:try_python_launcher
set "CAND_CMD=%~1"
!CAND_CMD! -c "import sys, venv; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)" >nul 2>&1
if errorlevel 1 exit /b 1
for /f "usebackq delims=" %%e in (`!CAND_CMD! -c "import sys; print(sys.executable)" 2^>nul`) do set "PY_EXE=%%e"
for /f "usebackq delims=" %%v in (`!CAND_CMD! -c "import sys; print('.'.join(map(str, sys.version_info[:3])))" 2^>nul`) do set "PY_VERSION=%%v"
if not defined PY_EXE exit /b 1
if not exist "!PY_EXE!" exit /b 1
exit /b 0

:try_python_exe
set "CAND_EXE=%~1"
if not exist "!CAND_EXE!" exit /b 1
"!CAND_EXE!" -c "import sys, venv; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)" >nul 2>&1
if errorlevel 1 exit /b 1
set "PY_EXE=!CAND_EXE!"
for /f "usebackq delims=" %%v in (`"!CAND_EXE!" -c "import sys; print('.'.join(map(str, sys.version_info[:3])))" 2^>nul`) do set "PY_VERSION=%%v"
exit /b 0

:ensure_rust
where cargo.exe >nul 2>&1
if errorlevel 1 (
    if exist "%UserProfile%\.cargo\bin\cargo.exe" (
        call :prepend_path "%UserProfile%\.cargo\bin"
    ) else (
        echo [INFO] Rust toolchain not found. Installing via Rustlang.Rustup...
        call :install_package "Rustlang.Rustup" "rustup.install" "Rustup"
        if errorlevel 1 exit /b 1
        call :refresh_path
        if exist "%UserProfile%\.cargo\bin" call :prepend_path "%UserProfile%\.cargo\bin"
        where rustup.exe >nul 2>&1
        if not errorlevel 1 (
            rustup default stable >nul 2>&1
        )
    )
)
where rustc.exe >nul 2>&1
if errorlevel 1 (
    echo [ERROR] rustc not found on PATH after installation. Open a new terminal after Rustup setup and re-run.
    exit /b 1
)
for /f "delims=" %%r in ('rustc --version 2^>nul') do echo [OK] %%r
exit /b 0

:setup_python_venv
set "VENV_DIR=%ROOT_DIR%\services\ai-runtime\.venv"
set "VENV_PY=%VENV_DIR%\Scripts\python.exe"

if exist "!VENV_PY!" (
    "!VENV_PY!" -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)" >nul 2>&1
    if errorlevel 1 (
        echo [WARN] Existing .venv is broken or ^< 3.11. Recreating...
        rmdir /s /q "!VENV_DIR!"
    )
)

if not exist "!VENV_PY!" (
    echo [INFO] Creating virtual environment at services\ai-runtime\.venv...
    "!PY_EXE!" -m venv "!VENV_DIR!"
    if errorlevel 1 (
        echo [ERROR] Failed to create Python virtual environment.
        exit /b 1
    )
)

echo [INFO] Upgrading pip, setuptools, and wheel...
"!VENV_PY!" -m pip install --upgrade pip setuptools wheel
if errorlevel 1 (
    echo [ERROR] Failed to upgrade pip tooling in .venv.
    exit /b 1
)

set "PY_EXTRAS=dev,perf"
if "%WITH_ML%"=="1" set "PY_EXTRAS=dev,perf,ml,api"

echo [INFO] Installing services\ai-runtime[!PY_EXTRAS!] and pyyaml...
"!VENV_PY!" -m pip install -e "%ROOT_DIR%\services\ai-runtime[!PY_EXTRAS!]" pyyaml
if errorlevel 1 (
    echo [ERROR] Failed to install Python AI sidecar dependencies.
    exit /b 1
)

if "%WITH_RUST%"=="1" (
    echo [INFO] Installing maturin for optional PyO3 Rust extensions...
    "!VENV_PY!" -m pip install maturin
    if errorlevel 1 (
        echo [ERROR] Failed to install maturin.
        exit /b 1
    )
)

echo [INFO] Running Python AI sidecar health check...
"!VENV_PY!" -m ycw_runtime.main --health-check
if errorlevel 1 (
    echo [ERROR] Python AI sidecar health check failed.
    exit /b 1
)
exit /b 0

:run_verification
echo [INFO] Running repository governance validation...
"!VENV_PY!" "%ROOT_DIR%\scripts\governance\validate_repo.py"
if errorlevel 1 (
    echo [WARN] Repository governance validation reported issues ^(for example missing docs/release links^). Continuing verification...
    set "HAS_WARN=1"
)

echo [INFO] Running TypeScript typecheck...
call "!PNPM_EXE!" typecheck
if errorlevel 1 (
    echo [ERROR] TypeScript typecheck failed.
    exit /b 1
)

echo [INFO] Running Prettier lint check...
call "!PNPM_EXE!" lint
if errorlevel 1 (
    echo [ERROR] Lint check failed.
    exit /b 1
)

echo [INFO] Running TypeScript ^& Sidecar integration tests...
call "!PNPM_EXE!" exec vitest run --maxWorkers=2
if errorlevel 1 (
    echo [ERROR] Vitest test suite failed.
    exit /b 1
)

echo [INFO] Running Python AI runtime pytest suite...
"!VENV_PY!" -m pytest "%ROOT_DIR%\services\ai-runtime\tests" -v
if errorlevel 1 (
    echo [ERROR] Python pytest suite failed.
    exit /b 1
)

echo [INFO] Running production desktop build...
call "!PNPM_EXE!" build:desktop
if errorlevel 1 (
    echo [ERROR] Desktop build failed.
    exit /b 1
)
exit /b 0

:install_package
set "WINGET_ID=%~1"
set "CHOCO_PKG=%~2"
set "PKG_LABEL=%~3"

where winget.exe >nul 2>&1
if not errorlevel 1 (
    echo [INFO] Installing !PKG_LABEL! via winget ^(!WINGET_ID!^)...
    winget install --id !WINGET_ID! -e --accept-package-agreements --accept-source-agreements
    if not errorlevel 1 exit /b 0
    echo [WARN] winget installation returned non-zero status for !PKG_LABEL!. Checking Chocolatey fallback...
)

where choco.exe >nul 2>&1
if not errorlevel 1 (
    echo [INFO] Installing !PKG_LABEL! via Chocolatey ^(!CHOCO_PKG!^)...
    choco install !CHOCO_PKG! -y
    if not errorlevel 1 exit /b 0
)

echo [ERROR] Automatic installation of !PKG_LABEL! failed ^(neither winget nor choco succeeded^).
exit /b 1

:refresh_path
for /f "usebackq delims=" %%p in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "$parts = @([Environment]::GetEnvironmentVariable('Path','Machine'), [Environment]::GetEnvironmentVariable('Path','User'), $env:Path) -join ';'; ($parts -split ';' | Where-Object { $_ -and $_.Trim() -ne '' } | Select-Object -Unique) -join ';'" 2^>nul`) do (
    set "PATH=%%p"
)
if exist "%ProgramFiles%\nodejs" call :prepend_path "%ProgramFiles%\nodejs"
if exist "%LocalAppData%\Programs\nodejs" call :prepend_path "%LocalAppData%\Programs\nodejs"
if exist "%AppData%\npm" call :prepend_path "%AppData%\npm"
if exist "%LocalAppData%\pnpm" call :prepend_path "%LocalAppData%\pnpm"
if exist "%UserProfile%\.cargo\bin" call :prepend_path "%UserProfile%\.cargo\bin"
exit /b 0

:prepend_path
set "ADD_DIR=%~1"
if "!ADD_DIR:~-1!"=="\" set "ADD_DIR=!ADD_DIR:~0,-1!"
echo ";!PATH!;" | find /i ";!ADD_DIR!;" >nul 2>&1
if errorlevel 1 set "PATH=!ADD_DIR!;!PATH!"
exit /b 0

:show_help
set "EXIT_CODE=0"
goto :print_help

:show_help_error
set "EXIT_CODE=1"

:print_help
=======
=======
>>>>>>> 2a044fada48526f9afdfa2cae82ecdde89c7294b
setlocal EnableExtensions DisableDelayedExpansion

rem ============================================================================
rem  YourCustomWaifu - Automated Windows Setup Script (main branch)
rem  Desktop-First Personal AI Companion (Electron + Vue 3 + Three.js + Python)
rem ============================================================================

pushd "%~dp0" >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Failed to change directory to repository root: "%~dp0"
    exit /b 1
)

set "REPO_ROOT=%CD%"
set "EXIT_CODE=0"

rem Clear ELECTRON_RUN_AS_NODE in case this script is launched from an
rem Electron-hosted terminal (VS Code, Cursor, Antigravity, etc.).
set "ELECTRON_RUN_AS_NODE="

rem --- Default options ---
set "OPT_VERIFY=0"
set "OPT_WITH_ML=0"
set "OPT_SKIP_PYTHON=0"
set "OPT_SKIP_VRM=0"
set "OPT_SKIP_BUILD=0"
set "OPT_LAUNCH=0"
set "OPT_LAUNCH_GUEST=0"
set "OPT_NON_INTERACTIVE=0"

:parse_args
if "%~1"=="" goto :args_done
if /i "%~1"=="--help" goto :show_help
if /i "%~1"=="-h" goto :show_help
if /i "%~1"=="/?" goto :show_help
if /i "%~1"=="--verify" (
    set "OPT_VERIFY=1"
    shift
    goto :parse_args
)
if /i "%~1"=="--with-ml" (
    set "OPT_WITH_ML=1"
    shift
    goto :parse_args
)
if /i "%~1"=="--skip-python" (
    set "OPT_SKIP_PYTHON=1"
    shift
    goto :parse_args
)
if /i "%~1"=="--skip-vrm" (
    set "OPT_SKIP_VRM=1"
    shift
    goto :parse_args
)
if /i "%~1"=="--skip-build" (
    set "OPT_SKIP_BUILD=1"
    shift
    goto :parse_args
)
if /i "%~1"=="--launch" (
    set "OPT_LAUNCH=1"
    shift
    goto :parse_args
)
if /i "%~1"=="--launch-guest" (
    set "OPT_LAUNCH_GUEST=1"
    shift
    goto :parse_args
)
if /i "%~1"=="--non-interactive" (
    set "OPT_NON_INTERACTIVE=1"
    shift
    goto :parse_args
)
echo [ERROR] Unknown option: %~1
echo Run "setup.bat --help" to see supported options.
set "EXIT_CODE=1"
goto :cleanup

:show_help
<<<<<<< HEAD
>>>>>>> 2a044fada48526f9afdfa2cae82ecdde89c7294b
=======
>>>>>>> 2a044fada48526f9afdfa2cae82ecdde89c7294b
echo.
echo Usage: setup.bat [options]
echo.
echo Options:
<<<<<<< HEAD
<<<<<<< HEAD
echo   --with-ml      Install optional Python ML/API extras ^(numpy, onnxruntime, fastapi, uvicorn^)
echo   --with-rust    Install Rust ^(rustup^) + maturin for future ycw_native PyO3 extensions
echo   --skip-vrm     Skip downloading sample VRM ^(AvatarSample_B.vrm^)
echo   --skip-verify  Skip governance, lint, typecheck, tests, and build verification
echo   --no-pause     Do not pause at exit ^(recommended for CI/automation^)
echo   --help, -h     Show this help message
echo.
goto :finish

:finish
if "%NO_PAUSE%"=="0" (
    set "CMDLINE_SAFE=!cmdcmdline!"
    echo "!CMDLINE_SAFE!" | findstr /i /c:"\"\"%~f0\"\"" >nul 2>&1
    if not errorlevel 1 (
        echo.
        pause
    )
)
exit /b %EXIT_CODE%
=======
=======
>>>>>>> 2a044fada48526f9afdfa2cae82ecdde89c7294b
echo   --verify           Run lint, typecheck, Vitest, pytest, and governance checks after setup
echo   --with-ml          Install optional Python ML extras (numpy, onnxruntime) into .venv
echo   --skip-python      Skip Python AI sidecar .venv setup (uses LocalTSRuntimeGateway fallback)
echo   --skip-vrm         Skip downloading AvatarSample_B.vrm (~21 MB)
echo   --skip-build       Build shared workspace packages only; skip full desktop build
echo   --launch           Launch the Electron desktop app (pnpm dev) after setup
echo   --launch-guest     Launch Guest Preview mode (pnpm dev:guest) after setup
echo   --non-interactive  Do not prompt for confirmation or pause on exit
echo   -h, --help         Show this help message
echo.
goto :cleanup_no_pause

:args_done

echo ============================================================================
echo  YourCustomWaifu - Automated Project Setup
echo  Repository: %REPO_ROOT%
echo ============================================================================
echo.

rem ----------------------------------------------------------------------------
rem [0/7] Verify repository structure
rem ----------------------------------------------------------------------------
if not exist "package.json" goto :invalid_repo
if not exist "pnpm-workspace.yaml" goto :invalid_repo
if not exist "apps\desktop\package.json" goto :invalid_repo
if not exist "services\ai-runtime\pyproject.toml" goto :invalid_repo
goto :step_node

:invalid_repo
echo [ERROR] Required project manifests not found in "%REPO_ROOT%".
echo         Please run setup.bat from the YourCustomWaifu repository root.
set "EXIT_CODE=1"
goto :cleanup

rem ----------------------------------------------------------------------------
rem [1/7] Locate and verify Node.js (>= 22.0.0 required for node:sqlite)
rem ----------------------------------------------------------------------------
:step_node
echo [1/7] Checking Node.js (^>= 22.0.0)...
call :find_node
if errorlevel 1 (
    set "EXIT_CODE=1"
    goto :cleanup
)

for /f "delims=" %%v in ('node -e "console.log(process.versions.node)"') do set "NODE_VERSION=%%v"
node -e "const major = parseInt(process.versions.node.split('.')[0], 10); process.exit(major >= 22 ? 0 : 1);"
if errorlevel 1 (
    echo [ERROR] Node.js v%NODE_VERSION% is too old.
    echo         YourCustomWaifu requires Node.js ^>= 22.0.0 for built-in node:sqlite ^(DatabaseSync^).
    echo         Recommended version ^(.node-version^): 22.14.0+ or 24 LTS.
    set "EXIT_CODE=1"
    goto :cleanup
)
echo [OK] Node.js v%NODE_VERSION% detected.
echo.

rem ----------------------------------------------------------------------------
rem [2/7] Locate or bootstrap pnpm (v9 lockfile compatibility)
rem ----------------------------------------------------------------------------
echo [2/7] Checking pnpm...
call :find_or_install_pnpm
if errorlevel 1 (
    set "EXIT_CODE=1"
    goto :cleanup
)

for /f "delims=" %%v in ('call pnpm --version') do set "PNPM_VERSION=%%v"
echo [OK] pnpm v%PNPM_VERSION% ready.
echo.

rem ----------------------------------------------------------------------------
rem [3/7] Locate Python (>= 3.11, preferring 3.12) for AI Sidecar
rem ----------------------------------------------------------------------------
set "PY_CMD="
set "PY_ARGS="
set "PY_VERSION="
set "VENV_PY=%REPO_ROOT%\services\ai-runtime\.venv\Scripts\python.exe"

if "%OPT_SKIP_PYTHON%"=="1" (
    echo [3/7] Skipping Python AI Sidecar setup ^(--skip-python^).
    echo [INFO] Desktop app will use LocalTSRuntimeGateway fallback.
    echo.
    goto :step_pnpm_install
)

echo [3/7] Checking Python (^>= 3.11, preferring 3.12)...
call :find_python
if errorlevel 1 (
    echo [WARN] Could not configure Python ^>= 3.11.
    echo        You can still run with --skip-python ^(uses LocalTSRuntimeGateway fallback^),
    echo        or install Python 3.12 from https://www.python.org/downloads/ and re-run setup.bat.
    set "EXIT_CODE=1"
    goto :cleanup
)
echo [OK] Python %PY_VERSION% detected ^(%PY_CMD% %PY_ARGS%^).
echo.

rem ----------------------------------------------------------------------------
rem [4/7] Install Monorepo Node.js dependencies
rem ----------------------------------------------------------------------------
:step_pnpm_install
echo [4/7] Installing Node.js workspace dependencies ^(pnpm install --frozen-lockfile^)...
call pnpm install --frozen-lockfile
if errorlevel 1 (
    echo [ERROR] pnpm install --frozen-lockfile failed.
    set "EXIT_CODE=1"
    goto :cleanup
)

rem Guard against skipped Electron binary download (e.g., pnpm v10 build-script policy)
if not exist "apps\desktop\node_modules\electron\dist\electron.exe" (
    if exist "apps\desktop\node_modules\electron\install.js" (
        echo [INFO] Electron binary missing after install; running electron install.js...
        node "apps\desktop\node_modules\electron\install.js"
        if errorlevel 1 (
            echo [ERROR] Failed to download Electron runtime binary.
            set "EXIT_CODE=1"
            goto :cleanup
        )
    )
)
echo [OK] Monorepo dependencies installed.
echo.

rem ----------------------------------------------------------------------------
rem [5/7] Provision Python AI Sidecar virtual environment (.venv)
rem ----------------------------------------------------------------------------
if "%OPT_SKIP_PYTHON%"=="1" goto :step_build

echo [5/7] Setting up Python AI Sidecar ^(services\ai-runtime\.venv^)...
set "RECREATE_VENV=0"
if exist "%VENV_PY%" (
    "%VENV_PY%" -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)" >nul 2>&1
    if errorlevel 1 (
        echo [WARN] Existing .venv is broken or older than Python 3.11; recreating...
        set "RECREATE_VENV=1"
    )
) else (
    set "RECREATE_VENV=1"
)

if "%RECREATE_VENV%"=="1" (
    if exist "services\ai-runtime\.venv" (
        rmdir /s /q "services\ai-runtime\.venv"
    )
    %PY_CMD% %PY_ARGS% -m venv "services\ai-runtime\.venv"
    if errorlevel 1 (
        echo [ERROR] Failed to create virtual environment at services\ai-runtime\.venv.
        set "EXIT_CODE=1"
        goto :cleanup
    )
)

echo [INFO] Upgrading pip inside .venv...
"%VENV_PY%" -m pip install --upgrade pip
if errorlevel 1 (
    echo [WARN] pip upgrade failed; continuing with existing pip version.
)

if "%OPT_WITH_ML%"=="1" (
    echo [INFO] Installing ycw-ai-runtime[dev,perf,ml] + pyyaml...
    "%VENV_PY%" -m pip install -e ".\services\ai-runtime[dev,perf,ml]" pyyaml
) else (
    echo [INFO] Installing ycw-ai-runtime[dev,perf] + pyyaml...
    "%VENV_PY%" -m pip install -e ".\services\ai-runtime[dev,perf]" pyyaml
)
if errorlevel 1 (
    echo [ERROR] Failed to install Python AI Sidecar dependencies.
    set "EXIT_CODE=1"
    goto :cleanup
)

echo [INFO] Verifying Python AI Sidecar health check...
"%VENV_PY%" -m ycw_runtime.main --health-check
if errorlevel 1 (
    echo [ERROR] Python AI Sidecar health check failed.
    set "EXIT_CODE=1"
    goto :cleanup
)
echo [OK] Python AI Sidecar ready at services\ai-runtime\.venv.
echo.

rem ----------------------------------------------------------------------------
rem [6/7] Build shared packages and Electron desktop bundles
rem ----------------------------------------------------------------------------
:step_build
if "%OPT_SKIP_BUILD%"=="1" (
    echo [6/7] Building shared workspace packages ^(--skip-build^)...
    call pnpm --filter @vrm/desktop build:packages
    if errorlevel 1 (
        echo [ERROR] Failed to build workspace packages ^(@vrm/platform-contracts, @vrm/shared^).
        set "EXIT_CODE=1"
        goto :cleanup
    )
    echo [OK] Shared packages built.
) else (
    echo [6/7] Building desktop application ^(packages + main + preload + renderer^)...
    call pnpm build
    if errorlevel 1 (
        echo [ERROR] Desktop production build failed.
        set "EXIT_CODE=1"
        goto :cleanup
    )
    echo [OK] Desktop build complete.
)
echo.

rem ----------------------------------------------------------------------------
rem [7/7] Download and verify sample VRM avatar asset
rem ----------------------------------------------------------------------------
if "%OPT_SKIP_VRM%"=="1" (
    echo [7/7] Skipping sample VRM download ^(--skip-vrm^).
    echo.
    goto :step_verify
)

echo [7/7] Ensuring sample VRM asset ^(AvatarSample_B.vrm^)...
call pnpm download:sample-vrm
if errorlevel 1 (
    echo [WARN] Could not download AvatarSample_B.vrm ^(offline or network issue^).
    echo        You can retry later with: pnpm download:sample-vrm
    echo        Or load your own .vrm file in Avatar Settings.
) else (
    echo [OK] Sample VRM verified at apps\desktop\assets\sample-vrm\AvatarSample_B.vrm.
)
echo.

rem ----------------------------------------------------------------------------
rem Optional verification gates (--verify)
rem ----------------------------------------------------------------------------
:step_verify
if "%OPT_VERIFY%"=="0" goto :step_summary

echo ============================================================================
echo  Running Verification Gates ^(--verify^)
echo ============================================================================
echo.

echo [VERIFY 1/5] Prettier formatting check ^(pnpm lint^)...
call pnpm lint
if errorlevel 1 (
    echo [ERROR] pnpm lint failed.
    set "EXIT_CODE=1"
    goto :cleanup
)

echo [VERIFY 2/5] TypeScript typecheck ^(pnpm typecheck^)...
call pnpm typecheck
if errorlevel 1 (
    echo [ERROR] pnpm typecheck failed.
    set "EXIT_CODE=1"
    goto :cleanup
)

echo [VERIFY 3/5] TypeScript & Sidecar Vitest suite ^(pnpm test^)...
call pnpm test
if errorlevel 1 (
    echo [ERROR] pnpm test failed.
    set "EXIT_CODE=1"
    goto :cleanup
)

if "%OPT_SKIP_PYTHON%"=="0" (
    echo [VERIFY 4/5] Python AI Sidecar pytest suite...
    "%VENV_PY%" -m pytest services\ai-runtime\tests -v
    if errorlevel 1 (
        echo [ERROR] pytest failed.
        set "EXIT_CODE=1"
        goto :cleanup
    )
) else (
    echo [VERIFY 4/5] Skipping pytest ^(--skip-python^).
)

echo [VERIFY 5/5] Repository governance check...
if "%OPT_SKIP_PYTHON%"=="0" (
    "%VENV_PY%" scripts\governance\validate_repo.py
) else (
    call pnpm validate:governance
)
if errorlevel 1 (
    echo [WARN] Governance check reported issues ^(see output above^).
)
echo.

rem ----------------------------------------------------------------------------
rem Summary and optional app launch
rem ----------------------------------------------------------------------------
:step_summary
echo ============================================================================
echo  Setup Complete - YourCustomWaifu
echo ============================================================================
echo  Node.js       : v%NODE_VERSION%
echo  pnpm          : v%PNPM_VERSION%
if "%OPT_SKIP_PYTHON%"=="0" (
    echo  Python Sidecar: %VENV_PY% ^(v%PY_VERSION%^)
) else (
    echo  Python Sidecar: Skipped ^(using LocalTSRuntimeGateway fallback^)
)
if exist "apps\desktop\assets\sample-vrm\AvatarSample_B.vrm" (
    echo  Sample VRM    : apps\desktop\assets\sample-vrm\AvatarSample_B.vrm
) else (
    echo  Sample VRM    : Not cached ^(run: pnpm download:sample-vrm^)
)
echo.
echo  Quick Commands ^(clear ELECTRON_RUN_AS_NODE if using an IDE terminal^):
echo    set ELECTRON_RUN_AS_NODE=
echo    pnpm dev              ^| Launch Workspace + Avatar Stage + AI Sidecar
echo    pnpm dev:guest        ^| Launch Guest Preview without login
echo    pnpm typecheck        ^| Run TypeScript strict typecheck
echo    pnpm lint             ^| Check Prettier formatting
echo    pnpm test             ^| Run Vitest suite
if "%OPT_SKIP_PYTHON%"=="0" (
    echo    services\ai-runtime\.venv\Scripts\python.exe -m pytest services\ai-runtime\tests -v
)
echo    pnpm test:smoke       ^| Run real Electron smoke test
echo    pnpm package          ^| Build Windows NSIS ^& Portable installers
echo ============================================================================
echo.

if "%OPT_LAUNCH%"=="1" (
    echo [INFO] Launching YourCustomWaifu ^(pnpm dev^)...
    call pnpm dev
    set "EXIT_CODE=%ERRORLEVEL%"
    goto :cleanup_no_pause
)

if "%OPT_LAUNCH_GUEST%"=="1" (
    echo [INFO] Launching YourCustomWaifu Guest Preview ^(pnpm dev:guest^)...
    call pnpm dev:guest
    set "EXIT_CODE=%ERRORLEVEL%"
    goto :cleanup_no_pause
)

goto :cleanup

rem ============================================================================
rem Subroutines
rem ============================================================================

:find_node
where node >nul 2>&1
if not errorlevel 1 exit /b 0

for %%d in (
    "%ProgramFiles%\nodejs"
    "%ProgramFiles(x86)%\nodejs"
    "%LOCALAPPDATA%\Programs\nodejs"
    "%NVM_SYMLINK%"
) do (
    if not "%%~d"=="" (
        if exist "%%~d\node.exe" (
            set "PATH=%%~d;%PATH%"
            echo [INFO] Added "%%~d" to session PATH.
            exit /b 0
        )
    )
)

echo [WARN] Node.js not found on PATH or standard install directories.
where winget >nul 2>&1
if errorlevel 1 goto :node_missing_help

if "%OPT_NON_INTERACTIVE%"=="1" goto :node_missing_help

set "INSTALL_NODE="
set /p "INSTALL_NODE=Install Node.js LTS via winget now? [Y/N]: "
if /i not "%INSTALL_NODE%"=="Y" goto :node_missing_help

echo [INFO] Installing OpenJS.NodeJS.LTS via winget...
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
if errorlevel 1 (
    echo [ERROR] winget failed to install Node.js LTS.
    exit /b 1
)
if exist "%ProgramFiles%\nodejs\node.exe" (
    set "PATH=%ProgramFiles%\nodejs;%PATH%"
)
where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js installed, but PATH was not refreshed. Open a new terminal and re-run setup.bat.
    exit /b 1
)
exit /b 0

:node_missing_help
echo [ERROR] Node.js ^>= 22.0.0 is required ^(recommended: v22.14.0+ or v24 LTS^).
echo         Install via winget: winget install -e --id OpenJS.NodeJS.LTS
echo         Or download from : https://nodejs.org/
exit /b 1

:find_or_install_pnpm
where pnpm >nul 2>&1
if not errorlevel 1 exit /b 0

for %%d in (
    "%LOCALAPPDATA%\pnpm"
    "%APPDATA%\npm"
    "%USERPROFILE%\.local\share\pnpm"
) do (
    if exist "%%~d\pnpm.cmd" (
        set "PATH=%%~d;%PATH%"
        echo [INFO] Added "%%~d" to session PATH.
        exit /b 0
    )
    if exist "%%~d\pnpm.exe" (
        set "PATH=%%~d;%PATH%"
        echo [INFO] Added "%%~d" to session PATH.
        exit /b 0
    )
)

where corepack >nul 2>&1
if not errorlevel 1 (
    echo [INFO] Enabling pnpm@9 via Corepack...
    call corepack enable >nul 2>&1
    call corepack prepare pnpm@9 --activate
    where pnpm >nul 2>&1
    if not errorlevel 1 exit /b 0
)

echo [INFO] Installing pnpm@9 globally via npm...
call npm install -g pnpm@9
if errorlevel 1 (
    echo [ERROR] Failed to install pnpm@9 via npm.
    exit /b 1
)
if exist "%APPDATA%\npm\pnpm.cmd" (
    set "PATH=%APPDATA%\npm;%PATH%"
)
where pnpm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] pnpm installed, but not found on PATH. Check "%APPDATA%\npm".
    exit /b 1
)
exit /b 0

:find_python
rem Priority aligns with apps/desktop/electron/server/runtime/python-interpreter.ts
rem Prefer Python 3.12 first (CI & tested wheel compatibility), then 3.11 / 3.13 / generic >=3.11.
call :probe_python py -3.12 && exit /b 0
call :probe_python py -3.11 && exit /b 0
call :probe_python py -3.13 && exit /b 0
call :probe_python python3 "" && exit /b 0
call :probe_python python "" && exit /b 0
call :probe_python py -3 && exit /b 0

where winget >nul 2>&1
if errorlevel 1 exit /b 1
if "%OPT_NON_INTERACTIVE%"=="1" exit /b 1

set "INSTALL_PY="
set /p "INSTALL_PY=Python >= 3.11 not found. Install Python 3.12 via winget now? [Y/N]: "
if /i not "%INSTALL_PY%"=="Y" exit /b 1

echo [INFO] Installing Python 3.12 via winget...
winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements
if errorlevel 1 exit /b 1

call :probe_python py -3.12 && exit /b 0
call :probe_python python "" && exit /b 0
exit /b 1

:probe_python
set "CAND_CMD=%~1"
set "CAND_ARG=%~2"
%CAND_CMD% %CAND_ARG% -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)" >nul 2>&1
if errorlevel 1 exit /b 1
%CAND_CMD% %CAND_ARG% -m venv --help >nul 2>&1
if errorlevel 1 exit /b 1
set "PY_CMD=%CAND_CMD%"
set "PY_ARGS=%CAND_ARG%"
for /f "delims=" %%v in ('%CAND_CMD% %CAND_ARG% -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')"') do set "PY_VERSION=%%v"
exit /b 0

:cleanup
if "%OPT_NON_INTERACTIVE%"=="0" (
    setlocal EnableDelayedExpansion
    set "_CMDLINE=!cmdcmdline!"
    if not "!_CMDLINE!"=="!_CMDLINE:/c=!" (
        if not "!_CMDLINE!"=="!_CMDLINE:%~nx0=!" (
            if "!_CMDLINE!"=="!_CMDLINE:--=!" (
                echo.
                pause
            )
        )
    )
    endlocal
)

:cleanup_no_pause
popd >nul 2>&1
endlocal & exit /b %EXIT_CODE%
<<<<<<< HEAD
>>>>>>> 2a044fada48526f9afdfa2cae82ecdde89c7294b
=======
>>>>>>> 2a044fada48526f9afdfa2cae82ecdde89c7294b
