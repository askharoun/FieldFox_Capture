$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (!(Test-Path $python) -or !(Test-Path '.next/BUILD_ID')) { throw 'Run .\setup.ps1 to install dependencies and build the console.' }
if (!(Get-Command node -ErrorAction SilentlyContinue)) { throw 'Install Node.js and reopen PowerShell.' }
$env:NEXT_TELEMETRY_DISABLED = '1'
$listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
foreach ($port in 3000,8765) { if ($listeners.Port -contains $port) { throw "Port $port is in use." } }
$backend = Start-Process $python -ArgumentList '-m uvicorn service:app --host 127.0.0.1 --port 8765' -PassThru -WindowStyle Hidden
try {
  $healthy = $false
  for ($attempt=0; $attempt -lt 30; $attempt++) {
    if ($backend.HasExited) { throw 'Analysis service exited. Run .\.venv\Scripts\python -m uvicorn service:app --port 8765 for diagnostics.' }
    try { $null=Invoke-RestMethod 'http://127.0.0.1:8765/openapi.json' -TimeoutSec 1; $healthy=$true; break } catch { Start-Sleep -Milliseconds 300 }
  }
  if (!$healthy) { throw 'Analysis service failed its startup check.' }
  Write-Host 'Open http://127.0.0.1:3000. Press Ctrl+C here to stop.'
  & node node_modules/next/dist/bin/next start -H 127.0.0.1
} finally { if (!$backend.HasExited) { Stop-Process -Id $backend.Id } }

