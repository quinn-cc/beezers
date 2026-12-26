$ErrorActionPreference = 'Stop'
$env:BEEZERS_NO_DIALOG = '1'
$installer=(Resolve-Path 'artifacts/releases/Beezers-Windows-x64.exe').Path
$stamp=Get-Content -Raw 'src/shared/build.json' | ConvertFrom-Json
$appName=$stamp.appName
$homeDir=Join-Path $env:LOCALAPPDATA "Programs\$appName"
$game=Join-Path $homeDir 'Beezers.exe'
if (Test-Path $homeDir) { throw 'Test requires a fresh CI runner.' }
function Invoke-BeezersProcess([string]$program,[string]$arguments) {
  $proc=Start-Process -FilePath $program -ArgumentList $arguments -PassThru
  if (-not $proc.WaitForExit(180000)) { throw "Process timeout for $program" }
  if ($proc.ExitCode -ne 0) { throw "Process exited with $($proc.ExitCode) for $program" }
}
Invoke-BeezersProcess $installer '/S'
Invoke-BeezersProcess $game '--help'
python native/installers/test-sdl-vulkan.py (Join-Path $homeDir 'resources')
if ($LASTEXITCODE -ne 0) { throw 'Installed SDL2 failed the Vulkan window test' }
if (-not (Test-Path (Join-Path ([Environment]::GetFolderPath('Programs')) "$appName.lnk"))) { throw 'Shortcut missing' }
if (-not (Test-Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$appName")) { throw 'Uninstaller missing' }
$assets = Join-Path $homeDir 'resources\web\assets'
$bundles = Get-ChildItem $assets -File | Where-Object { $_.Extension -in '.js', '.css' }
if (-not $bundles) { throw 'Missing web bundles' }
$original = $bundles | Get-FileHash
$obsolete = 'previous-bUk23_7A.js', 'previous-Kt8mR-1x.css'
foreach ($file in $obsolete) { Set-Content (Join-Path $assets $file) 'Previous build' }
Invoke-BeezersProcess $installer '/S'
Invoke-BeezersProcess $game '--help'
foreach ($file in $obsolete) {
  if (Test-Path (Join-Path $assets $file)) { throw "Upgrade left stale bundle $file" }
}
foreach ($file in $original) {
  if ((Get-FileHash -LiteralPath $file.Path).Hash -ne $file.Hash) { throw "Upgrade damaged $($file.Path)" }
}
Invoke-BeezersProcess (Join-Path $homeDir 'Uninstall.exe') "/S _?=$homeDir"
if (Test-Path $game) { throw 'Installed game survived uninstall.' }
Write-Output 'Verified installed Windows launcher, Vulkan window, shortcuts, upgrade and removal.'
