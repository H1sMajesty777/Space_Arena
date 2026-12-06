$ErrorActionPreference = 'Stop'
function Remove-PreviousUserStartup {
    $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    $old = Get-ItemProperty -LiteralPath $runKey -Name SpaceArena -ErrorAction SilentlyContinue
    if ($old -and $old.SpaceArena -like '*\WatchdogHost.ps1" -Enable') {
        Remove-ItemProperty -LiteralPath $runKey -Name SpaceArena
    }
    $oldLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'SpaceArena.lnk'
    if (Test-Path -LiteralPath $oldLink) {
        $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($oldLink)
        if ($shortcut.Arguments -like '*\WatchdogHost.ps1"*') { Remove-Item -LiteralPath $oldLink }
    }
}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
    $installer = Start-Process powershell.exe -Verb RunAs -ArgumentList $arguments -Wait -PassThru
    if ($installer.ExitCode -ne 0) { throw 'All-users installation failed.' }
    Remove-PreviousUserStartup
    return
}

$destination = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'SpaceArena\Agent'
$null = [IO.Directory]::CreateDirectory($destination)
foreach ($name in 'agent.py','banner_updates.py','diagnostics.py','watchdog.py','WatchdogHost.ps1','Launch.ps1','requirements.txt','Stop.bat','banner') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $destination -Recurse -Force
}

$startup = [Environment]::GetFolderPath('CommonStartup')
$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $startup 'SpaceArena.lnk'))
$link.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$link.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $destination 'Launch.ps1') + '" -UserEnvironment'
$link.WorkingDirectory = $destination
$link.Description = 'Space Arena Banner'
$link.Save()
Remove-PreviousUserStartup
Write-Host 'Space Arena will start at the next Windows sign-in for every user.'
