$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Не найден Node.js. Установите Node.js 20 LTS или новее и повторите запуск.'
}
if (-not (Test-Path '.env')) {
  Copy-Item '.env.example' '.env'
  $token = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
  (Get-Content '.env' -Raw).Replace('change-this-to-a-long-random-secret', $token) | Set-Content '.env' -NoNewline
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
