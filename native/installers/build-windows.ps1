$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = (Resolve-Path '.').Path
$work = Join-Path $root 'artifacts/.native'
New-Item -ItemType Directory -Force -Path $work | Out-Null
$version = (node --version).Trim()
$files = "https://nodejs.org/dist/$version"
$checksums = (Invoke-WebRequest -Uri "$files/SHASUMS256.txt").Content
if ($checksums -is [byte[]]) { $checksums = [Text.Encoding]::UTF8.GetString($checksums) }
function Save-NodeArtifact([string]$path,[string]$outputName) {
  $target = Join-Path $work $outputName
  Invoke-WebRequest -Uri "$files/$path" -OutFile $target
  $digest = (Get-FileHash -Algorithm SHA256 -LiteralPath $target).Hash.ToLowerInvariant()
  if (-not $checksums.Contains("$digest  $path")) { throw "Failed Node checksum for $path" }
}
Save-NodeArtifact "node-$version-headers.tar.gz" 'headers.tar.gz'
Save-NodeArtifact 'win-x64/node.lib' 'node.lib'
tar -xzf "$work/headers.tar.gz" -C $work
$env:NODE_INCLUDE = Join-Path $work "node-$version/include/node"
$env:NODE_LIB = Join-Path $work 'node.lib'
$env:NODE_LICENSE = Join-Path $work "node-$version/LICENSE"
if (-not (Test-Path $env:NODE_LICENSE)) {
  Invoke-WebRequest -Uri "https://raw.githubusercontent.com/nodejs/node/$version/LICENSE" -OutFile "$work/LICENSE"
  $env:NODE_LICENSE = Join-Path $work 'LICENSE'
}
$env:BEEZERS_DEPS = Join-Path $env:VCPKG_INSTALLATION_ROOT 'installed/x64-windows'
vcpkg install 'sdl2[vulkan]:x64-windows' vulkan-loader:x64-windows --disable-metrics
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
Import-Module (Join-Path $vs 'Common7\Tools\Microsoft.VisualStudio.DevShell.dll')
Enter-VsDevShell -VsInstallPath $vs -SkipAutomaticLocation -DevCmdArguments '-arch=amd64 -host_arch=amd64'
Set-Location $root
node native/installers/portable.mjs
