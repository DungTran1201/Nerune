<#
.SYNOPSIS
    Builds a self-contained, relocatable Python 3.12 AI Sidecar runtime bundle
    at apps/desktop/build-resources/ai-runtime so packaged Windows releases run
    with zero external Python installation or CLI commands.
#>
[CmdletBinding()]
param(
    [switch]$Clean
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$OutRoot = Join-Path $RepoRoot "apps\desktop\build-resources\ai-runtime"
$PythonOut = Join-Path $OutRoot "python"
$SrcOut = Join-Path $OutRoot "src"
$AiRuntimeRoot = Join-Path $RepoRoot "services\ai-runtime"

if ($Clean -and (Test-Path $OutRoot)) {
    Remove-Item -Recurse -Force $OutRoot
}

New-Item -ItemType Directory -Force -Path $OutRoot | Out-Null

# Locate Astral/uv standalone Python 3.12 (relocatable CPython build)
$UvCmd = Get-Command uv -ErrorAction SilentlyContinue
if (-not $UvCmd) {
    throw "uv is required to build the standalone Python runtime bundle. Install uv or ensure it is on PATH."
}

$UvPyExe = (& uv python find 3.12 --managed-python 2>$null)
if (-not $UvPyExe -or -not (Test-Path $UvPyExe)) {
    Write-Host "[ai-runtime] Installing managed standalone CPython 3.12 via uv..."
    & uv python install 3.12
    $UvPyExe = (& uv python find 3.12 --managed-python)
}

$UvPyRoot = Split-Path -Parent $UvPyExe
if (-not (Test-Path (Join-Path $UvPyRoot "python.exe"))) {
    throw "Could not locate standalone Python 3.12 directory at '$UvPyRoot'."
}

if (-not (Test-Path (Join-Path $PythonOut "python.exe"))) {
    Write-Host "[ai-runtime] Copying standalone CPython 3.12 from $UvPyRoot -> $PythonOut..."
    New-Item -ItemType Directory -Force -Path $PythonOut | Out-Null
    $ExcludeDirs = @("tcl", "tk", "tkinter", "idlelib", "test", "ensurepip", "Doc", "include", "libs", "__pycache__")
    $null = robocopy $UvPyRoot $PythonOut /E /NFL /NDL /NJH /NJS /NC /NS /XD $ExcludeDirs /XF "*.pdb"
    if ($LASTEXITCODE -ge 8) {
        throw "robocopy failed copying standalone Python (exit code $LASTEXITCODE)."
    }
}

$BundledPython = Join-Path $PythonOut "python.exe"
$SitePackages = Join-Path $PythonOut "Lib\site-packages"
New-Item -ItemType Directory -Force -Path $SitePackages | Out-Null

Write-Host "[ai-runtime] Installing Python AI sidecar runtime dependencies into $SitePackages..."
$CorePackages = @(
    "pydantic>=2.8.0,<3.0.0",
    "httpx>=0.27.0,<1.0.0",
    "langchain-core>=0.3.0,<2.0.0",
    "langchain>=0.3.0,<2.0.0",
    "langchain-google-genai>=2.1.0,<5.0.0",
    "langgraph>=0.3.0,<2.0.0",
    "tenacity>=8.2.0,<10.0.0",
    "orjson>=3.10.0,<4.0.0",
    "psutil>=6.0.0",
    "numpy>=1.26.0",
    "pillow>=10.0.0"
)

& uv pip install --python $BundledPython --target $SitePackages --upgrade @CorePackages
if ($LASTEXITCODE -ne 0) {
    throw "Failed to install core Python runtime dependencies."
}

$LlamaInstalled = $false
Write-Host "[ai-runtime] Installing optional prebuilt CPU wheel llama-cpp-python==0.3.36..."
& uv pip install --python $BundledPython --target $SitePackages --only-binary=:all: `
    --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu `
    "llama-cpp-python==0.3.36"
if ($LASTEXITCODE -eq 0) {
    $LlamaInstalled = $true
} else {
    Write-Warning "Optional llama-cpp-python==0.3.36 CPU wheel unavailable; offline GGUF inference will require YCW_LOCAL_LLM_URL while core runtime remains operational."
}

Write-Host "[ai-runtime] Copying ycw_runtime source into $SrcOut..."
if (Test-Path $SrcOut) {
    Remove-Item -Recurse -Force $SrcOut
}
New-Item -ItemType Directory -Force -Path $SrcOut | Out-Null
$null = robocopy (Join-Path $AiRuntimeRoot "src\ycw_runtime") (Join-Path $SrcOut "ycw_runtime") /E /NFL /NDL /NJH /NJS /NC /NS /XD "__pycache__"
if ($LASTEXITCODE -ge 8) {
    throw "robocopy failed copying ycw_runtime source (exit code $LASTEXITCODE)."
}

# Remove __pycache__ inside site-packages to keep installer lean
Get-ChildItem -Path $PythonOut -Recurse -Directory -Filter "__pycache__" -ErrorAction SilentlyContinue |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "[ai-runtime] Verifying bundled sidecar health check & core imports..."
$env:PYTHONPATH = $SrcOut
$env:PYTHONUTF8 = "1"
$env:PYTHONNOUSERSITE = "1"
$env:PYTHONDONTWRITEBYTECODE = "1"
$HealthJson = & $BundledPython -u -m ycw_runtime.main --health-check
if ($LASTEXITCODE -ne 0) {
    throw "Bundled Python AI sidecar health check failed."
}
Write-Host "[ai-runtime] Health check output: $HealthJson"
Set-Content -Path (Join-Path $OutRoot "runtime-capabilities.json") -Value $HealthJson -Encoding UTF8

& $BundledPython -c "import pydantic, httpx, langchain, langgraph, langchain_google_genai, orjson, psutil; print('CORE_RUNTIME_IMPORTS_OK')"
if ($LASTEXITCODE -ne 0) {
    throw "Bundled Python AI sidecar core import verification failed."
}

if ($LlamaInstalled) {
    & $BundledPython -c "import llama_cpp; llama_cpp.llama_backend_init(); print('OPTIONAL_LLAMA_CPP_OK')"
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "Optional llama_cpp backend probe failed on this CPU; core sidecar remains ready."
    }
}

Write-Host "[ai-runtime] Standalone Python AI sidecar bundle ready at: $OutRoot"
