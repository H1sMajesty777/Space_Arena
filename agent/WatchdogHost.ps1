param(
    [switch]$Enable,
    [switch]$Stop,
    [switch]$Configure,
    [switch]$UserEnvironment
)

$ErrorActionPreference = 'Stop'
$stateDirectory = Join-Path $env:LOCALAPPDATA 'SpaceArena'
$disabled = Join-Path $stateDirectory 'banner-disabled'

if ($Stop) {
    [IO.Directory]::CreateDirectory($stateDirectory) | Out-Null
    [IO.File]::WriteAllText($disabled, '')
    return
}
if ($Enable -and [IO.File]::Exists($disabled)) {
    [IO.File]::Delete($disabled)
}

# Keep the host outside the Python process group in Task Manager.
$mutex = [Threading.Mutex]::new($false, 'Local\SpaceArenaBannerHost')
$ownsMutex = $false
try {
    try {
        $ownsMutex = $mutex.WaitOne(3000)
    } catch [Threading.AbandonedMutexException] {
        $ownsMutex = $true
    }
    if (-not $ownsMutex) {
        return
    }

    $python = Join-Path $PSScriptRoot '.venv\Scripts\pythonw.exe'
    if ($UserEnvironment) {
        $python = Join-Path $stateDirectory 'banner-venv\Scripts\pythonw.exe'
    }
    $watchdog = Join-Path $PSScriptRoot 'watchdog.py'
    $arguments = '"' + $watchdog + '"'
    if ($Configure) {
        $arguments += ' --configure'
    }
    $delay = 1
    while (-not [IO.File]::Exists($disabled)) {
        $uptime = [Diagnostics.Stopwatch]::StartNew()
        $process = Start-Process -FilePath $python -ArgumentList $arguments -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
        try {
            $process.WaitForExit()
            if ($process.ExitCode -eq 78) {
                return # Setup was cancelled or another agent already has the mutex.
            }
        } finally {
            $process.Dispose()
        }
        $arguments = '"' + $watchdog + '"'
        if ($uptime.Elapsed.TotalSeconds -ge 120) {
            $delay = 1
        }
        $pause = [Diagnostics.Stopwatch]::StartNew()
        while ($pause.Elapsed.TotalSeconds -lt $delay -and -not [IO.File]::Exists($disabled)) {
            Start-Sleep -Milliseconds 250
        }
        $delay = [Math]::Min(60, $delay * 2)
    }
} finally {
    if ($ownsMutex) {
        $mutex.ReleaseMutex()
    }
    $mutex.Dispose()
}
