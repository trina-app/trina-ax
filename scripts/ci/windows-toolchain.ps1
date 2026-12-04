# The C/C++ toolchain `dist:win` needs for voice input's worker (desktop/native/whisper/build.sh win;
# docs/decisions/20261203-on-device-dictation-windows.md): CMake and llvm-mingw (MinGW-w64 with clang, mingw32-make).
# Pinned here to exact versions and the sha256 of each zip (checked before anything is unpacked), never the runner
# image's own copies, so a release builds the same worker whatever the image has. Used by release.yml build-windows and
# desktop.yml windows-install; adds the bin folders to GITHUB_PATH (or prints them with -Print, for a run by hand).
#   ./scripts/ci/windows-toolchain.ps1 [-Dir <folder>] [-Print]
param(
  [string]$Dir = $(if ($env:RUNNER_TEMP) { Join-Path $env:RUNNER_TEMP 'windows-toolchain' } else { Join-Path $env:TEMP 'windows-toolchain' }),
  [switch]$Print
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# CMake: the release's SHA-256.txt lists this sha256. llvm-mingw: GitHub's asset digest of the release.
$tools = @(
  @{ name = 'cmake'; version = '4.5.1'; url = 'https://github.com/Kitware/CMake/releases/download/v4.5.1/cmake-4.5.1-windows-x86_64.zip'
     sha256 = 'bfe6eadb245dc8213e0d3feea316b520cb2aae92f5667ffd76059ba6b05c430c'; bin = 'cmake-4.5.1-windows-x86_64\bin' },
  @{ name = 'llvm-mingw'; version = '20261202'; url = 'https://github.com/mstorsjo/llvm-mingw/releases/download/20261202/llvm-mingw-20261202-ucrt-x86_64.zip'
     sha256 = '89853ceeae5863c9e69b13576d0da910b586aff5b250a3a4c2951cd71b497158'; bin = 'llvm-mingw-20261202-ucrt-x86_64\bin' }
)

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$paths = @()
foreach ($t in $tools) {
  $zip = Join-Path $Dir "$($t.name)-$($t.version).zip"
  if (-not (Test-Path -LiteralPath $zip)) { Invoke-WebRequest -Uri $t.url -OutFile $zip -UseBasicParsing }
  $sum = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
  if ($sum -ne $t.sha256) { Remove-Item -LiteralPath $zip -Force; throw "$($t.name) $($t.version): sha256 $sum, expected $($t.sha256)" }
  $into = Join-Path $Dir "$($t.name)-$($t.version)"
  $bin = Join-Path $into $t.bin
  if (-not (Test-Path -LiteralPath $bin)) { Expand-Archive -LiteralPath $zip -DestinationPath $into -Force }
  if (-not (Test-Path -LiteralPath $bin)) { throw "$($t.name) $($t.version): no $($t.bin) in the zip" }
  $paths += $bin
  Write-Host "$($t.name) $($t.version) (sha256 $($t.sha256)): $bin"
}
foreach ($exe in @('cmake.exe', 'x86_64-w64-mingw32-gcc.exe', 'x86_64-w64-mingw32-g++.exe', 'mingw32-make.exe')) {
  if (-not ($paths | Where-Object { Test-Path -LiteralPath (Join-Path $_ $exe) })) { throw "windows-toolchain: $exe is missing" }
}
if ($Print -or -not $env:GITHUB_PATH) { $paths } else { $paths | Out-File -FilePath $env:GITHUB_PATH -Append -Encoding utf8 }
