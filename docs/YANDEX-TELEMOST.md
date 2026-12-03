# Интеграция BCS с Яндекс Телемостом

## Как работает

BCS создаёт конференцию через официальный endpoint
`POST https://cloud-api.yandex.net/v1/telemost-api/conferences`.
Из ответа сохраняются `id` и `join_url`. Секреты остаются только на сервере.

Если текущий SaluteJazz-бот не смог создать комнату, BCS сможет использовать
Яндекс Телемост как резервный провайдер (при включённой настройке и действующем OAuth-токене).
Если оба провайдера не сработали, встреча остаётся без ссылки и должна быть видна администратору.

## Настройка Яндекса

1. Создайте OAuth-приложение и включите право `telemost-api:conferences.create`.
2. Для чтения/изменения встреч при необходимости добавьте `telemost-api:conferences.read` и `telemost-api:conferences.update`.
3. Получите OAuth-токен по официальной инструкции Яндекса и сохраните его как `YANDEX_TELEMOST_OAUTH_TOKEN`.
4. API Телемоста доступен организациям Яндекс 360 для бизнеса с аккаунтами на домене организации.

Важно: для REST API создания конференции используется OAuth-токен в заголовке
`Authorization: OAuth <token>`. Client ID применяется при получении токена.
Client Secret и Redirect URI сами по себе не заменяют OAuth-токен для вызова
endpoint создания конференции. Не публикуйте секреты в GitHub, сообщениях,
логах или React-коде.

## Переменные окружения корневого .env (рядом с docker-compose.yml)

```dotenv
YANDEX_TELEMOST_ENABLED=true
YANDEX_TELEMOST_OAUTH_TOKEN=
YANDEX_TELEMOST_WAITING_ROOM_LEVEL=PUBLIC
```

Перезапуск после заполнения backend/.env:

```powershell
docker compose config --quiet
docker compose up -d --build frontend backend queue scheduler nginx
docker compose exec backend php artisan migrate --force
docker compose exec backend php artisan config:clear
docker compose exec backend php artisan config:cache
docker compose exec backend php artisan vks:notify-missing-links
```

Не запускайте миграции с удалением таблиц или очисткой томов. Миграция добавляет
только nullable-поля и не удаляет существующие ссылки/данные.
