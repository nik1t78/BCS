# Ключи и секреты BCS — инструкция для Windows 10/11

Этот документ относится к корневому файлу `.env` рядом с `docker-compose.yml`. Не путайте его с `backend/.env.example`.

## 1. Первый запуск: создать ключи автоматически

В чистой установке предпочтительно выполнить из корня проекта:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\START-BCS-WINDOWS.ps1
```

Скрипт создаёт `.env` только если файла ещё нет. Он генерирует:
- `APP_KEY` — Laravel encryption key в формате `base64:`;
- `DB_PASSWORD` — пароль пользователя приложения MySQL;
- `DB_ROOT_PASSWORD` — отдельный пароль root MySQL;
- `REDIS_PASSWORD` — отдельный пароль Redis.

Если `.env` уже существует, скрипт намеренно не перезаписывает его и не меняет ключи.

## 2. Сгенерировать случайные значения вручную

Только для новой установки до появления реальных пользовательских данных. Команда ниже создаёт четыре разных секрета и записывает их в пустые переменные файла `.env`; уже заполненные значения не меняются:

```powershell
$envPath = Join-Path (Get-Location) '.env'
if (-not (Test-Path $envPath)) { throw 'Сначала создайте .env копированием .env.example.' }
$lines = [System.Collections.Generic.List[string]]::new()
$lines.AddRange([string[]](Get-Content -LiteralPath $envPath))
function New-SecretHex([int]$count = 32) {
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] $count
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
}
function New-LaravelKey {
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] 32
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return 'base64:' + [Convert]::ToBase64String($bytes)
}
$values = @{
    APP_KEY = (New-LaravelKey)
    DB_PASSWORD = (New-SecretHex 32)
    DB_ROOT_PASSWORD = (New-SecretHex 32)
    REDIS_PASSWORD = (New-SecretHex 32)
}
foreach ($name in $values.Keys) {
    $found = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match ('^' + [regex]::Escape($name) + '=(.*)$')) {
            $found = $true
            if ($Matches[1].Trim() -eq '') { $lines[$i] = $name + '=' + $values[$name] }
        }
    }
    if (-not $found) { $lines.Add($name + '=' + $values[$name]) }
}
$backup = $envPath + '.before-key-init.' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.bak'
Copy-Item -LiteralPath $envPath -Destination $backup
$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllLines($envPath, $lines, $utf8)
Remove-Variable values
Write-Host "Пустые ключи заполнены. Резервная копия .env: $backup"
Write-Host 'Значения не выводились на экран. Не публикуйте .env и его резервные копии.'
```

После заполнения проверьте Compose:

```powershell
docker compose config --quiet
```

## 3. Яндекс Телемост: создать или перевыпустить OAuth-токен

Для API проекта требуется доступ к API Яндекс 360 для бизнеса и право приложения `telemost-api:conferences.create`. В документации Яндекса указано, что API Телемоста доступен пользователям Яндекс 360 для бизнеса с аккаунтами на домене организации. Обычная личная почта `@yandex.ru` сама по себе не подтверждает наличие такого доступа.

Официальные инструкции:
- [Доступ к API Телемоста](https://yandex.com/dev/telemost/doc/ru/access)
- [Общие сведения об API Телемоста и ограничениях доступа](https://yandex.ru/dev/yandex-360/telemost/ru/)
- [Создание видеовстречи](https://yandex.ru/dev/yandex-360/telemost/ru/conferences/conference-create)

Порядок:
1. Войдите под учётной записью организации Яндекс 360, которой доступен API Телемоста.
2. Создайте OAuth-приложение на [oauth.yandex.ru](https://oauth.yandex.ru/).
3. В доступах приложения включите `telemost-api:conferences.create`. Для дополнительных операций чтения/изменения добавляйте только нужные scopes.
4. Скопируйте ClientID и получите новый OAuth-токен по официальной схеме Яндекса:

   `https://oauth.yandex.ru/authorize?response_type=token&client_id=ВАШ_CLIENT_ID`

5. Скопируйте токен из результата авторизации. Если токен не сохранили, получите новый повторно через OAuth.
6. Откройте корневой `.env` и заполните только серверные переменные:

```dotenv
YANDEX_TELEMOST_ENABLED=true
YANDEX_TELEMOST_OAUTH_TOKEN=НОВЫЙ_OAUTH_ТОКЕН
YANDEX_TELEMOST_API_URL=https://cloud-api.yandex.net/v1/telemost-api
YANDEX_TELEMOST_WAITING_ROOM_LEVEL=PUBLIC
```

7. Примените конфигурацию:

```powershell
docker compose config --quiet
docker compose up -d --force-recreate backend queue scheduler
docker compose exec backend php artisan config:clear
docker compose exec backend php artisan config:cache
docker compose restart queue scheduler
docker compose ps
```

Для проверки используйте отдельную тестовую встречу. Реальный вызов API создания создаёт настоящую конференцию; не выполняйте тест на рабочем расписании без согласования. После успешного API-ответа сервер должен получить настоящий `join_url`. HTTP 401 — токен не принят; 403 — учётной записи/приложению не хватает доступа; 429 — превышен лимит запросов. Не пытайтесь обходить CAPTCHA или MFA.

**Важно:** не вставляйте OAuth-токен в frontend, `VITE_*`, GitHub, issue, скриншот или чат. Не передавайте его в командной строке, где он останется в истории. Храните его только в защищённом серверном `.env`.

## 4. MAX: ключ бота уведомлений

MAX использует отдельный токен бота; он не связан с OAuth Яндекса и `APP_KEY`.

1. Создайте бота в официальном кабинете разработчика MAX и скопируйте выданный токен.
2. В корневом `.env` заполните:

```dotenv
MESSENGER=max
MAX_ENABLED=true
MAX_API_URL=https://platform-api2.max.ru
MAX_BOT_TOKEN=ТОКЕН_БОТА_MAX
MAX_BOT_LINK=ССЫЛКА_НА_БОТА
```

3. Если используются системные оповещения в чат администраторов, задайте `ADMIN_ALERT_CHAT_ID` согласно настройке бота/чата.
4. Пересоздайте backend и фоновые сервисы, как в разделе 3.

Тестируйте доставку отдельным сообщением/тестовым событием. Если бот не добавлен в нужный чат или пользователь не привязал чат в профиле, наличие токена само по себе не гарантирует доставку.

## 5. Что нельзя просто заменить в .env на работающем сервере

| Переменная | Почему нельзя менять вслепую |
|---|---|
| `APP_KEY` | Смена ключа может сделать недоступными ранее зашифрованные данные и сбросит действующие cookie/сессии. Планируйте ротацию отдельно после резервной копии и проверки используемых encrypted-полей. |
| `DB_PASSWORD` | Сначала меняется пароль MySQL-пользователя SQL-командой, затем синхронно обновляется `.env`; простая замена строки остановит подключение приложения к БД. |
| `DB_ROOT_PASSWORD` | Переменная Compose и пароль уже инициализированного MySQL — не одно и то же. Изменение только `.env` не меняет пароль существующего root-пользователя. |
| `REDIS_PASSWORD` | Пароль Redis и клиенты должны изменяться согласованно, иначе очередь/кэш потеряют соединение. |
| `YANDEX_TELEMOST_OAUTH_TOKEN` | Старый токен заменяется новым токеном с нужным scope; после этого нужно обновить config cache и перезапустить backend/queue/scheduler. |
| `MAX_BOT_TOKEN` | Новый токен выдаётся/перевыпускается в кабинете MAX; после замены нужно обновить конфигурацию и проверить тестовую доставку. |

Для production не запускайте повторно `START-BCS-WINDOWS.ps1` ради ротации: он не ротирует существующий `.env`, и это намеренная защита. Не выполняйте `docker compose down -v`, `migrate:fresh`, `db:wipe`, не удаляйте `docker/mysql/data` и Docker volumes.

## 6. Проверка после обновления

```powershell
docker compose config --quiet
docker compose ps
docker compose logs --since=15m --tail=150 backend queue scheduler
Invoke-RestMethod http://localhost/api/health
```

Если API отвечает 500, сначала проверьте backend logs. Не публикуйте строки с токенами, паролями, cookies или Authorization headers.
