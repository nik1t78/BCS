# Проверка релиза BCS на Windows

Проверка должна выполняться на компьютере, где установлен Docker Desktop и находятся реальные `.env` и данные проекта. В этой среде нельзя подтвердить работу Docker/MySQL, отправку уведомлений или создание конференции Яндекс Телемоста: для этого нужны запущенный Docker, действующие токены и доступ к сети.

## Безопасная диагностика

Из PowerShell в папке проекта выполните одной строкой:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ops\windows\Test-BCS-Release.ps1
```

Для проверки доступности контейнера бота (скрипт запустит опциональный профиль `bot`):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ops\windows\Test-BCS-Release.ps1
```

Для другого адреса сайта:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ops\windows\Test-BCS-Release.ps1 -BaseUrl http://10.48.4.235
```

Скрипт проверяет конфигурацию Compose, состояние Docker, MySQL, Redis, статус миграций Laravel, HTTP главной страницы и API, наличие настроенных секретов (не выводя их значения), а также наличие OAuth-настроек Яндекс Телемоста (без вывода секретов). Он не удаляет тома, не очищает базу и не выполняет миграции.

## Что нужно для настоящего end-to-end теста

- `.env` с уникальными `APP_KEY`, паролями MySQL/Redis и OAuth-токен Яндекс Телемоста.
- Действующий MAX Bot API token и `max_chat_id` тестового пользователя, если проверяется MAX.
- `YANDEX_TELEMOST_ENABLED=true` и действующий `YANDEX_TELEMOST_OAUTH_TOKEN`.
- Право OAuth-приложения `telemost-api:conferences.create`.
- Отдельная тестовая база и тестовый пользователь.

Проверка интеграции должна создать тестовую конференцию и проверить полученную ссылку. Полный тест MAX должен отправить тестовое сообщение в привязанный чат и подтвердить его получение. Не публикуйте `.env`, токены и пароли в диагностическом отчёте.
