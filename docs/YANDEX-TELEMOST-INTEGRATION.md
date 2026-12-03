# Единственная платформа ВКС — Яндекс Телемост

BCS создаёт новые конференции только через официальный REST API Яндекс Телемоста. SaluteJazz/Сбер Джаз, браузерный бот, ручной выбор другого провайдера и локальная генерация фиктивных ссылок удалены из рабочего сценария.

## Требования

- Рабочая учётная запись Яндекс 360 для бизнеса, которой разрешено создавать встречи.
- OAuth-приложение с правом `telemost-api:conferences.create`.
- OAuth-токен хранится только в корневом серверном `.env`; он не передаётся во frontend и не возвращается API.
- Docker Compose с сервисами backend, queue и scheduler.

Официальные материалы:
- [Доступ к API Яндекс Телемоста](https://yandex.com/dev/telemost/doc/ru/access)
- [Создание видеовстречи](https://yandex.ru/dev/yandex-360/telemost/ru/conferences/conference-create)
- [Яндекс OAuth](https://oauth.yandex.ru/)

## Настройка

Откройте корневой файл `.env` рядом с `docker-compose.yml` и добавьте:

```dotenv
YANDEX_TELEMOST_ENABLED=true
YANDEX_TELEMOST_OAUTH_TOKEN=ВАШ_ТОКЕН
YANDEX_TELEMOST_API_URL=https://cloud-api.yandex.net/v1/telemost-api
YANDEX_TELEMOST_WAITING_ROOM_LEVEL=PUBLIC
YANDEX_TELEMOST_AUTOPILOT_BATCH=50
```

Допустимые значения уровня комнаты ожидания: `PUBLIC`, `ORGANIZATION`, `ADMINS`. Токен не помещайте в GitHub, frontend, скриншоты или сообщения.

Примените настройки без удаления томов:

```powershell
docker compose config --quiet
docker compose up -d --force-recreate backend queue scheduler
docker compose exec backend php artisan config:clear
docker compose exec backend php artisan config:cache
```

## Как создаётся конференция

1. Пользователь создаёт встречу; в форме отображается только Яндекс Телемост.
2. Backend проверяет включение интеграции и наличие OAuth-токена.
3. Laravel ставит `CreateVksLinkJob` в очередь `vks`.
4. Worker вызывает `POST /conferences` API Яндекса.
5. Полученные `join_url` и внешний ID сохраняются в записи встречи.
6. При ошибке ссылка не подделывается: статус становится failed, ошибка попадает в журнал и администратор получает уведомление.

Автопилот `vks:autopilot` ставит в очередь только встречи на дату ровно через два календарных дня. Планировщик запускает его каждую минуту; повторная постановка защищена блокировкой очереди. В админ-панели есть вкладка «Ссылки Телемост»: она показывает все будущие встречи без ссылки. Администратор может открыть карточку встречи и вручную вставить официальный HTTPS URL `telemost.yandex.ru`. Ссылка проверяется backend при сохранении. Автопилот не переписывает и не удаляет уже сохранённые ссылки.

## Обновление после удаления прежней интеграции

Новая миграция меняет провайдера только у записей без ссылки и задаёт Яндекс Телемост как значение по умолчанию. Существующие встречи с уже сохранёнными ссылками не удаляются и не переписываются. Исторические значения ссылок остаются в БД без удаления, но интерфейс больше не показывает и не открывает ссылки других платформ. Новые и редактируемые ссылки принимаются только с HTTPS-хоста `telemost.yandex.ru`.

## Диагностика

```powershell
docker compose ps
docker compose logs --since=15m --tail=150 backend queue scheduler
docker compose exec backend php artisan queue:failed
docker compose exec backend php artisan vks:autopilot
```

HTTP 401 означает, что Яндекс не принял OAuth-токен. Проверьте срок действия, владельца токена и права приложения. HTTP 403 означает отсутствие доступа/прав или лицензии. Токен не отправляйте в чат — замените его локально в `.env`.
