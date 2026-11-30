# Первый запуск / обновление BCS на Windows 10/11 + Docker Desktop.
# Скрипт не удаляет контейнерные тома, папку docker/mysql/data или существующий .env.
$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ProjectRoot

function New-RandomHex([int]$ByteCount = 32) {
    $bytes = New-Object byte[] $ByteCount
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}
function New-AppKey {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return 'base64:' + [Convert]::ToBase64String($bytes)
}

$EnvPath = Join-Path $ProjectRoot '.env'
if (-not (Test-Path $EnvPath)) {
    $TemplatePath = Join-Path $ProjectRoot '.env.example'
    if (-not (Test-Path $TemplatePath)) { throw 'Не найден .env.example.' }
    $content = [System.IO.File]::ReadAllText($TemplatePath, [System.Text.Encoding]::UTF8)
    $content = [regex]::Replace($content, '(?m)^APP_KEY=.*$', ('APP_KEY=' + (New-AppKey)))
    $content = [regex]::Replace($content, '(?m)^DB_PASSWORD=.*$', ('DB_PASSWORD=' + (New-RandomHex 32)))
    $content = [regex]::Replace($content, '(?m)^DB_ROOT_PASSWORD=.*$', ('DB_ROOT_PASSWORD=' + (New-RandomHex 32)))
    $content = [regex]::Replace($content, '(?m)^REDIS_PASSWORD=.*$', ('REDIS_PASSWORD=' + (New-RandomHex 32)))
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($EnvPath, $content, $utf8NoBom)
    Write-Host 'Создан .env с уникальными секретами. Файл не публикуйте и не отправляйте.' -ForegroundColor Green
} else {
    Write-Host 'Найден существующий .env — настройки и пароли не изменяю.' -ForegroundColor Cyan
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker CLI не найден. Установите и запустите Docker Desktop.' }
$composeVersion = docker compose version 2>&1
if ($LASTEXITCODE -ne 0) { throw 'Не найден Docker Compose v2. Обновите Docker Desktop.' }
Write-Host $composeVersion

Write-Host 'Проверяю Docker Engine...' -ForegroundColor Cyan
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine недоступен. Запустите Docker Desktop и повторите запуск.' }

Write-Host 'Проверяю .env и docker-compose.yml...' -ForegroundColor Cyan
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Конфигурация Compose не прошла проверку. Проверьте обязательные значения в .env.' }

Write-Host 'Собираю и запускаю BCS...' -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать/запустить основные сервисы. Посмотрите: docker compose logs --tail=150' }

Write-Host 'Публикую статические файлы Laravel для Nginx...' -ForegroundColor Cyan
docker compose run --rm --no-deps backend-assets
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скопировать backend public assets.' }

Write-Host 'Создаю резервную копию БД перед миграциями...' -ForegroundColor Cyan
docker compose exec -T backend php artisan db:backup --keep=14
if ($LASTEXITCODE -ne 0) { throw 'Резервная копия не создана. Миграции остановлены, существующая БД не изменена.' }
$backupNameOutput = docker compose exec -T backend sh -lc 'backup="$(ls -1t storage/app/backups/backup-*.sql.gz 2>/dev/null | head -n 1)"; test -n "$backup"; basename "$backup"'
if ($LASTEXITCODE -ne 0) { throw 'Не удалось определить созданную резервную копию. Миграции остановлены.' }
$backupName = ([string]($backupNameOutput | Out-String)).Trim()
if ([string]::IsNullOrWhiteSpace($backupName)) { throw 'Имя резервной копии пусто. Миграции остановлены.' }
docker compose exec -T backend php artisan db:backup:verify $backupName
if ($LASTEXITCODE -ne 0) { throw 'Проверка резервной копии не пройдена. Миграции остановлены.' }

Write-Host 'Резервная копия проверена. Применяю миграции и создаю storage-ссылку...' -ForegroundColor Cyan
docker compose exec -T backend php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Миграции не выполнены. Данные БД не удалялись; проверьте логи backend/mysql.' }
docker compose exec -T backend php artisan storage:link --force
if ($LASTEXITCODE -ne 0) { Write-Warning 'Не удалось создать storage:link. Проверьте права/логи backend.' }

# Запускаем браузерный бот только при явном включении и заполненных локальных секретах.
# Существующий .env не перезаписывается; пароли не выводятся в консоль.
$envLines = Get-Content -Path $EnvPath
$botExpected = [bool]($envLines | Where-Object { $_ -match '^\s*VKSBOT_EXPECTED\s*=\s*true\s*(#.*)?$' } | Select-Object -First 1)
$botToken = [bool]($envLines | Where-Object { $_ -match '^\s*BOT_TOKENS\s*=\s*\S+\s*$' -and $_ -notmatch '^\s*BOT_TOKENS\s*=\s*["'']?["'']?\s*(#.*)?$' } | Select-Object -First 1)
$botEmail = [bool]($envLines | Where-Object { $_ -match '^\s*SALUTEJAZZ_EMAIL\s*=\s*\S+\s*$' -and $_ -notmatch '^\s*SALUTEJAZZ_EMAIL\s*=\s*["'']?["'']?\s*(#.*)?$' } | Select-Object -First 1)
$botPassword = [bool]($envLines | Where-Object { $_ -match '^\s*SALUTEJAZZ_PASSWORD\s*=\s*\S+\s*$' -and $_ -notmatch '^\s*SALUTEJAZZ_PASSWORD\s*=\s*["'']?["'']?\s*(#.*)?$' } | Select-Object -First 1)

if ($botExpected -and $botToken -and $botEmail -and $botPassword) {
    docker compose --profile bot up -d --build vks-bot
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Основная система запущена, но VKS-бот не стартовал. Проверьте docker compose logs vks-bot.' }
} elseif ($botExpected) {
    Write-Warning 'Автосоздание ВКС включено, но BOT_TOKENS / SALUTEJAZZ_EMAIL / SALUTEJAZZ_PASSWORD не заполнены. Заполните локальный .env и повторите запуск.'
}

Write-Host ''
Write-Host 'Состояние сервисов:' -ForegroundColor Green
docker compose ps
$siteLine = $envLines | Where-Object { $_ -match '^SITE_IP=' } | Select-Object -First 1
$siteIp = if ($siteLine) { ($siteLine -split '=', 2)[1].Trim() } else { 'localhost' }
Write-Host "Откройте в браузере: http://$siteIp/" -ForegroundColor Green
Write-Host 'Не выполняйте docker compose down -v: это может удалить данные.' -ForegroundColor Yellow
