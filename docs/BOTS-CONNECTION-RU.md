# Подключение интеграций BCS/VKS

Новые конференции BCS создаёт только через **Яндекс Телемост**. Браузерного бота SaluteJazz/Сбер Джаз в проекте больше нет. MAX остаётся отдельной интеграцией для исходящих уведомлений и не является платформой видеоконференций.

## 1. Яндекс Телемост

Подробная инструкция: [YANDEX-TELEMOST-INTEGRATION.md](YANDEX-TELEMOST-INTEGRATION.md).

Краткая настройка в корневом `.env`:

```dotenv
YANDEX_TELEMOST_ENABLED=true
YANDEX_TELEMOST_OAUTH_TOKEN=ВАШ_OAUTH_ТОКЕН
YANDEX_TELEMOST_API_URL=https://cloud-api.yandex.net/v1/telemost-api
YANDEX_TELEMOST_WAITING_ROOM_LEVEL=PUBLIC
YANDEX_TELEMOST_AUTOPILOT_BATCH=50
```

Нужен OAuth-доступ с правом `telemost-api:conferences.create`. Секрет хранится только на сервере.

После изменения:

```powershell
docker compose config --quiet
docker compose up -d --force-recreate backend queue scheduler
docker compose exec backend php artisan config:clear
docker compose exec backend php artisan config:cache
```

## 2. MAX — уведомления

MAX используется отдельно от видеосвязи для исходящих уведомлений о встречах и событиях. Для него нужны токен MAX Bot API, идентификатор чата и настройки `MESSENGER`, `MAX_ENABLED`, `MAX_BOT_TOKEN`, `MAX_BOT_LINK`, `ADMIN_ALERT_CHAT_ID`. Приём команд из MAX в BCS не включён.

## 3. Проверка

```powershell
docker compose ps
docker compose logs --since=15m --tail=150 backend queue scheduler
docker compose exec backend php artisan queue:failed
docker compose exec backend php artisan vks:autopilot
```

HTTP 401 от Яндекса — неверный, истёкший или отозванный OAuth-токен. HTTP 403 — проверьте scope, лицензию и права аккаунта. Не отправляйте токены, пароли и содержимое `.env` в чат или GitHub.

Существующие встречи и ссылки не удаляются при переходе на Яндекс Телемост. Новые конференции через прежнюю платформу не создаются.
