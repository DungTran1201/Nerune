<#
.SYNOPSIS
  YourCustomWaifu DevOps Docker Build, Deploy, and Verification Workflow.
.EXAMPLE
  .\scripts\docker\ycw-docker.ps1 -Action build
  .\scripts\docker\ycw-docker.ps1 -Action up
  .\scripts\docker\ycw-docker.ps1 -Action test
  .\scripts\docker\ycw-docker.ps1 -Action smoke
  .\scripts\docker\ycw-docker.ps1 -Action down
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $false)]
  [ValidateSet("build", "up", "down", "restart", "status", "logs", "test", "smoke", "sidecar-health", "clean")]
  [string]$Action = "status",
  [string]$Tag = $(if ($env:YCW_IMAGE_TAG) { $env:YCW_IMAGE_TAG } else { "dev" }),
  [string]$Service = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $RepoRoot

$env:YCW_IMAGE_TAG = $Tag
if (-not $env:KMS_MASTER_KEY) {
  $env:KMS_MASTER_KEY = "ycw-local-docker-dev-kms-key-change-in-prod"
}

switch ($Action) {
  "build" {
    Write-Host "[DevOps] Building Docker images (tag=$Tag)..." -ForegroundColor Cyan
    docker compose build control-plane workspace-preview
    docker compose --profile sidecar build ai-runtime
    docker compose --profile ci build ci-gate
  }
  "up" {
    Write-Host "[DevOps] Starting Control Plane + Workspace Preview containers..." -ForegroundColor Cyan
    docker compose up -d --build --wait
    docker compose ps
  }
  "down" {
    Write-Host "[DevOps] Stopping containers (preserving ycw_sqlite_data volume)..." -ForegroundColor Yellow
    docker compose --profile sidecar --profile ci down
  }
  "restart" {
    Write-Host "[DevOps] Restarting runtime containers..." -ForegroundColor Cyan
    docker compose restart
    docker compose ps
  }
  "status" {
    Write-Host "[DevOps] Docker Images (yourcustomwaifu/*):" -ForegroundColor Cyan
    docker images "yourcustomwaifu/*"
    Write-Host "`n[DevOps] Compose Containers:" -ForegroundColor Cyan
    docker compose ps -a
    Write-Host "`n[DevOps] Persistent Volumes:" -ForegroundColor Cyan
    docker volume ls --filter "name=ycw_sqlite_data"
  }
  "logs" {
    if ($Service) {
      docker compose logs -f --tail=100 $Service
    } else {
      docker compose logs --tail=100
    }
  }
  "test" {
    Write-Host "[DevOps] Running full CI quality & test gate inside Docker (ci-gate)..." -ForegroundColor Cyan
    docker compose --profile ci run --rm ci-gate
  }
  "sidecar-health" {
    Write-Host "[DevOps] Running standalone Python AI sidecar --health-check..." -ForegroundColor Cyan
    docker compose --profile sidecar run --rm ai-runtime python -m ycw_runtime.main --health-check
  }
  "smoke" {
    $Port = if ($env:PORT) { $env:PORT } else { "3000" }
    $WorkspacePort = if ($env:WORKSPACE_PORT) { $env:WORKSPACE_PORT } else { "4173" }
    Write-Host "[DevOps] Running live container acceptance smoke test against :$Port and :$WorkspacePort..." -ForegroundColor Cyan

    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/v1/health" -Method Get
    if ($health.status -ne "healthy") { throw "Control plane unhealthy: $($health | ConvertTo-Json -Compress)" }
    Write-Host "  [OK] /api/v1/health -> $($health.status) v$($health.version)" -ForegroundColor Green

    $email = "devops-smoke-$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())@example.com"
    $regBody = @{ email = $email; password = "SmokeTestPassword123!"; displayName = "DevOps Smoke"; deviceName = "docker-smoke" } | ConvertTo-Json
    $reg = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/v1/auth/desktop-register" -Method Post -ContentType "application/json" -Body $regBody
    $token = $reg.accessToken
    if (-not $token) { throw "Failed to acquire desktop accessToken" }
    Write-Host "  [OK] /api/v1/auth/desktop-register -> userId=$($reg.user.id)" -ForegroundColor Green

    $headers = @{ Authorization = "Bearer $token" }
    $rtHealth = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/v1/runtime/health" -Method Get -Headers $headers
    Write-Host "  [OK] /api/v1/runtime/health -> gateway=$($rtHealth.gateway) status=$($rtHealth.status) python=$($rtHealth.pythonVersion)" -ForegroundColor Green

    $uiRes = Invoke-WebRequest -Uri "http://127.0.0.1:$WorkspacePort/" -UseBasicParsing
    $stageRes = Invoke-WebRequest -Uri "http://127.0.0.1:$WorkspacePort/stage.html" -UseBasicParsing
    if ($uiRes.StatusCode -ne 200 -or $stageRes.StatusCode -ne 200) { throw "Workspace preview returned unexpected status" }
    Write-Host "  [OK] Workspace Preview (index.html=$($uiRes.StatusCode), stage.html=$($stageRes.StatusCode))" -ForegroundColor Green
  }
  "clean" {
    Write-Host "[DevOps] Removing containers, networks, and ycw_sqlite_data volume..." -ForegroundColor Red
    docker compose --profile sidecar --profile ci down -v --remove-orphans
  }
}
