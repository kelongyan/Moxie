#Requires -Version 7.0
<#
  Sync Moxie's main branch, tags, and Release assets to Gitee.

  Gitee is the default update source; GitHub remains the fallback and source
  repository. The script reads the local `.gitee-token` file and never prints
  or writes the token into a URL or command-line argument.

  Examples:
    pwsh scripts/sync-to-gitee.ps1 -CodeOnly
    pwsh scripts/sync-to-gitee.ps1 -Tag v1.4.0 `
      -Assets "src-tauri\target\release\bundle\nsis\Moxie_1.4.0_x64-setup.exe" `
      -NotesFile ".tmp\release-notes-v1.4.0.md"
#>
[CmdletBinding()]
param(
  [string]$Tag,
  [string[]]$Assets = @(),
  [string]$NotesFile,
  [switch]$CodeOnly
)

$ErrorActionPreference = "Stop"
$root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
Set-Location -LiteralPath $root

$tokenPath = Join-Path $root ".gitee-token"
if (-not (Test-Path -LiteralPath $tokenPath)) {
  throw "Missing $tokenPath (local Gitee personal access token)."
}
$token = (Get-Content -LiteralPath $tokenPath -Raw).Trim()
if (-not $token) {
  throw "The Gitee token file is empty."
}

$api = "https://gitee.com/api/v5/repos/yankelong/Moxie"
$pushUrl = "https://oauth2@gitee.com/yankelong/Moxie.git"
$headers = @{ Authorization = "token $token" }

# PowerShell binds `-Assets "a","b"` through -File as one comma-separated
# string, so split that form before resolving files.
if ($Assets.Count -eq 1 -and $Assets[0] -match ",") {
  $Assets = $Assets[0] -split "," | ForEach-Object { $_.Trim().Trim('"') }
}

function Invoke-Gitee {
  param(
    [Parameter(Mandatory = $true)][string]$Method,
    [Parameter(Mandatory = $true)][string]$Uri,
    [hashtable]$Form
  )
  try {
    if ($null -ne $Form) {
      return Invoke-RestMethod -Method $Method -Uri $Uri -Headers $headers -Form $Form -TimeoutSec 900
    }
    return Invoke-RestMethod -Method $Method -Uri $Uri -Headers $headers -TimeoutSec 60
  } catch {
    $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { "network" }
    $detail = $_.ErrorDetails.Message
    if (-not $detail) { $detail = $_.Exception.Message }
    throw "Gitee API $Method $Uri failed ($status): $detail"
  }
}

$previousEnv = @{}
$askpass = Join-Path ([IO.Path]::GetTempPath()) ("moxie-gitee-askpass-{0}.cmd" -f [guid]::NewGuid().ToString("N"))
try {
  # Git asks GIT_ASKPASS for the password only; the URL carries `oauth2` as
  # the username, so the token never appears in git's command line.
  [IO.File]::WriteAllText(
    $askpass,
    "@echo off`r`necho %GITEE_TOKEN%`r`n",
    [Text.Encoding]::ASCII
  )
  foreach ($name in @("GITEE_TOKEN", "GIT_ASKPASS", "GIT_TERMINAL_PROMPT")) {
    $previousEnv[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
  }
  $env:GITEE_TOKEN = $token
  $env:GIT_ASKPASS = $askpass
  $env:GIT_TERMINAL_PROMPT = "0"

  Write-Host "[sync] pushing main and tags to Gitee ..." -ForegroundColor Cyan
  git push $pushUrl refs/heads/main:refs/heads/main --tags
  if ($LASTEXITCODE -ne 0) {
    throw "git push to Gitee failed (exit $LASTEXITCODE)"
  }
  Write-Host "[ok] code and tags synced" -ForegroundColor Green
  if ($CodeOnly) {
    return
  }

  if (-not $Tag) {
    throw "-Tag is required unless -CodeOnly is used."
  }
  if ($Assets.Count -eq 0) {
    throw "-Assets requires at least one installer file."
  }

  $releases = @(Invoke-Gitee -Method Get -Uri "$api/releases?per_page=100")
  $release = $releases | Where-Object { $_.tag_name -eq $Tag } | Select-Object -First 1
  if ($release) {
    Write-Host "[sync] Release $Tag already exists (id $($release.id)); reusing it" -ForegroundColor Cyan
  } else {
    $tags = @(Invoke-Gitee -Method Get -Uri "$api/tags")
    $tagInfo = $tags | Where-Object { $_.name -eq $Tag } | Select-Object -First 1
    $tagSha = $tagInfo.commit.sha
    if (-not $tagSha) {
      throw "Gitee does not have tag $Tag after git push."
    }
    $notes = "Moxie $Tag"
    if ($NotesFile) {
      if (-not (Test-Path -LiteralPath $NotesFile)) {
        throw "Notes file not found: $NotesFile"
      }
      $notes = Get-Content -LiteralPath $NotesFile -Raw
    }
    $prerelease = if ($Tag -match "-") { "true" } else { "false" }
    $release = Invoke-Gitee -Method Post -Uri "$api/releases" -Form @{
      tag_name         = $Tag
      target_commitish = $tagSha
      name             = "Moxie $Tag"
      body             = $notes
      prerelease       = $prerelease
    }
    if (-not $release.id) {
      throw "Gitee did not return a release id for $Tag."
    }
    Write-Host "[ok] created Release $Tag (id $($release.id))" -ForegroundColor Green
  }

  foreach ($asset in $Assets) {
    if (-not (Test-Path -LiteralPath $asset)) {
      throw "Asset not found: $asset"
    }
    $resolved = (Resolve-Path -LiteralPath $asset).Path
    $file = Get-Item -LiteralPath $resolved
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $resolved).Hash.ToLowerInvariant()
    $sidecar = Join-Path ([IO.Path]::GetTempPath()) ("{0}.{1}.sha256" -f $file.Name, [guid]::NewGuid().ToString("N"))
    try {
      [IO.File]::WriteAllText($sidecar, "$hash  $($file.Name)", [Text.Encoding]::ASCII)

      Write-Host "[upload] $($file.Name) ($([math]::Round($file.Length / 1MB, 2)) MiB) ..." -ForegroundColor Cyan
      $uploaded = Invoke-Gitee -Method Post -Uri "$api/releases/$($release.id)/attach_files" -Form @{
        file = $file
      }
      if (-not $uploaded.id) {
        throw "Uploading $($file.Name) did not return an asset id."
      }

      Write-Host "[upload] $($file.Name).sha256 ..." -ForegroundColor Cyan
      $uploadedHash = Invoke-Gitee -Method Post -Uri "$api/releases/$($release.id)/attach_files" -Form @{
        file = Get-Item -LiteralPath $sidecar
      }
      if (-not $uploadedHash.id) {
        throw "Uploading $($file.Name).sha256 did not return an asset id."
      }
      Write-Host "[ok] uploaded $($file.Name) + .sha256" -ForegroundColor Green
    } finally {
      Remove-Item -LiteralPath $sidecar -Force -ErrorAction SilentlyContinue
    }
  }

  $final = Invoke-Gitee -Method Get -Uri "$api/releases/$($release.id)"
  Write-Host "[done] $Tag assets:" -ForegroundColor Green
  foreach ($asset in @($final.assets)) {
    Write-Host "  $($asset.browser_download_url)"
  }
} finally {
  foreach ($name in $previousEnv.Keys) {
    if ($null -eq $previousEnv[$name]) {
      Remove-Item "Env:$name" -ErrorAction SilentlyContinue
    } else {
      Set-Item "Env:$name" $previousEnv[$name]
    }
  }
  Remove-Item -LiteralPath $askpass -Force -ErrorAction SilentlyContinue
}
