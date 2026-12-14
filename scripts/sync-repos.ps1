<#
.SYNOPSIS
    Synchronizes changes between the full Private repository (remote: private)
    and the filtered Public repository (remote: origin, excluding docs/, diagrams/, graphify-out/).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts/sync-repos.ps1 -Action status
    powershell -ExecutionPolicy Bypass -File scripts/sync-repos.ps1 -Action push
    powershell -ExecutionPolicy Bypass -File scripts/sync-repos.ps1 -Action pull
    powershell -ExecutionPolicy Bypass -File scripts/sync-repos.ps1 -Action sync-public
    powershell -ExecutionPolicy Bypass -File scripts/sync-repos.ps1 -Action sync-private
#>
[CmdletBinding()]
param(
    [ValidateSet("status", "push", "pull", "sync-public", "sync-private")]
    [string]$Action = "status",
    [string]$Branch = "main",
    [string]$PrivateRemote = "private",
    [string]$PublicRemote = "origin"
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $RepoRoot

$ExcludedPaths = @(
    "docs",
    "diagrams",
    "graphify-out",
    ".github/workflows/sync-to-public.yml"
)

function Invoke-Git {
    param([string[]]$ArgsList)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & git @ArgsList
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
    if ($code -ne 0) {
        throw "git $($ArgsList -join ' ') failed with exit code $code"
    }
}

function Invoke-GitSilent {
    param([string[]]$ArgsList)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = & git @ArgsList 2>&1
        return @{ Output = $out; ExitCode = $LASTEXITCODE }
    } finally {
        $ErrorActionPreference = $prev
    }
}

function Ensure-RemoteExists {
    param([string]$Name)
    $remotes = & git remote
    if ($remotes -notcontains $Name) {
        throw "Git remote '$Name' is not configured. Run 'git remote -v' to inspect remotes."
    }
}

function Sync-PublicFromLocal {
    Ensure-RemoteExists $PublicRemote
    Write-Host "[sync] Fetching $PublicRemote/$Branch..."
    $null = Invoke-GitSilent @("fetch", $PublicRemote, $Branch)

    $wtDir = Join-Path $RepoRoot ".git\sync-public-worktree"
    if (Test-Path $wtDir) {
        $null = Invoke-GitSilent @("worktree", "remove", "--force", $wtDir)
        if (Test-Path $wtDir) { Remove-Item -Recurse -Force $wtDir }
    }

    $syncBranch = "sync/public-$Branch"
    $lsRes = Invoke-GitSilent @("ls-remote", "--heads", $PublicRemote, $Branch)
    $hasRemotePublic = (($lsRes.Output | Out-String).Trim().Length -gt 0)

    try {
        if ($hasRemotePublic) {
            Invoke-Git @("worktree", "add", "-B", $syncBranch, $wtDir, "$PublicRemote/$Branch")
        } else {
            Invoke-Git @("worktree", "add", "--orphan", "-B", $syncBranch, $wtDir)
        }

        # Clear existing tracked files in the public worktree (except .git)
        Get-ChildItem -Path $wtDir -Force | Where-Object { $_.Name -ne ".git" } | ForEach-Object {
            Remove-Item -Recurse -Force $_.FullName
        }

        # Export clean snapshot of local HEAD into public worktree, excluding internal docs/diagrams
        $tarPath = Join-Path $RepoRoot ".git\sync-export.tar"
        if (Test-Path $tarPath) { Remove-Item -Force $tarPath }

        $archiveArgs = @("archive", "--format=tar", "-o", $tarPath, "HEAD")
        Invoke-Git $archiveArgs

        & tar -xf $tarPath -C $wtDir
        if ($LASTEXITCODE -ne 0) { throw "tar extract failed" }
        Remove-Item -Force $tarPath

        foreach ($rel in $ExcludedPaths) {
            $target = Join-Path $wtDir $rel
            if (Test-Path $target) {
                Remove-Item -Recurse -Force $target
            }
        }

        # Mark public distribution so governance validator skips docs/diagrams requirement
        Set-Content -Path (Join-Path $wtDir ".public-repo") -Value "public-mirror-managed-by-sync-repos" -Encoding UTF8

        Push-Location $wtDir
        try {
            Invoke-Git @("add", "-A")
            $status = (& git status --porcelain | Out-String).Trim()
            if ($status.Length -eq 0) {
                Write-Host "[sync] Public repository ($PublicRemote/$Branch) is already up to date."
            } else {
                $headShort = (& git -C $RepoRoot rev-parse --short HEAD).Trim()
                Invoke-Git @("commit", "-m", "chore(sync): sync public release tree from $headShort (excluding docs/diagrams)")
                Invoke-Git @("push", $PublicRemote, "HEAD:$Branch")
                Write-Host "[sync] Successfully pushed filtered changes to $PublicRemote/$Branch."
            }
        } finally {
            Pop-Location
        }
    } finally {
        $null = Invoke-GitSilent @("worktree", "remove", "--force", $wtDir)
        if (Test-Path $wtDir) { Remove-Item -Recurse -Force $wtDir -ErrorAction SilentlyContinue }
        $null = Invoke-GitSilent @("branch", "-D", $syncBranch)
    }
}

function Sync-PrivateFromPublic {
    Ensure-RemoteExists $PrivateRemote
    Ensure-RemoteExists $PublicRemote

    Write-Host "[sync] Fetching $PublicRemote/$Branch and $PrivateRemote/$Branch..."
    Invoke-Git @("fetch", $PublicRemote, $Branch)
    Invoke-Git @("fetch", $PrivateRemote, $Branch)

    $wtDir = Join-Path $RepoRoot ".git\sync-private-worktree"
    if (Test-Path $wtDir) {
        $null = Invoke-GitSilent @("worktree", "remove", "--force", $wtDir)
        if (Test-Path $wtDir) { Remove-Item -Recurse -Force $wtDir }
    }

    $syncBranch = "sync/private-pull-$Branch"
    try {
        Invoke-Git @("worktree", "add", "-B", $syncBranch, $wtDir, "$PrivateRemote/$Branch")
        Push-Location $wtDir
        try {
            # Overlay non-excluded public files from PublicRemote/Branch onto Private without touching docs/diagrams
            $publicFiles = & git ls-tree -r --name-only "$PublicRemote/$Branch"
            foreach ($file in $publicFiles) {
                if ($file -eq ".public-repo") { continue }
                $skip = $false
                foreach ($ex in $ExcludedPaths) {
                    if ($file -eq $ex -or $file.StartsWith("$ex/")) { $skip = $true; break }
                }
                if ($skip) { continue }
                $null = Invoke-GitSilent @("checkout", "$PublicRemote/$Branch", "--", $file)
            }

            $status = (& git status --porcelain | Out-String).Trim()
            if ($status.Length -eq 0) {
                Write-Host "[sync] No new public changes to pull into $PrivateRemote/$Branch."
            } else {
                Invoke-Git @("commit", "-m", "chore(sync): pull public changes from $PublicRemote/$Branch")
                Invoke-Git @("push", $PrivateRemote, "HEAD:$Branch")
                Write-Host "[sync] Successfully pulled public changes into $PrivateRemote/$Branch."
            }
        } finally {
            Pop-Location
        }
    } finally {
        $null = Invoke-GitSilent @("worktree", "remove", "--force", $wtDir)
        if (Test-Path $wtDir) { Remove-Item -Recurse -Force $wtDir -ErrorAction SilentlyContinue }
        $null = Invoke-GitSilent @("branch", "-D", $syncBranch)
    }
}

try {
    switch ($Action) {
        "status" {
            Ensure-RemoteExists $PrivateRemote
            Ensure-RemoteExists $PublicRemote
            $null = Invoke-GitSilent @("fetch", $PrivateRemote, "--prune")
            $null = Invoke-GitSilent @("fetch", $PublicRemote, "--prune")
            Write-Host "=== Dual Repository Sync Status ($Branch) ==="
            Write-Host ("Local HEAD   : " + (& git rev-parse --short HEAD))
            Write-Host ("Private HEAD : " + ((Invoke-GitSilent @("rev-parse", "--short", "$PrivateRemote/$Branch")).Output | Out-String).Trim())
            Write-Host ("Public HEAD  : " + ((Invoke-GitSilent @("rev-parse", "--short", "$PublicRemote/$Branch")).Output | Out-String).Trim())
            & git remote -v
        }
        "pull" {
            Ensure-RemoteExists $PrivateRemote
            Write-Host "[sync] Pulling latest full repository from $PrivateRemote/$Branch..."
            Invoke-Git @("pull", "--ff-only", $PrivateRemote, $Branch)
        }
        "push" {
            Ensure-RemoteExists $PrivateRemote
            Ensure-RemoteExists $PublicRemote
            Write-Host "[sync] Pushing full repository to $PrivateRemote/$Branch..."
            Invoke-Git @("push", $PrivateRemote, $Branch)
            Write-Host "[sync] Mirroring filtered codebase (without docs/diagrams) to $PublicRemote/$Branch..."
            Sync-PublicFromLocal
        }
        "sync-public" {
            Sync-PublicFromLocal
        }
        "sync-private" {
            Sync-PrivateFromPublic
        }
    }
} finally {
    Pop-Location
}
