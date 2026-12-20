#Requires -Version 7.0
<#
  Build the Windows NSIS installer for Moxie.

  Usage:
    pwsh scripts/build-windows.ps1
    pwsh scripts/build-windows.ps1 -CopyToDesktop
    pwsh scripts/build-windows.ps1 -KeepAll

  RUSTUP_TOOLCHAIN must point at the MSVC toolchain for this machine, for
  example `stable-x86_64-pc-windows-msvc`. The script never embeds a machine
  specific Rust path.
#>
[CmdletBinding()]
param(
  [switch]$CopyToDesktop,
  [switch]$KeepAll
)

$ErrorActionPreference = "Stop"
$root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
Set-Location -LiteralPath $root

if (-not $env:RUSTUP_TOOLCHAIN) {
  throw "RUSTUP_TOOLCHAIN is not set. Set it to the installed MSVC toolchain, e.g. `$env:RUSTUP_TOOLCHAIN='stable-x86_64-pc-windows-msvc'."
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw "npm was not found on PATH."
}

$env:CARGO_BUILD_JOBS = if ($env:MOXIE_CARGO_JOBS) { $env:MOXIE_CARGO_JOBS } else { "4" }

function Assert-InWorkspace([string]$Path) {
  $full = [IO.Path]::GetFullPath($Path)
  $prefix = $root.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  if (-not $full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to modify a path outside the repository: $full"
  }
  return $full
}

# vite.config keeps emptyOutDir=false for the browser build. Remove the old
# output explicitly so orphaned chunks cannot be bundled into the installer.
$dist = Assert-InWorkspace (Join-Path $root "dist")
if (Test-Path -LiteralPath $dist) {
  Remove-Item -LiteralPath $dist -Recurse -Force
  Write-Host "[clean] dist/" -ForegroundColor Yellow
}

Write-Host "[build] npm run tauri build (CARGO_BUILD_JOBS=$env:CARGO_BUILD_JOBS)..." -ForegroundColor Cyan
npm run tauri build
if ($LASTEXITCODE -ne 0) {
  throw "npm run tauri build failed (exit $LASTEXITCODE)"
}

$bundleDir = Join-Path $root "src-tauri\target\release\bundle\nsis"
$version = (Get-Content -LiteralPath (Join-Path $root "package.json") -Raw | ConvertFrom-Json).version
$expectedName = "Moxie_${version}_x64-setup.exe"
$setup = Get-ChildItem -LiteralPath $bundleDir -Filter $expectedName -File |
  Select-Object -First 1
if (-not $setup) {
  throw "Expected $expectedName in $bundleDir"
}
if ($setup.Length -le 0) {
  throw "Installer is empty: $($setup.FullName)"
}

$stream = [IO.File]::OpenRead($setup.FullName)
try {
  $header = New-Object byte[] 2
  [void]$stream.Read($header, 0, 2)
} finally {
  $stream.Dispose()
}
if ($header.Length -lt 2 -or [Text.Encoding]::ASCII.GetString($header) -ne "MZ") {
  throw "Invalid PE installer header: $($setup.Name)"
}

$sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $setup.FullName).Hash.ToLowerInvariant()
$sidecar = "$($setup.FullName).sha256"
[IO.File]::WriteAllText($sidecar, "$sha  $($setup.Name)", [Text.Encoding]::ASCII)

Write-Host "[ok] $($setup.Name)  $([math]::Round($setup.Length / 1MB, 2)) MiB" -ForegroundColor Green
Write-Host "[ok] SHA256: $sha" -ForegroundColor Green
Write-Host "[ok] sidecar: $sidecar" -ForegroundColor Green

if (-not $KeepAll) {
  $current = @($setup.Name, "$($setup.Name).sha256")
  Get-ChildItem -LiteralPath $bundleDir -File |
    Where-Object {
      ($_.Name -like "*_x64-setup.exe" -or $_.Name -like "*_x64-setup.exe.sha256") -and
      $_.Name -notin $current
    } |
    ForEach-Object {
      $safe = Assert-InWorkspace $_.FullName
      Remove-Item -LiteralPath $safe -Force
      Write-Host "[del] old installer: $($_.Name)" -ForegroundColor Yellow
    }
}

if ($CopyToDesktop) {
  $desktop = [Environment]::GetFolderPath("Desktop")
  if (-not $desktop) {
    throw "Could not resolve the Desktop folder."
  }
  Copy-Item -LiteralPath $setup.FullName -Destination (Join-Path $desktop $setup.Name) -Force
  Copy-Item -LiteralPath $sidecar -Destination (Join-Path $desktop "$($setup.Name).sha256") -Force
  Write-Host "[ok] copied installer and .sha256 to $desktop" -ForegroundColor Green
}

Write-Host "[done] $($setup.FullName)" -ForegroundColor Green
