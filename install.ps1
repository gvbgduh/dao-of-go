[CmdletBinding()]
param(
  [switch]$WithKataGo,
  [switch]$SkipKataGo,
  [switch]$UpgradeGpu,
  [switch]$SkipGpu,
  [switch]$UpgradeNode,
  [switch]$Portable,
  [switch]$Force,
  [ValidateSet('auto', 'opencl', 'cuda', 'eigenavx2', 'eigen')]
  [string]$Backend = 'auto',
  [switch]$SkipInstall,
  [switch]$Yes,
  [switch]$Help
)

$ErrorActionPreference = 'Stop'

if ($Help) {
  Write-Host @"
Dao of Go - Windows Setup

Usage: .\install.ps1 [options]
  -WithKataGo       Download and verify local KataGo + Human-SL (OpenCL GPU default with CPU fallback)
  -SkipKataGo       Skip optional KataGo installation (Offline Demo works immediately)
  -UpgradeGpu       Upgrade an existing CPU KataGo install to OpenCL/CUDA GPU acceleration
  -SkipGpu          Do not auto-upgrade an existing CPU KataGo install
  -UpgradeNode      Check Node.js 26 freshness or upgrade portable data\node\ (with -Portable)
  -Portable         Target isolated portable Node.js 26 under data\node\
  -Force            Force reinstall when combined with -UpgradeNode
  -Backend <name>   KataGo backend: auto (default), opencl, cuda, eigenavx2, eigen
  -SkipInstall      Skip npm dependency installation
  -Yes              Non-interactive mode
  -Help             Show this help output
"@
  exit 0
}

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RepoRoot

function Test-NodeSupported([string]$NodeExe) {
  if (-not (Test-Path -LiteralPath $NodeExe)) { return $false }
  try {
    $ver = (& $NodeExe -p "process.versions.node" 2>$null).Trim()
    if (-not $ver -or $ver -notmatch '^(\d+)\.(\d+)\.(\d+)$') { return $false }
    $M = [int]$Matches[1]; $n = [int]$Matches[2]; $p = [int]$Matches[3]
    return ($M -gt 26) -or ($M -eq 26 -and ($n -gt 13 -or ($n -eq 13 -and $p -ge 1)))
  } catch {
    return $false
  }
}

function Bootstrap-PortableNode {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'win-arm64' } else { 'win-x64' }
  $portableDir = Join-Path $RepoRoot 'data\node'
  $stageDir = Join-Path $portableDir ".stage-$PID"
  New-Item -ItemType Directory -Force -Path $portableDir | Out-Null
  if (Test-Path -LiteralPath $stageDir) {
    Remove-Item -LiteralPath $stageDir -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

  try {
    Write-Host "System Node.js >= 26.13.1 not found; bootstrapping portable Node.js 26 into data\node\ (zero admin)..."
    $shasumsText = (Invoke-RestMethod -Uri 'https://nodejs.org/dist/latest-v26.x/SHASUMS256.txt')
    $pattern = "^([a-f0-9]{64})\s+(node-v26\.[0-9.]+-$arch\.zip)$"
    $matchLine = ($shasumsText -split "`r?`n") | Where-Object { $_ -match $pattern } | Select-Object -First 1
    if (-not $matchLine -or $matchLine -notmatch $pattern) {
      throw "Could not find a Node.js 26 archive for $arch in SHASUMS256.txt."
    }
    $expectedSha = $Matches[1].ToLowerInvariant()
    $archiveName = $Matches[2]
    $nodeVer = ($archiveName -replace '^node-(v[0-9.]+)-.*$', '$1')
    $archivePath = Join-Path $stageDir $archiveName
    $extractDir = Join-Path $stageDir 'unpacked'

    Write-Host "Downloading $archiveName..."
    Invoke-WebRequest -Uri "https://nodejs.org/dist/$nodeVer/$archiveName" -OutFile $archivePath -UseBasicParsing
    $actualSha = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualSha -ne $expectedSha) {
      throw "SHA256 mismatch for $archiveName (expected $expectedSha, got $actualSha)."
    }

    Expand-Archive -LiteralPath $archivePath -DestinationPath $extractDir -Force
    $innerDir = Join-Path $extractDir "node-$nodeVer-$arch"
    $stagedBin = Join-Path $innerDir 'node.exe'
    if (-not (Test-NodeSupported $stagedBin)) {
      throw 'Extracted portable Node.js binary failed version verification.'
    }

    $destDir = Join-Path $portableDir $nodeVer
    $currentDir = Join-Path $portableDir 'current'
    $backupVersionDir = Join-Path $stageDir 'prev-version'
    $backupCurrentDir = Join-Path $stageDir 'prev-current'
    $movedVersion = $false
    $movedCurrent = $false
    try {
      if (Test-Path -LiteralPath $destDir) {
        Move-Item -LiteralPath $destDir -Destination $backupVersionDir
        $movedVersion = $true
      }
      Move-Item -LiteralPath $innerDir -Destination $destDir

      if (Test-Path -LiteralPath $currentDir) {
        Move-Item -LiteralPath $currentDir -Destination $backupCurrentDir
        $movedCurrent = $true
      }
      New-Item -ItemType Junction -Path $currentDir -Target $destDir | Out-Null
      if (-not (Test-NodeSupported (Join-Path $currentDir 'node.exe'))) {
        throw 'Activated portable Node.js verification failed.'
      }
    } catch {
      if (Test-Path -LiteralPath $currentDir) {
        try {
          [System.IO.Directory]::Delete($currentDir, $false)
        } catch {
          Remove-Item -LiteralPath $currentDir -Recurse -Force -ErrorAction SilentlyContinue
        }
      }
      if ($movedCurrent -and (Test-Path -LiteralPath $backupCurrentDir)) {
        Move-Item -LiteralPath $backupCurrentDir -Destination $currentDir -Force -ErrorAction SilentlyContinue
      }
      if (Test-Path -LiteralPath $destDir) {
        Remove-Item -LiteralPath $destDir -Recurse -Force -ErrorAction SilentlyContinue
      }
      if ($movedVersion -and (Test-Path -LiteralPath $backupVersionDir)) {
        Move-Item -LiteralPath $backupVersionDir -Destination $destDir -Force -ErrorAction SilentlyContinue
      }
      throw
    }

    $manifest = [ordered]@{
      version     = $nodeVer
      source      = 'portable'
      platform    = 'win32'
      arch        = if ($arch -eq 'win-arm64') { 'arm64' } else { 'x64' }
      binaryPath  = (Join-Path $currentDir 'node.exe')
      versionDir  = $destDir
      sha256      = $expectedSha
      installedAt = (Get-Date).ToUniversalTime().ToString('o')
    } | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText((Join-Path $portableDir 'install.json'), $manifest + "`n", [System.Text.UTF8Encoding]::new($false))
    Write-Host "Portable Node.js $nodeVer verified and installed under data\node\current."
    return (Join-Path $currentDir 'node.exe')
  } finally {
    if (Test-Path -LiteralPath $stageDir) {
      Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

$useNode = $null
$sysNodeCmd = Get-Command node -ErrorAction SilentlyContinue
$sysNpmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if ($sysNodeCmd -and $sysNpmCmd -and (Test-NodeSupported $sysNodeCmd.Source)) {
  $useNode = $sysNodeCmd.Source
} else {
  $portableNode = Join-Path $RepoRoot 'data\node\current\node.exe'
  $portableNpm = Join-Path $RepoRoot 'data\node\current\npm.cmd'
  if ((Test-Path -LiteralPath $portableNpm) -and (Test-NodeSupported $portableNode)) {
    $env:PATH = "$(Join-Path $RepoRoot 'data\node\current');$env:PATH"
    $useNode = $portableNode
  } else {
    $useNode = Bootstrap-PortableNode
    $env:PATH = "$(Join-Path $RepoRoot 'data\node\current');$env:PATH"
  }
}

$setupArgs = @()
if ($WithKataGo) { $setupArgs += '--with-katago' }
if ($SkipKataGo) { $setupArgs += '--skip-katago' }
if ($UpgradeGpu) { $setupArgs += '--upgrade-gpu' }
if ($SkipGpu) { $setupArgs += '--skip-gpu' }
if ($UpgradeNode) { $setupArgs += '--upgrade-node' }
if ($Portable) { $setupArgs += '--portable' }
if ($Force) { $setupArgs += '--force' }
if ($Backend -ne 'auto') { $setupArgs += @('--backend', $Backend) }
if ($SkipInstall) { $setupArgs += '--skip-install' }
if ($Yes) { $setupArgs += '--yes' }

& $useNode (Join-Path $RepoRoot 'scripts\setup.mjs') @setupArgs
exit $LASTEXITCODE
