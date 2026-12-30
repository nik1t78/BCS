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
    $content = [regex]::Replace($content, '(?m)^REDIS_PASSWORD=.*
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($EnvPath, $content, $utf8NoBom)
    Write-Host 'Создан .env с уникальными секретами. Файл не публикуйте и не отправляйте.' -ForegroundColor Green
} else {
    Write-Host 'Найден существующий .env — проверяю обязательные секреты.' -ForegroundColor Cyan
}

# BOT_TOKEN обязателен для внутренних запросов между Laravel и SaluteJazz-ботом.
# Не перезаписываем существующее значение; создаём только если ключ отсутствует или пуст.
$envContent = [System.IO.File]::ReadAllText($EnvPath, [System.Text.Encoding]::UTF8)
$botTokenMatch = [regex]::Match($envContent, '(?m)^BOT_TOKEN\s*=\s*(.*?)\s*

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker CLI не найден. Установите и запустите Docker Desktop.' }
$composeVersion = docker compose version 2>&1
if ($LASTEXITCODE -ne 0) { throw 'Не найден Docker Compose v2. Обновите Docker Desktop.' }
Write-Host $composeVersion

Write-Host 'Проверяю Docker Engine...' -ForegroundColor Cyan
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine недоступен. Запустите Docker Desktop, дождитесь статуса Engine running и повторите запуск.' }

Write-Host 'Проверяю .env и docker-compose.yml...' -ForegroundColor Cyan
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Конфигурация Compose не прошла проверку. Проверьте обязательные значения в .env.' }

Write-Host 'Собираю и запускаю BCS. Первый запуск может занять продолжительное время...' -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать/запустить основные сервисы. Посмотрите: docker compose logs --tail=150' }

Write-Host 'Публикую статические файлы Laravel для Nginx...' -ForegroundColor Cyan
docker compose run --rm --no-deps backend-assets
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скопировать backend public assets.' }

# Перезапускаем Nginx после сборки frontend, чтобы он сразу раздавал свежий index.html.
docker compose restart nginx
if ($LASTEXITCODE -ne 0) { throw 'Не удалось перезапустить Nginx после обновления frontend.' }

Write-Host 'Создаю резервную копию БД перед миграциями...' -ForegroundColor Cyan
# Имя архива берём из stdout Artisan. Не запускаем дополнительную POSIX-оболочку с вложенным $():
# Windows PowerShell 5.1 может испортить кавычки при передаче native-команде.
$backupOutput = docker compose exec -T backend php artisan db:backup --keep=14 --no-ansi 2>&1
$backupExitCode = $LASTEXITCODE
# Native-команды Docker в Windows PowerShell могут вернуть строки с ANSI-кодами
# или дополнительным форматированием. Собираем текст построчно, а имя архива
# ищем и в маркере BACKUP_FILE=, и в обычном сообщении Artisan о созданной копии.
$backupOutputText = (@($backupOutput) | ForEach-Object { [string]$_ }) -join "`n"
if ($backupExitCode -ne 0) {
    $backupOutputText | Write-Host
    throw 'Резервная копия не создана. Миграции остановлены, существующая БД не изменена.'
}

$backupMatch = [regex]::Match($backupOutputText, '(?i)(backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}[.]sql[.]gz)')
if (-not $backupMatch.Success) {
    $backupOutputText | Write-Host
    throw 'Резервная копия создана, но имя архива не найдено в выводе Artisan. Миграции остановлены.'
}
$backupName = $backupMatch.Groups[1].Value

docker compose exec -T backend php artisan db:backup:verify $backupName --no-ansi
if ($LASTEXITCODE -ne 0) { throw 'Проверка резервной копии не пройдена. Миграции остановлены.' }

Write-Host "Резервная копия $backupName проверена. Перехожу к миграциям..." -ForegroundColor Green

Write-Host 'Применяю миграции и создаю storage-ссылку...' -ForegroundColor Cyan
docker compose exec -T backend php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Миграции не выполнены. Данные БД не удалялись; проверьте логи backend/mysql.' }
docker compose exec -T backend php artisan storage:link --force
if ($LASTEXITCODE -ne 0) { Write-Warning 'Не удалось создать storage:link. Проверьте права/логи backend.' }

$envLines = Get-Content $EnvPath

Write-Host ''
Write-Host 'Сервисы BCS запущены. Состояние:' -ForegroundColor Green
docker compose ps
$siteLine = $envLines | Where-Object { $_ -match '^SITE_IP=' } | Select-Object -First 1
$siteIp = if ($siteLine) { ($siteLine -split '=', 2)[1].Trim() } else { 'localhost' }
Write-Host "Откройте в браузере: http://$siteIp/" -ForegroundColor Green
Write-Host 'Если адрес SITE_IP отличается от адреса сервера, измените SITE_IP в .env и повторите запуск.' -ForegroundColor Yellow
Write-Host 'Не выполняйте docker compose down -v: это может удалить данные.' -ForegroundColor Yellow
, ('REDIS_PASSWORD=' + (New-RandomHex 32)))
    $content = [regex]::Replace($content, '(?m)^BOT_TOKEN=.*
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
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine недоступен. Запустите Docker Desktop, дождитесь статуса Engine running и повторите запуск.' }

Write-Host 'Проверяю .env и docker-compose.yml...' -ForegroundColor Cyan
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Конфигурация Compose не прошла проверку. Проверьте обязательные значения в .env.' }

Write-Host 'Собираю и запускаю BCS. Первый запуск может занять продолжительное время...' -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать/запустить основные сервисы. Посмотрите: docker compose logs --tail=150' }

Write-Host 'Публикую статические файлы Laravel для Nginx...' -ForegroundColor Cyan
docker compose run --rm --no-deps backend-assets
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скопировать backend public assets.' }

# Перезапускаем Nginx после сборки frontend, чтобы он сразу раздавал свежий index.html.
docker compose restart nginx
if ($LASTEXITCODE -ne 0) { throw 'Не удалось перезапустить Nginx после обновления frontend.' }

Write-Host 'Создаю резервную копию БД перед миграциями...' -ForegroundColor Cyan
# Имя архива берём из stdout Artisan. Не запускаем дополнительную POSIX-оболочку с вложенным $():
# Windows PowerShell 5.1 может испортить кавычки при передаче native-команде.
$backupOutput = docker compose exec -T backend php artisan db:backup --keep=14 --no-ansi 2>&1
$backupExitCode = $LASTEXITCODE
# Native-команды Docker в Windows PowerShell могут вернуть строки с ANSI-кодами
# или дополнительным форматированием. Собираем текст построчно, а имя архива
# ищем и в маркере BACKUP_FILE=, и в обычном сообщении Artisan о созданной копии.
$backupOutputText = (@($backupOutput) | ForEach-Object { [string]$_ }) -join "`n"
if ($backupExitCode -ne 0) {
    $backupOutputText | Write-Host
    throw 'Резервная копия не создана. Миграции остановлены, существующая БД не изменена.'
}

$backupMatch = [regex]::Match($backupOutputText, '(?i)(backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}[.]sql[.]gz)')
if (-not $backupMatch.Success) {
    $backupOutputText | Write-Host
    throw 'Резервная копия создана, но имя архива не найдено в выводе Artisan. Миграции остановлены.'
}
$backupName = $backupMatch.Groups[1].Value

docker compose exec -T backend php artisan db:backup:verify $backupName --no-ansi
if ($LASTEXITCODE -ne 0) { throw 'Проверка резервной копии не пройдена. Миграции остановлены.' }

Write-Host "Резервная копия $backupName проверена. Перехожу к миграциям..." -ForegroundColor Green

Write-Host 'Применяю миграции и создаю storage-ссылку...' -ForegroundColor Cyan
docker compose exec -T backend php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Миграции не выполнены. Данные БД не удалялись; проверьте логи backend/mysql.' }
docker compose exec -T backend php artisan storage:link --force
if ($LASTEXITCODE -ne 0) { Write-Warning 'Не удалось создать storage:link. Проверьте права/логи backend.' }

$envLines = Get-Content $EnvPath

Write-Host ''
Write-Host 'Сервисы BCS запущены. Состояние:' -ForegroundColor Green
docker compose ps
$siteLine = $envLines | Where-Object { $_ -match '^SITE_IP=' } | Select-Object -First 1
$siteIp = if ($siteLine) { ($siteLine -split '=', 2)[1].Trim() } else { 'localhost' }
Write-Host "Откройте в браузере: http://$siteIp/" -ForegroundColor Green
Write-Host 'Если адрес SITE_IP отличается от адреса сервера, измените SITE_IP в .env и повторите запуск.' -ForegroundColor Yellow
Write-Host 'Не выполняйте docker compose down -v: это может удалить данные.' -ForegroundColor Yellow
, ('BOT_TOKEN=' + (New-RandomHex 32)))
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
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine недоступен. Запустите Docker Desktop, дождитесь статуса Engine running и повторите запуск.' }

Write-Host 'Проверяю .env и docker-compose.yml...' -ForegroundColor Cyan
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Конфигурация Compose не прошла проверку. Проверьте обязательные значения в .env.' }

Write-Host 'Собираю и запускаю BCS. Первый запуск может занять продолжительное время...' -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать/запустить основные сервисы. Посмотрите: docker compose logs --tail=150' }

Write-Host 'Публикую статические файлы Laravel для Nginx...' -ForegroundColor Cyan
docker compose run --rm --no-deps backend-assets
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скопировать backend public assets.' }

# Перезапускаем Nginx после сборки frontend, чтобы он сразу раздавал свежий index.html.
docker compose restart nginx
if ($LASTEXITCODE -ne 0) { throw 'Не удалось перезапустить Nginx после обновления frontend.' }

Write-Host 'Создаю резервную копию БД перед миграциями...' -ForegroundColor Cyan
# Имя архива берём из stdout Artisan. Не запускаем дополнительную POSIX-оболочку с вложенным $():
# Windows PowerShell 5.1 может испортить кавычки при передаче native-команде.
$backupOutput = docker compose exec -T backend php artisan db:backup --keep=14 --no-ansi 2>&1
$backupExitCode = $LASTEXITCODE
# Native-команды Docker в Windows PowerShell могут вернуть строки с ANSI-кодами
# или дополнительным форматированием. Собираем текст построчно, а имя архива
# ищем и в маркере BACKUP_FILE=, и в обычном сообщении Artisan о созданной копии.
$backupOutputText = (@($backupOutput) | ForEach-Object { [string]$_ }) -join "`n"
if ($backupExitCode -ne 0) {
    $backupOutputText | Write-Host
    throw 'Резервная копия не создана. Миграции остановлены, существующая БД не изменена.'
}

$backupMatch = [regex]::Match($backupOutputText, '(?i)(backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}[.]sql[.]gz)')
if (-not $backupMatch.Success) {
    $backupOutputText | Write-Host
    throw 'Резервная копия создана, но имя архива не найдено в выводе Artisan. Миграции остановлены.'
}
$backupName = $backupMatch.Groups[1].Value

docker compose exec -T backend php artisan db:backup:verify $backupName --no-ansi
if ($LASTEXITCODE -ne 0) { throw 'Проверка резервной копии не пройдена. Миграции остановлены.' }

Write-Host "Резервная копия $backupName проверена. Перехожу к миграциям..." -ForegroundColor Green

Write-Host 'Применяю миграции и создаю storage-ссылку...' -ForegroundColor Cyan
docker compose exec -T backend php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Миграции не выполнены. Данные БД не удалялись; проверьте логи backend/mysql.' }
docker compose exec -T backend php artisan storage:link --force
if ($LASTEXITCODE -ne 0) { Write-Warning 'Не удалось создать storage:link. Проверьте права/логи backend.' }

$envLines = Get-Content $EnvPath

Write-Host ''
Write-Host 'Сервисы BCS запущены. Состояние:' -ForegroundColor Green
docker compose ps
$siteLine = $envLines | Where-Object { $_ -match '^SITE_IP=' } | Select-Object -First 1
$siteIp = if ($siteLine) { ($siteLine -split '=', 2)[1].Trim() } else { 'localhost' }
Write-Host "Откройте в браузере: http://$siteIp/" -ForegroundColor Green
Write-Host 'Если адрес SITE_IP отличается от адреса сервера, измените SITE_IP в .env и повторите запуск.' -ForegroundColor Yellow
Write-Host 'Не выполняйте docker compose down -v: это может удалить данные.' -ForegroundColor Yellow
)
if (-not $botTokenMatch.Success) {
    $envContent = $envContent.TrimEnd() + "`r`nBOT_TOKEN=" + (New-RandomHex 32) + "`r`n"
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($EnvPath, $envContent, $utf8NoBom)
    Write-Host 'Создан отсутствующий BOT_TOKEN.' -ForegroundColor Green
} elseif ([string]::IsNullOrWhiteSpace($botTokenMatch.Groups[1].Value)) {
    $envContent = [regex]::Replace($envContent, '(?m)^BOT_TOKEN\s*=\s*.*

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker CLI не найден. Установите и запустите Docker Desktop.' }
$composeVersion = docker compose version 2>&1
if ($LASTEXITCODE -ne 0) { throw 'Не найден Docker Compose v2. Обновите Docker Desktop.' }
Write-Host $composeVersion

Write-Host 'Проверяю Docker Engine...' -ForegroundColor Cyan
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine недоступен. Запустите Docker Desktop, дождитесь статуса Engine running и повторите запуск.' }

Write-Host 'Проверяю .env и docker-compose.yml...' -ForegroundColor Cyan
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Конфигурация Compose не прошла проверку. Проверьте обязательные значения в .env.' }

Write-Host 'Собираю и запускаю BCS. Первый запуск может занять продолжительное время...' -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать/запустить основные сервисы. Посмотрите: docker compose logs --tail=150' }

Write-Host 'Публикую статические файлы Laravel для Nginx...' -ForegroundColor Cyan
docker compose run --rm --no-deps backend-assets
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скопировать backend public assets.' }

# Перезапускаем Nginx после сборки frontend, чтобы он сразу раздавал свежий index.html.
docker compose restart nginx
if ($LASTEXITCODE -ne 0) { throw 'Не удалось перезапустить Nginx после обновления frontend.' }

Write-Host 'Создаю резервную копию БД перед миграциями...' -ForegroundColor Cyan
# Имя архива берём из stdout Artisan. Не запускаем дополнительную POSIX-оболочку с вложенным $():
# Windows PowerShell 5.1 может испортить кавычки при передаче native-команде.
$backupOutput = docker compose exec -T backend php artisan db:backup --keep=14 --no-ansi 2>&1
$backupExitCode = $LASTEXITCODE
# Native-команды Docker в Windows PowerShell могут вернуть строки с ANSI-кодами
# или дополнительным форматированием. Собираем текст построчно, а имя архива
# ищем и в маркере BACKUP_FILE=, и в обычном сообщении Artisan о созданной копии.
$backupOutputText = (@($backupOutput) | ForEach-Object { [string]$_ }) -join "`n"
if ($backupExitCode -ne 0) {
    $backupOutputText | Write-Host
    throw 'Резервная копия не создана. Миграции остановлены, существующая БД не изменена.'
}

$backupMatch = [regex]::Match($backupOutputText, '(?i)(backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}[.]sql[.]gz)')
if (-not $backupMatch.Success) {
    $backupOutputText | Write-Host
    throw 'Резервная копия создана, но имя архива не найдено в выводе Artisan. Миграции остановлены.'
}
$backupName = $backupMatch.Groups[1].Value

docker compose exec -T backend php artisan db:backup:verify $backupName --no-ansi
if ($LASTEXITCODE -ne 0) { throw 'Проверка резервной копии не пройдена. Миграции остановлены.' }

Write-Host "Резервная копия $backupName проверена. Перехожу к миграциям..." -ForegroundColor Green

Write-Host 'Применяю миграции и создаю storage-ссылку...' -ForegroundColor Cyan
docker compose exec -T backend php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Миграции не выполнены. Данные БД не удалялись; проверьте логи backend/mysql.' }
docker compose exec -T backend php artisan storage:link --force
if ($LASTEXITCODE -ne 0) { Write-Warning 'Не удалось создать storage:link. Проверьте права/логи backend.' }

$envLines = Get-Content $EnvPath

Write-Host ''
Write-Host 'Сервисы BCS запущены. Состояние:' -ForegroundColor Green
docker compose ps
$siteLine = $envLines | Where-Object { $_ -match '^SITE_IP=' } | Select-Object -First 1
$siteIp = if ($siteLine) { ($siteLine -split '=', 2)[1].Trim() } else { 'localhost' }
Write-Host "Откройте в браузере: http://$siteIp/" -ForegroundColor Green
Write-Host 'Если адрес SITE_IP отличается от адреса сервера, измените SITE_IP в .env и повторите запуск.' -ForegroundColor Yellow
Write-Host 'Не выполняйте docker compose down -v: это может удалить данные.' -ForegroundColor Yellow
, ('REDIS_PASSWORD=' + (New-RandomHex 32)))
    $content = [regex]::Replace($content, '(?m)^BOT_TOKEN=.*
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
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine недоступен. Запустите Docker Desktop, дождитесь статуса Engine running и повторите запуск.' }

Write-Host 'Проверяю .env и docker-compose.yml...' -ForegroundColor Cyan
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Конфигурация Compose не прошла проверку. Проверьте обязательные значения в .env.' }

Write-Host 'Собираю и запускаю BCS. Первый запуск может занять продолжительное время...' -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать/запустить основные сервисы. Посмотрите: docker compose logs --tail=150' }

Write-Host 'Публикую статические файлы Laravel для Nginx...' -ForegroundColor Cyan
docker compose run --rm --no-deps backend-assets
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скопировать backend public assets.' }

# Перезапускаем Nginx после сборки frontend, чтобы он сразу раздавал свежий index.html.
docker compose restart nginx
if ($LASTEXITCODE -ne 0) { throw 'Не удалось перезапустить Nginx после обновления frontend.' }

Write-Host 'Создаю резервную копию БД перед миграциями...' -ForegroundColor Cyan
# Имя архива берём из stdout Artisan. Не запускаем дополнительную POSIX-оболочку с вложенным $():
# Windows PowerShell 5.1 может испортить кавычки при передаче native-команде.
$backupOutput = docker compose exec -T backend php artisan db:backup --keep=14 --no-ansi 2>&1
$backupExitCode = $LASTEXITCODE
# Native-команды Docker в Windows PowerShell могут вернуть строки с ANSI-кодами
# или дополнительным форматированием. Собираем текст построчно, а имя архива
# ищем и в маркере BACKUP_FILE=, и в обычном сообщении Artisan о созданной копии.
$backupOutputText = (@($backupOutput) | ForEach-Object { [string]$_ }) -join "`n"
if ($backupExitCode -ne 0) {
    $backupOutputText | Write-Host
    throw 'Резервная копия не создана. Миграции остановлены, существующая БД не изменена.'
}

$backupMatch = [regex]::Match($backupOutputText, '(?i)(backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}[.]sql[.]gz)')
if (-not $backupMatch.Success) {
    $backupOutputText | Write-Host
    throw 'Резервная копия создана, но имя архива не найдено в выводе Artisan. Миграции остановлены.'
}
$backupName = $backupMatch.Groups[1].Value

docker compose exec -T backend php artisan db:backup:verify $backupName --no-ansi
if ($LASTEXITCODE -ne 0) { throw 'Проверка резервной копии не пройдена. Миграции остановлены.' }

Write-Host "Резервная копия $backupName проверена. Перехожу к миграциям..." -ForegroundColor Green

Write-Host 'Применяю миграции и создаю storage-ссылку...' -ForegroundColor Cyan
docker compose exec -T backend php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Миграции не выполнены. Данные БД не удалялись; проверьте логи backend/mysql.' }
docker compose exec -T backend php artisan storage:link --force
if ($LASTEXITCODE -ne 0) { Write-Warning 'Не удалось создать storage:link. Проверьте права/логи backend.' }

$envLines = Get-Content $EnvPath

Write-Host ''
Write-Host 'Сервисы BCS запущены. Состояние:' -ForegroundColor Green
docker compose ps
$siteLine = $envLines | Where-Object { $_ -match '^SITE_IP=' } | Select-Object -First 1
$siteIp = if ($siteLine) { ($siteLine -split '=', 2)[1].Trim() } else { 'localhost' }
Write-Host "Откройте в браузере: http://$siteIp/" -ForegroundColor Green
Write-Host 'Если адрес SITE_IP отличается от адреса сервера, измените SITE_IP в .env и повторите запуск.' -ForegroundColor Yellow
Write-Host 'Не выполняйте docker compose down -v: это может удалить данные.' -ForegroundColor Yellow
, ('BOT_TOKEN=' + (New-RandomHex 32)))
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
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine недоступен. Запустите Docker Desktop, дождитесь статуса Engine running и повторите запуск.' }

Write-Host 'Проверяю .env и docker-compose.yml...' -ForegroundColor Cyan
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Конфигурация Compose не прошла проверку. Проверьте обязательные значения в .env.' }

Write-Host 'Собираю и запускаю BCS. Первый запуск может занять продолжительное время...' -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать/запустить основные сервисы. Посмотрите: docker compose logs --tail=150' }

Write-Host 'Публикую статические файлы Laravel для Nginx...' -ForegroundColor Cyan
docker compose run --rm --no-deps backend-assets
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скопировать backend public assets.' }

# Перезапускаем Nginx после сборки frontend, чтобы он сразу раздавал свежий index.html.
docker compose restart nginx
if ($LASTEXITCODE -ne 0) { throw 'Не удалось перезапустить Nginx после обновления frontend.' }

Write-Host 'Создаю резервную копию БД перед миграциями...' -ForegroundColor Cyan
# Имя архива берём из stdout Artisan. Не запускаем дополнительную POSIX-оболочку с вложенным $():
# Windows PowerShell 5.1 может испортить кавычки при передаче native-команде.
$backupOutput = docker compose exec -T backend php artisan db:backup --keep=14 --no-ansi 2>&1
$backupExitCode = $LASTEXITCODE
# Native-команды Docker в Windows PowerShell могут вернуть строки с ANSI-кодами
# или дополнительным форматированием. Собираем текст построчно, а имя архива
# ищем и в маркере BACKUP_FILE=, и в обычном сообщении Artisan о созданной копии.
$backupOutputText = (@($backupOutput) | ForEach-Object { [string]$_ }) -join "`n"
if ($backupExitCode -ne 0) {
    $backupOutputText | Write-Host
    throw 'Резервная копия не создана. Миграции остановлены, существующая БД не изменена.'
}

$backupMatch = [regex]::Match($backupOutputText, '(?i)(backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}[.]sql[.]gz)')
if (-not $backupMatch.Success) {
    $backupOutputText | Write-Host
    throw 'Резервная копия создана, но имя архива не найдено в выводе Artisan. Миграции остановлены.'
}
$backupName = $backupMatch.Groups[1].Value

docker compose exec -T backend php artisan db:backup:verify $backupName --no-ansi
if ($LASTEXITCODE -ne 0) { throw 'Проверка резервной копии не пройдена. Миграции остановлены.' }

Write-Host "Резервная копия $backupName проверена. Перехожу к миграциям..." -ForegroundColor Green

Write-Host 'Применяю миграции и создаю storage-ссылку...' -ForegroundColor Cyan
docker compose exec -T backend php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Миграции не выполнены. Данные БД не удалялись; проверьте логи backend/mysql.' }
docker compose exec -T backend php artisan storage:link --force
if ($LASTEXITCODE -ne 0) { Write-Warning 'Не удалось создать storage:link. Проверьте права/логи backend.' }

$envLines = Get-Content $EnvPath

Write-Host ''
Write-Host 'Сервисы BCS запущены. Состояние:' -ForegroundColor Green
docker compose ps
$siteLine = $envLines | Where-Object { $_ -match '^SITE_IP=' } | Select-Object -First 1
$siteIp = if ($siteLine) { ($siteLine -split '=', 2)[1].Trim() } else { 'localhost' }
Write-Host "Откройте в браузере: http://$siteIp/" -ForegroundColor Green
Write-Host 'Если адрес SITE_IP отличается от адреса сервера, измените SITE_IP в .env и повторите запуск.' -ForegroundColor Yellow
Write-Host 'Не выполняйте docker compose down -v: это может удалить данные.' -ForegroundColor Yellow
, ('BOT_TOKEN=' + (New-RandomHex 32)))
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($EnvPath, $envContent, $utf8NoBom)
    Write-Host 'Заполнен пустой BOT_TOKEN.' -ForegroundColor Green
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker CLI не найден. Установите и запустите Docker Desktop.' }
$composeVersion = docker compose version 2>&1
if ($LASTEXITCODE -ne 0) { throw 'Не найден Docker Compose v2. Обновите Docker Desktop.' }
Write-Host $composeVersion

Write-Host 'Проверяю Docker Engine...' -ForegroundColor Cyan
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine недоступен. Запустите Docker Desktop, дождитесь статуса Engine running и повторите запуск.' }

Write-Host 'Проверяю .env и docker-compose.yml...' -ForegroundColor Cyan
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Конфигурация Compose не прошла проверку. Проверьте обязательные значения в .env.' }

Write-Host 'Собираю и запускаю BCS. Первый запуск может занять продолжительное время...' -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать/запустить основные сервисы. Посмотрите: docker compose logs --tail=150' }

Write-Host 'Публикую статические файлы Laravel для Nginx...' -ForegroundColor Cyan
docker compose run --rm --no-deps backend-assets
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скопировать backend public assets.' }

# Перезапускаем Nginx после сборки frontend, чтобы он сразу раздавал свежий index.html.
docker compose restart nginx
if ($LASTEXITCODE -ne 0) { throw 'Не удалось перезапустить Nginx после обновления frontend.' }

Write-Host 'Создаю резервную копию БД перед миграциями...' -ForegroundColor Cyan
# Имя архива берём из stdout Artisan. Не запускаем дополнительную POSIX-оболочку с вложенным $():
# Windows PowerShell 5.1 может испортить кавычки при передаче native-команде.
$backupOutput = docker compose exec -T backend php artisan db:backup --keep=14 --no-ansi 2>&1
$backupExitCode = $LASTEXITCODE
# Native-команды Docker в Windows PowerShell могут вернуть строки с ANSI-кодами
# или дополнительным форматированием. Собираем текст построчно, а имя архива
# ищем и в маркере BACKUP_FILE=, и в обычном сообщении Artisan о созданной копии.
$backupOutputText = (@($backupOutput) | ForEach-Object { [string]$_ }) -join "`n"
if ($backupExitCode -ne 0) {
    $backupOutputText | Write-Host
    throw 'Резервная копия не создана. Миграции остановлены, существующая БД не изменена.'
}

$backupMatch = [regex]::Match($backupOutputText, '(?i)(backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}[.]sql[.]gz)')
if (-not $backupMatch.Success) {
    $backupOutputText | Write-Host
    throw 'Резервная копия создана, но имя архива не найдено в выводе Artisan. Миграции остановлены.'
}
$backupName = $backupMatch.Groups[1].Value

docker compose exec -T backend php artisan db:backup:verify $backupName --no-ansi
if ($LASTEXITCODE -ne 0) { throw 'Проверка резервной копии не пройдена. Миграции остановлены.' }

Write-Host "Резервная копия $backupName проверена. Перехожу к миграциям..." -ForegroundColor Green

Write-Host 'Применяю миграции и создаю storage-ссылку...' -ForegroundColor Cyan
docker compose exec -T backend php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Миграции не выполнены. Данные БД не удалялись; проверьте логи backend/mysql.' }
docker compose exec -T backend php artisan storage:link --force
if ($LASTEXITCODE -ne 0) { Write-Warning 'Не удалось создать storage:link. Проверьте права/логи backend.' }

$envLines = Get-Content $EnvPath

Write-Host ''
Write-Host 'Сервисы BCS запущены. Состояние:' -ForegroundColor Green
docker compose ps
$siteLine = $envLines | Where-Object { $_ -match '^SITE_IP=' } | Select-Object -First 1
$siteIp = if ($siteLine) { ($siteLine -split '=', 2)[1].Trim() } else { 'localhost' }
Write-Host "Откройте в браузере: http://$siteIp/" -ForegroundColor Green
Write-Host 'Если адрес SITE_IP отличается от адреса сервера, измените SITE_IP в .env и повторите запуск.' -ForegroundColor Yellow
Write-Host 'Не выполняйте docker compose down -v: это может удалить данные.' -ForegroundColor Yellow
, ('REDIS_PASSWORD=' + (New-RandomHex 32)))
    $content = [regex]::Replace($content, '(?m)^BOT_TOKEN=.*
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
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine недоступен. Запустите Docker Desktop, дождитесь статуса Engine running и повторите запуск.' }

Write-Host 'Проверяю .env и docker-compose.yml...' -ForegroundColor Cyan
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Конфигурация Compose не прошла проверку. Проверьте обязательные значения в .env.' }

Write-Host 'Собираю и запускаю BCS. Первый запуск может занять продолжительное время...' -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать/запустить основные сервисы. Посмотрите: docker compose logs --tail=150' }

Write-Host 'Публикую статические файлы Laravel для Nginx...' -ForegroundColor Cyan
docker compose run --rm --no-deps backend-assets
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скопировать backend public assets.' }

# Перезапускаем Nginx после сборки frontend, чтобы он сразу раздавал свежий index.html.
docker compose restart nginx
if ($LASTEXITCODE -ne 0) { throw 'Не удалось перезапустить Nginx после обновления frontend.' }

Write-Host 'Создаю резервную копию БД перед миграциями...' -ForegroundColor Cyan
# Имя архива берём из stdout Artisan. Не запускаем дополнительную POSIX-оболочку с вложенным $():
# Windows PowerShell 5.1 может испортить кавычки при передаче native-команде.
$backupOutput = docker compose exec -T backend php artisan db:backup --keep=14 --no-ansi 2>&1
$backupExitCode = $LASTEXITCODE
# Native-команды Docker в Windows PowerShell могут вернуть строки с ANSI-кодами
# или дополнительным форматированием. Собираем текст построчно, а имя архива
# ищем и в маркере BACKUP_FILE=, и в обычном сообщении Artisan о созданной копии.
$backupOutputText = (@($backupOutput) | ForEach-Object { [string]$_ }) -join "`n"
if ($backupExitCode -ne 0) {
    $backupOutputText | Write-Host
    throw 'Резервная копия не создана. Миграции остановлены, существующая БД не изменена.'
}

$backupMatch = [regex]::Match($backupOutputText, '(?i)(backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}[.]sql[.]gz)')
if (-not $backupMatch.Success) {
    $backupOutputText | Write-Host
    throw 'Резервная копия создана, но имя архива не найдено в выводе Artisan. Миграции остановлены.'
}
$backupName = $backupMatch.Groups[1].Value

docker compose exec -T backend php artisan db:backup:verify $backupName --no-ansi
if ($LASTEXITCODE -ne 0) { throw 'Проверка резервной копии не пройдена. Миграции остановлены.' }

Write-Host "Резервная копия $backupName проверена. Перехожу к миграциям..." -ForegroundColor Green

Write-Host 'Применяю миграции и создаю storage-ссылку...' -ForegroundColor Cyan
docker compose exec -T backend php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Миграции не выполнены. Данные БД не удалялись; проверьте логи backend/mysql.' }
docker compose exec -T backend php artisan storage:link --force
if ($LASTEXITCODE -ne 0) { Write-Warning 'Не удалось создать storage:link. Проверьте права/логи backend.' }

$envLines = Get-Content $EnvPath

Write-Host ''
Write-Host 'Сервисы BCS запущены. Состояние:' -ForegroundColor Green
docker compose ps
$siteLine = $envLines | Where-Object { $_ -match '^SITE_IP=' } | Select-Object -First 1
$siteIp = if ($siteLine) { ($siteLine -split '=', 2)[1].Trim() } else { 'localhost' }
Write-Host "Откройте в браузере: http://$siteIp/" -ForegroundColor Green
Write-Host 'Если адрес SITE_IP отличается от адреса сервера, измените SITE_IP в .env и повторите запуск.' -ForegroundColor Yellow
Write-Host 'Не выполняйте docker compose down -v: это может удалить данные.' -ForegroundColor Yellow
, ('BOT_TOKEN=' + (New-RandomHex 32)))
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
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine недоступен. Запустите Docker Desktop, дождитесь статуса Engine running и повторите запуск.' }

Write-Host 'Проверяю .env и docker-compose.yml...' -ForegroundColor Cyan
docker compose config --quiet
if ($LASTEXITCODE -ne 0) { throw 'Конфигурация Compose не прошла проверку. Проверьте обязательные значения в .env.' }

Write-Host 'Собираю и запускаю BCS. Первый запуск может занять продолжительное время...' -ForegroundColor Cyan
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'Не удалось собрать/запустить основные сервисы. Посмотрите: docker compose logs --tail=150' }

Write-Host 'Публикую статические файлы Laravel для Nginx...' -ForegroundColor Cyan
docker compose run --rm --no-deps backend-assets
if ($LASTEXITCODE -ne 0) { throw 'Не удалось скопировать backend public assets.' }

# Перезапускаем Nginx после сборки frontend, чтобы он сразу раздавал свежий index.html.
docker compose restart nginx
if ($LASTEXITCODE -ne 0) { throw 'Не удалось перезапустить Nginx после обновления frontend.' }

Write-Host 'Создаю резервную копию БД перед миграциями...' -ForegroundColor Cyan
# Имя архива берём из stdout Artisan. Не запускаем дополнительную POSIX-оболочку с вложенным $():
# Windows PowerShell 5.1 может испортить кавычки при передаче native-команде.
$backupOutput = docker compose exec -T backend php artisan db:backup --keep=14 --no-ansi 2>&1
$backupExitCode = $LASTEXITCODE
# Native-команды Docker в Windows PowerShell могут вернуть строки с ANSI-кодами
# или дополнительным форматированием. Собираем текст построчно, а имя архива
# ищем и в маркере BACKUP_FILE=, и в обычном сообщении Artisan о созданной копии.
$backupOutputText = (@($backupOutput) | ForEach-Object { [string]$_ }) -join "`n"
if ($backupExitCode -ne 0) {
    $backupOutputText | Write-Host
    throw 'Резервная копия не создана. Миграции остановлены, существующая БД не изменена.'
}

$backupMatch = [regex]::Match($backupOutputText, '(?i)(backup-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}[.]sql[.]gz)')
if (-not $backupMatch.Success) {
    $backupOutputText | Write-Host
    throw 'Резервная копия создана, но имя архива не найдено в выводе Artisan. Миграции остановлены.'
}
$backupName = $backupMatch.Groups[1].Value

docker compose exec -T backend php artisan db:backup:verify $backupName --no-ansi
if ($LASTEXITCODE -ne 0) { throw 'Проверка резервной копии не пройдена. Миграции остановлены.' }

Write-Host "Резервная копия $backupName проверена. Перехожу к миграциям..." -ForegroundColor Green

Write-Host 'Применяю миграции и создаю storage-ссылку...' -ForegroundColor Cyan
docker compose exec -T backend php artisan migrate --force
if ($LASTEXITCODE -ne 0) { throw 'Миграции не выполнены. Данные БД не удалялись; проверьте логи backend/mysql.' }
docker compose exec -T backend php artisan storage:link --force
if ($LASTEXITCODE -ne 0) { Write-Warning 'Не удалось создать storage:link. Проверьте права/логи backend.' }

$envLines = Get-Content $EnvPath

Write-Host ''
Write-Host 'Сервисы BCS запущены. Состояние:' -ForegroundColor Green
docker compose ps
$siteLine = $envLines | Where-Object { $_ -match '^SITE_IP=' } | Select-Object -First 1
$siteIp = if ($siteLine) { ($siteLine -split '=', 2)[1].Trim() } else { 'localhost' }
Write-Host "Откройте в браузере: http://$siteIp/" -ForegroundColor Green
Write-Host 'Если адрес SITE_IP отличается от адреса сервера, измените SITE_IP в .env и повторите запуск.' -ForegroundColor Yellow
Write-Host 'Не выполняйте docker compose down -v: это может удалить данные.' -ForegroundColor Yellow
