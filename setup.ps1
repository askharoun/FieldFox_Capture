$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
foreach ($tool in 'python','npm.cmd') { if (!(Get-Command $tool -ErrorAction SilentlyContinue)) { throw "Install $tool and reopen PowerShell." } }
python -m venv .venv
if ($LASTEXITCODE) { throw 'Python environment creation failed.' }
& .\.venv\Scripts\python.exe -m pip install -r requirements.txt
if ($LASTEXITCODE) { throw 'Python dependency installation failed.' }
npm.cmd ci
if ($LASTEXITCODE) { throw 'Node dependency installation failed.' }
npm.cmd run build
if ($LASTEXITCODE) { throw 'Next.js production build failed.' }
