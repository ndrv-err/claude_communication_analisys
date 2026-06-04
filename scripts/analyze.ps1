<#
.SYNOPSIS
  Build the image, sync logs, and run the extractor to produce the digest.
.DESCRIPTION
  One-button pipeline: docker compose build -> npm run sync -> npm run extract.
  Outputs .e404/review/digest.json (+ .md). To turn the digest into a graded
  review.md, invoke the `cc-comm-eval` skill from Claude Code afterwards.
.EXAMPLE
  ./scripts/analyze.ps1
  ./scripts/analyze.ps1 -Subset 10    # quick smoke test over 10 files
#>
[CmdletBinding()]
param(
  [int]$Subset = 0,
  [switch]$NoSync
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Push-Location $repo
try {
  if (-not (Test-Path (Join-Path $repo '.env'))) {
    Copy-Item (Join-Path $repo '.env.example') (Join-Path $repo '.env')
    Write-Host '[analyze] created .env from .env.example — verify CLAUDE_LOGS_DIR'
  }
  docker compose build analyzer
  if (-not $NoSync) { docker compose run --rm analyzer npm run sync }

  $fwd = @()
  if ($Subset -gt 0) { $fwd += @('--subset', "$Subset") }
  docker compose run --rm analyzer npm run extract -- @fwd
}
finally {
  Pop-Location
}
