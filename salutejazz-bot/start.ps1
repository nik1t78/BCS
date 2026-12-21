$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Не найден Node.js. Установите Node.js 20 LTS или новее и повторите запуск.'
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
  Write-Host 'Создан .env с локальным секретом. Не публикуйте его.' -ForegroundColor Green
}
if (-not (Test-Path 'node_modules')) {
  npm install
  if ($LASTEXITCODE -ne 0) { throw 'Не удалось установить зависимости npm.' }
}
npx playwright install chromium
if ($LASTEXITCODE -ne 0) { throw 'Не удалось установить Chromium для Playwright.' }
npm run check
if ($LASTEXITCODE -ne 0) { throw 'Проверка JavaScript не пройдена.' }
Write-Host 'Запускаю локальный агент. Панель: http://127.0.0.1:4179' -ForegroundColor Green
npm start
