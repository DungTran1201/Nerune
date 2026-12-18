@echo off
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
set "OPT_WITH_SAFETENSORS=0"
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
if /i "%~1"=="--with-safetensors" (
    set "OPT_WITH_SAFETENSORS=1"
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
if /i "%~1"=="--no-pause" (
    set "OPT_NON_INTERACTIVE=1"
    shift
    goto :parse_args
)
echo [ERROR] Unknown option: %~1
echo Run "setup.bat --help" to see supported options.
set "EXIT_CODE=1"
goto :cleanup

:show_help
echo.
echo Usage: setup.bat [options]
echo.
echo Options:
echo   --verify           Run lint, typecheck, Vitest, pytest, and governance checks after setup
echo   --with-ml          Install optional Python ML extras (numpy, onnxruntime) into .venv
echo   --with-safetensors Install optional Safetensors engine (safetensors, torch, transformers, accelerate) into .venv
echo   --skip-python      Skip Python AI sidecar .venv setup (uses LocalTSRuntimeGateway fallback)
echo   --skip-vrm         Skip downloading AvatarSample_B.vrm (~21 MB)
echo   --skip-build       Build shared workspace packages only; skip full desktop build
echo   --launch           Launch the Electron desktop app (pnpm dev) after setup
echo   --launch-guest     Launch Guest Preview mode (pnpm dev:guest) after setup
echo   --non-interactive  Do not prompt for confirmation or pause on exit
echo   --no-pause         Alias for --non-interactive (do not pause on exit)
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
rem [1/7] Locate and verify Node.js (>= 22.13.0 required for unflagged node:sqlite)
rem ----------------------------------------------------------------------------
:step_node
echo [1/7] Checking Node.js (^>= 22.13.0)...
call :find_node
if errorlevel 1 (
    set "EXIT_CODE=1"
    goto :cleanup
)

for /f "delims=" %%v in ('node -e "console.log(process.versions.node)"') do set "NODE_VERSION=%%v"
node -e "const [maj, min] = process.versions.node.split('.').map(Number); process.exit(maj > 22 || (maj === 22 && min >= 13) ? 0 : 1);"
if errorlevel 1 (
    echo [ERROR] Node.js v%NODE_VERSION% is too old.
    echo         Nerune requires Node.js ^>= 22.13.0 for unflagged built-in node:sqlite ^(DatabaseSync^).
    echo         Recommended version ^(.node-version^): 22.14.0+ or 24 LTS.
    set "EXIT_CODE=1"
    goto :cleanup
)
echo [OK] Node.js v%NODE_VERSION% detected.
echo.

rem ----------------------------------------------------------------------------
rem [2/7] Locate or bootstrap pnpm (12.x matching pnpm-workspace.yaml)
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
    if "%OPT_WITH_SAFETENSORS%"=="1" (
        echo [INFO] Installing ycw-ai-runtime[dev,perf,ml,safetensors] + pyyaml...
        "%VENV_PY%" -m pip install -e ".\services\ai-runtime[dev,perf,ml,safetensors]" pyyaml
    ) else (
        echo [INFO] Installing ycw-ai-runtime[dev,perf,ml] + pyyaml...
        "%VENV_PY%" -m pip install -e ".\services\ai-runtime[dev,perf,ml]" pyyaml
    )
) else (
    if "%OPT_WITH_SAFETENSORS%"=="1" (
        echo [INFO] Installing ycw-ai-runtime[dev,perf,safetensors] + pyyaml...
        "%VENV_PY%" -m pip install -e ".\services\ai-runtime[dev,perf,safetensors]" pyyaml
    ) else (
        echo [INFO] Installing ycw-ai-runtime[dev,perf] + pyyaml...
        "%VENV_PY%" -m pip install -e ".\services\ai-runtime[dev,perf]" pyyaml
    )
)
if errorlevel 1 (
    echo [ERROR] Failed to install Python AI Sidecar dependencies.
    set "EXIT_CODE=1"
    goto :cleanup
)

echo [INFO] Installing prebuilt local GGUF inference engine (llama-cpp-python==0.3.36 CPU wheel)...
"%VENV_PY%" -m pip install --only-binary=:all: "llama-cpp-python==0.3.36" --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu >nul 2>&1
if errorlevel 1 (
    echo [WARN] Could not install prebuilt llama-cpp-python wheel ^(offline or unsupported platform^).
    echo        Local Qwen3 GGUF models can still use YCW_LOCAL_LLM_URL if configured.
) else (
    "%VENV_PY%" -c "import llama_cpp; llama_cpp.llama_backend_init()" >nul 2>&1
    if errorlevel 1 (
        echo [WARN] Installed llama-cpp-python wheel is incompatible with this CPU ^(e.g. missing AVX2^).
        echo        Local Qwen3 GGUF models can still use YCW_LOCAL_LLM_URL if configured.
    ) else (
        echo [OK] Local GGUF inference engine ^(llama-cpp-python==0.3.36^) installed and verified.
    )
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

echo [VERIFY 3/5] TypeScript ^& Sidecar Vitest suite ^(vitest run --maxWorkers=2^)...
call pnpm exec vitest run --maxWorkers=2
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
    echo [ERROR] Governance check reported issues ^(see output above^).
    set "EXIT_CODE=1"
    goto :cleanup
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
if not errorlevel 1 (
    call :check_pnpm_major && exit /b 0
)

for %%d in (
    "%LOCALAPPDATA%\pnpm"
    "%APPDATA%\npm"
    "%USERPROFILE%\.local\share\pnpm"
) do (
    if exist "%%~d\pnpm.cmd" (
        set "PATH=%%~d;%PATH%"
        echo [INFO] Added "%%~d" to session PATH.
        call :check_pnpm_major && exit /b 0
    )
    if exist "%%~d\pnpm.exe" (
        set "PATH=%%~d;%PATH%"
        echo [INFO] Added "%%~d" to session PATH.
        call :check_pnpm_major && exit /b 0
    )
)

where corepack >nul 2>&1
if not errorlevel 1 (
    echo [INFO] Enabling pnpm@12 via Corepack...
    call corepack enable >nul 2>&1
    call corepack prepare pnpm@12 --activate
    where pnpm >nul 2>&1
    if not errorlevel 1 exit /b 0
)

echo [INFO] Installing pnpm@12 globally via npm...
call npm install -g pnpm@12
if errorlevel 1 (
    echo [ERROR] Failed to install pnpm@12 via npm.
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

:check_pnpm_major
for /f "tokens=1 delims=." %%p in ('call pnpm --version 2^>nul') do set "_PNPM_MAJOR=%%p"
if not defined _PNPM_MAJOR exit /b 1
if %_PNPM_MAJOR% GEQ 12 exit /b 0
echo [WARN] Found pnpm v%_PNPM_MAJOR%.x; upgrading to pnpm 12.x to match pnpm-workspace.yaml...
exit /b 1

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
