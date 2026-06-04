<#
.SYNOPSIS
  Sync (mirror) your Claude Code conversation logs into this project's data/ folder.
.DESCRIPTION
  Thin wrapper around the containerized TypeScript sync (src/sync.ts). The host
  needs only Docker. First run builds the image and copies ~264 MB; later runs are
  incremental (only new/changed .jsonl files).
.EXAMPLE
  ./scripts/sync.ps1 -DryRun     # show what would copy, copy nothing
  ./scripts/sync.ps1             # incremental sync
  ./scripts/sync.ps1 -Purge      # also delete dest files no longer in source
#>
[CmdletBinding()]
param(
  [switch]$DryRun,
  [switch]$Purge,
  [switch]$Build
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $repo
try {
  if (-not (Test-Path (Join-Path $repo '.env'))) {
    Copy-Item (Join-Path $repo '.env.example') (Join-Path $repo '.env')
    Write-Host '[sync] created .env from .env.example — verify CLAUDE_LOGS_DIR points at your ~/.claude/projects'
  }
  if ($Build) { docker compose build analyzer }

  $fwd = @()
  if ($DryRun) { $fwd += '--dry-run' }
  if ($Purge)  { $fwd += '--purge' }

  docker compose run --rm analyzer npm run sync -- @fwd
}
finally {
  Pop-Location
}
