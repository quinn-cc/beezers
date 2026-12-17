$ErrorActionPreference = 'Stop'
$env:BEEZERS_NO_DIALOG = '1'
$installer=(Resolve-Path 'artifacts/releases/Beezers-Windows-x64.exe').Path
$stamp=Get-Content -Raw 'src/shared/build.json' | ConvertFrom-Json
$appName=if ($stamp.nightly) { 'Beezers Nightly' } else { 'Beezers' }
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
if (-not (Test-Path (Join-Path ([Environment]::GetFolderPath('Programs')) "$appName.lnk"))) { throw 'Shortcut missing' }
if (-not (Test-Path "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$appName")) { throw 'Uninstaller missing' }
Invoke-BeezersProcess $installer '/S'
Invoke-BeezersProcess $game '--help'
Invoke-BeezersProcess (Join-Path $homeDir 'Uninstall.exe') "/S _?=$homeDir"
if (Test-Path $game) { throw 'Installed game survived uninstall.' }
Write-Output 'Verified installed Windows launcher, shortcuts, upgrade and removal.'
