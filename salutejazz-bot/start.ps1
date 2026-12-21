$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js 20 LTS or newer is required.'
}
$NodeVersion = [version](node -p "process.versions.node")
if ($NodeVersion -lt [version]'20.0') {
  throw 'Node.js 20 LTS or newer is required.'
}
if (-not (Test-Path '.env')) {
  Copy-Item '.env.example' '.env'
  $bytes = New-Object byte[] 32
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $token = ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
  $envText = (Get-Content '.env' -Raw).Replace('change-this-to-a-long-random-secret', $token)
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText((Join-Path $Root '.env'), $envText, $utf8NoBom)
  Write-Host 'Created local .env with a private agent token. Do not publish it.' -ForegroundColor Green
}
if (-not (Test-Path 'node_modules')) {
  npm install
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
}
npx playwright install chromium
if ($LASTEXITCODE -ne 0) { throw 'Playwright Chromium installation failed.' }
npm run check
if ($LASTEXITCODE -ne 0) { throw 'JavaScript syntax check failed.' }
Write-Host 'Starting local agent. Admin panel: http://127.0.0.1:4179' -ForegroundColor Green
npm start
