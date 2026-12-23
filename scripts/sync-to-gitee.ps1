#Requires -Version 7.0
<#
  Sync Moxie's main branch, tags, and Release assets to Gitee.

  Gitee is the default update source; GitHub remains the fallback and source
  repository. The script reads the local `.gitee-token` file and never prints
  or writes the token into a URL or command-line argument. Git pushes use the
  configured Gitee SSH key; the token is only for the Gitee API.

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
$pushUrl = "git@gitee.com:yankelong/Moxie.git"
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

function Invoke-GiteeJson {
  param(
    [Parameter(Mandatory = $true)][string]$Method,
    [Parameter(Mandatory = $true)][string]$Uri,
    [Parameter(Mandatory = $true)][string]$Body
  )
  try {
    return Invoke-RestMethod -Method $Method -Uri $Uri -Headers $headers -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($Body)) -TimeoutSec 60
  } catch {
    $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { "network" }
    $detail = $_.ErrorDetails.Message
    if (-not $detail) { $detail = $_.Exception.Message }
    throw "Gitee API $Method $Uri failed ($status): $detail"
  }
}

function Get-GiteeList {
  param([Parameter(Mandatory = $true)][string]$Uri)
  return @(Invoke-Gitee -Method Get -Uri $Uri)
}

$preparedAssets = @()
$notes = $null
if (-not $CodeOnly) {
  if (-not $Tag) {
    throw "-Tag is required unless -CodeOnly is used."
  }
  if ($Tag -notmatch '^[A-Za-z0-9][A-Za-z0-9._+-]*$') {
    throw "Invalid release tag: $Tag"
  }
  if ($Assets.Count -eq 0) {
    throw "-Assets requires at least one installer file."
  }
  $seenAssetNames = @{}
  foreach ($asset in $Assets) {
    if ([string]::IsNullOrWhiteSpace($asset)) {
      throw "An asset path is empty."
    }
    if (-not (Test-Path -LiteralPath $asset -PathType Leaf)) {
      throw "Asset not found: $asset"
    }
    $resolved = (Resolve-Path -LiteralPath $asset).Path
    $file = Get-Item -LiteralPath $resolved
    if ($seenAssetNames.ContainsKey($file.Name)) {
      throw "The same asset name was given twice: $($file.Name)"
    }
    $seenAssetNames[$file.Name] = $true
    $preparedAssets += [pscustomobject]@{
      File = $file
      Hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $resolved).Hash.ToLowerInvariant()
    }
  }
  $notes = "Moxie $Tag"
  if ($NotesFile) {
    if (-not (Test-Path -LiteralPath $NotesFile -PathType Leaf)) {
      throw "Notes file not found: $NotesFile"
    }
    $notes = Get-Content -LiteralPath $NotesFile -Raw
  }
}

Write-Host "[sync] pushing main and tags to Gitee ..." -ForegroundColor Cyan
git push $pushUrl refs/heads/main:refs/heads/main --tags
if ($LASTEXITCODE -ne 0) {
  throw "git push to Gitee failed (exit $LASTEXITCODE)"
}
Write-Host "[ok] code and tags synced" -ForegroundColor Green
if ($CodeOnly) {
  return
}

$releases = Get-GiteeList -Uri "$api/releases?per_page=100"
$release = $releases | Where-Object { $_.tag_name -eq $Tag } | Select-Object -First 1
if ($release) {
  Write-Host "[sync] Release $Tag already exists (id $($release.id)); reusing it" -ForegroundColor Cyan
} else {
  $tags = Get-GiteeList -Uri "$api/tags"
  $tagInfo = $tags | Where-Object { $_.name -eq $Tag } | Select-Object -First 1
  $tagSha = $tagInfo.commit.sha
  if (-not $tagSha) {
    throw "Gitee does not have tag $Tag after git push."
  }
  $prerelease = $Tag -match "-"
  $payload = @{
    tag_name         = $Tag
    target_commitish = $tagSha
    name             = "Moxie $Tag"
    body             = $notes
    prerelease       = $prerelease
  } | ConvertTo-Json -Depth 4
  $release = Invoke-GiteeJson -Method Post -Uri "$api/releases" -Body $payload
  if (-not $release.id) {
    throw "Gitee did not return a release id for $Tag."
  }
  Write-Host "[ok] created Release $Tag (id $($release.id))" -ForegroundColor Green
}

foreach ($prepared in $preparedAssets) {
  $file = $prepared.File
  $hash = $prepared.Hash
  $existing = Get-GiteeList -Uri "$api/releases/$($release.id)/attach_files"
  foreach ($old in $existing) {
    if (
      $old.name -eq $file.Name -or
      $old.name -eq "$($file.Name).sha256" -or
      $old.name -like "$($file.Name).*.sha256"
    ) {
      Invoke-Gitee -Method Delete -Uri "$api/releases/$($release.id)/attach_files/$($old.id)" | Out-Null
      Write-Host "[replace] removed old asset $($old.name)" -ForegroundColor Yellow
    }
  }
  $sidecarDir = Join-Path ([IO.Path]::GetTempPath()) ("moxie-gitee-{0}" -f [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Path $sidecarDir | Out-Null
  $sidecar = Join-Path $sidecarDir "$($file.Name).sha256"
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
    Remove-Item -LiteralPath $sidecarDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

$final = Invoke-Gitee -Method Get -Uri "$api/releases/$($release.id)"
Write-Host "[done] $Tag assets:" -ForegroundColor Green
foreach ($asset in @($final.assets)) {
  Write-Host "  $($asset.browser_download_url)"
}
