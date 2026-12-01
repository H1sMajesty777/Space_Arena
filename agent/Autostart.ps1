$ErrorActionPreference = 'Stop'
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$hostScript = Join-Path $PSScriptRoot 'WatchdogHost.ps1'
$command = '"{0}" -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{1}" -Enable' -f $powershell, $hostScript
if ($command.Length -gt 260) {
    throw 'The Windows startup command is too long. Install Space Arena in a shorter path.'
}
if (-not (Test-Path -LiteralPath $runKey)) {
    New-Item -Path $runKey | Out-Null
}
New-ItemProperty -LiteralPath $runKey -Name 'SpaceArena' -PropertyType String -Value $command -Force | Out-Null

# Retire the previous startup entry only after the new one is in place.
$legacyLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'SpaceArena.lnk'
if (Test-Path -LiteralPath $legacyLink) {
    Remove-Item -LiteralPath $legacyLink
}
