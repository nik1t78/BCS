# Серверный браузерный агент SaluteJazz для BCS

BCS, Laravel и браузерный бот запускаются на одном сервере одним Docker Compose. Фронтенд обращается только к Laravel API; Laravel проксирует команды к контейнеру `salutejazz-bot:4179` по внутренней Docker-сети. Порт агента 4179 не публикуется на хосте и не доступен из браузера пользователя.

## Секрет и запуск

В корневом `.env` рядом с `docker-compose.yml` должен быть задан `BOT_TOKEN` — случайная строка не короче 24 символов (рекомендуется 64 hex-символа). Не коммитьте `.env` и не вводите токен в браузерную админку.

PowerShell, из каталога проекта:

```powershell
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$token = ([BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
if (Select-String -Path .env -Pattern '^BOT_TOKEN=' -Quiet) {
  (Get-Content .env) -replace '^BOT_TOKEN=.*$', "BOT_TOKEN=$token" | Set-Content -Encoding utf8 .env
} else {
  Add-Content -Encoding utf8 .env "BOT_TOKEN=$token"
}
docker compose config --quiet
docker compose up -d --build salutejazz-bot backend frontend
docker compose run --rm backend-assets
docker compose up -d nginx queue scheduler
docker compose ps
```

Не удаляй существующий `.env`, каталог `docker/mysql/data` и Docker volumes. Не используй `docker compose down -v`.

## Первый вход в SaluteJazz

Браузер запускается внутри контейнера в виртуальном дисплее. Для ручного входа администратор открывает SSH-туннель к loopback-порту сервера:

```powershell
ssh -L 6080:127.0.0.1:6080 USER@SERVER
```

Затем открой `http://127.0.0.1:6080/vnc.html`, нажми Connect и выполни вход в существующий аккаунт SaluteJazz вручную. CAPTCHA, SMS и MFA не обходятся. Профиль сохраняется в named volume `salutejazz_profile`.

Порт 6080 привязан только к `127.0.0.1` хоста. Порт 4179 доступен только контейнерам сети `vks-network`. Не открывай VNC в интернет.

## Обучение

1. В BCS открой **Админ-панель → Бот ВКС**.
2. Нажми **Открыть SaluteJazz** и проверь ручной вход в удалённом окне.
3. Нажми **Начать обучение**.
4. Перейди на экран реквизитов встречи с полями **Код видеовстречи**, **Пароль**, **Адрес видеовстречи**.
5. Нажми **Скопировать приложение** (или копирование приглашения/ссылки).
6. Вернись в BCS и нажми **Завершить и сохранить обучение**.

Для этого сценария не нужны поля `date`, `start_time`, `end_time`. Значения пароля, кода и содержимое полей не записываются в workflow. Старые fill-шаги не воспроизводятся.

## Создание ссылки

Выбери встречу BCS без ссылки и нажми **Создать ссылку ботом и сохранить в BCS**. Бот повторит обученные переходы и копирование; BCS сохранит полученный адрес. Сначала проверь работу на отдельной тестовой встрече.

## Диагностика

```powershell
docker compose ps
docker compose logs --tail 100 salutejazz-bot
docker compose logs --tail 100 backend
docker compose exec backend php artisan route:list --path=admin/bot-agent
docker compose exec salutejazz-bot node --check /app/src/server.js
```

Профиль браузера и workflow хранятся в named volume `salutejazz_profile`. Не удаляй volume при обновлении.

## Ограничения

SaluteJazz может менять интерфейс и селекторы. Реальное создание ссылки требует проверки на тестовой встрече после входа. Бот не создаёт учётную запись и не обходит проверки безопасности поставщика.
