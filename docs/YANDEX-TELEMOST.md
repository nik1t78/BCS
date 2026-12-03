# Интеграция BCS с Яндекс Телемостом

Яндекс Телемост — единственная платформа видеоконференций в BCS. Создание ссылок выполняется сервером через официальный REST API. Секреты не передаются в браузер и не хранятся в Git.

## Как работает

1. При создании ВКС backend ставит задачу в очередь, если Телемост настроен.
2. Очередь вызывает `POST https://cloud-api.yandex.net/v1/telemost-api/conferences`.
3. Полученные `id` и `join_url` сохраняются в карточке ВКС.
4. Если API недоступен или OAuth-токен не настроен, задача помечает ссылку как ошибочную и уведомляет администратора.
5. Администратор видит ВКС без ссылки во вкладке «Ссылки ВКС» и может создать ссылку повторно либо вставить готовую ссылку вручную.
6. Автопилот проверяет будущие встречи и ставит отсутствующие ссылки в очередь. За 48 часов до встречи отдельное уведомление напоминает администратору о незакрытых случаях.

## Доступ и OAuth

Официальная документация:
- [Доступ к API Телемоста](https://yandex.com/dev/telemost/doc/ru/access)
- [Создание видеовстречи](https://yandex.ru/dev/yandex-360/telemost/ru/conferences/conference-create)

В OAuth-приложении включите право `telemost-api:conferences.create`. Client ID используется для получения OAuth-токена. Для прямого запроса к API backend передаёт именно OAuth-токен в заголовке `Authorization: OAuth <token>`.

Client Secret и Redirect URI нужны только если выбранный OAuth-сценарий использует авторизационный код. Они не заменяют OAuth-токен при создании конференции. Не присылайте Client Secret или токены в чат и не добавляйте их в GitHub.

API создания конференций доступно для организаций Яндекс 360 для бизнеса и аккаунтов, которым разрешено создавать встречи.

## Настройка

В корневом файле `.env` рядом с `docker-compose.yml` заполните:

```dotenv
YANDEX_TELEMOST_ENABLED=true
YANDEX_TELEMOST_OAUTH_TOKEN=ВАШ_OAUTH_TOKEN
YANDEX_TELEMOST_WAITING_ROOM_LEVEL=PUBLIC
```

Токен хранится только в корневом `.env`, который не коммитится. После настройки:

```powershell
docker compose config --quiet
docker compose up -d --build frontend backend queue scheduler nginx
docker compose exec backend php artisan config:clear
docker compose exec backend php artisan config:cache
docker compose restart queue scheduler
```

Миграции для удаления старой интеграции не нужны. Существующие ссылки, встречи и Docker volumes сохраняются.

## Если ссылка не появилась

1. Откройте админку → «Ссылки ВКС».
2. Проверьте статус интеграции в «Статус системы».
3. Нажмите «Создать через Яндекс Телемост» либо вставьте ссылку вручную.
4. Проверьте очередь: `docker compose logs --tail=100 queue`.
5. Проверьте backend: `docker compose logs --tail=100 backend`.

Никакие фиктивные ссылки не генерируются.
