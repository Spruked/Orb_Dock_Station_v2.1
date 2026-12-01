$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$python = Join-Path $backend '.venv\Scripts\python.exe'
$dock = Join-Path $root 'desktop\src-tauri\target\release\orbot-dock-station.exe'
$orbotRoot = Join-Path (Split-Path -Parent $root) 'Orbot'
$communicationPython = Join-Path $orbotRoot 'runtime\communication\.venv\Scripts\python.exe'

if (-not (Test-Path -LiteralPath $python)) { throw "Backend Python not found: $python" }
if (-not (Test-Path -LiteralPath $dock)) { throw "Dock executable not found: $dock" }
if (-not (Test-Path -LiteralPath $communicationPython)) { throw "Communication Python not found: $communicationPython" }

$communicationProcess = Get-CimInstance Win32_Process | Where-Object {
    ([string]$_.CommandLine) -match '(?i)-m\s+runtime\.communication\.main' -and
    ([string]$_.ExecutablePath) -eq $communicationPython
}

if (-not $communicationProcess) {
    Start-Process -FilePath $communicationPython -WorkingDirectory $orbotRoot -ArgumentList @('-B', '-m', 'runtime.communication.main') -WindowStyle Hidden
}

$communicationDeadline = (Get-Date).AddSeconds(20)
do {
    try {
        Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:16521/health' -TimeoutSec 2 | Out-Null
        break
    } catch {
        Start-Sleep -Milliseconds 500
    }
} while ((Get-Date) -lt $communicationDeadline)

if (-not (Get-NetTCPConnection -LocalPort 16521 -State Listen -ErrorAction SilentlyContinue)) {
    throw 'Communication runtime did not start on 127.0.0.1:16521.'
}

$backendProcess = Get-CimInstance Win32_Process | Where-Object {
    ([string]$_.CommandLine) -match '(?i)uvicorn app\.main:app' -and
    ([string]$_.CommandLine) -match '(?i)--port 8000'
}

if (-not $backendProcess) {
    Start-Process -FilePath $python -WorkingDirectory $backend -ArgumentList @(
        '-m', 'uvicorn', 'app.main:app', '--app-dir', $backend,
        '--host', '127.0.0.1', '--port', '8000'
    ) -WindowStyle Hidden
}

$deadline = (Get-Date).AddSeconds(20)
do {
    try {
        Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8000/health' -TimeoutSec 2 | Out-Null
        break
    } catch {
        Start-Sleep -Milliseconds 500
    }
} while ((Get-Date) -lt $deadline)

if (-not (Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue)) {
    throw 'Dock backend did not start on 127.0.0.1:8000.'
}

Start-Process -FilePath $dock -WorkingDirectory $root
