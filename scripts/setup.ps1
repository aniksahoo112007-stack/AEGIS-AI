$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
if (-not (Test-Path -LiteralPath 'backend/.env')) {
    Copy-Item -LiteralPath 'backend/.env.example' -Destination 'backend/.env'
}
if (-not (Test-Path -LiteralPath 'frontend/.env.development')) {
    Copy-Item -LiteralPath 'frontend/.env.example' -Destination 'frontend/.env.development'
}
npm install
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed. Check registry connectivity and try again.' }
npm run build -w @aegis/shared
if ($LASTEXITCODE -ne 0) { throw 'Shared schema compilation failed.' }
Write-Output 'Setup complete. Open one terminal for npm run emulators, one for npm run seed, then npm run dev.'
