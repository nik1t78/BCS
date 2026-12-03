# Автопилот ссылок Яндекс Телемоста

Команда `vks:autopilot` запускается Laravel Scheduler раз в минуту.

## Поведение

- Автоматически ставит в очередь будущие встречи со статусом `scheduled`, у которых нет ссылки.
- Не отправляет в очередь встречи с прошедшей датой или временем.
- Не изменяет и не удаляет уже сохранённые ссылки.
- Перед запуском проверяет, что интеграция Яндекс Телемоста включена и OAuth-токен задан.
- Использует cache lock для защиты от повторной постановки одной встречи.
- Ограничивает число задач за одну итерацию.

## Настройка

В корневом `.env`:

```dotenv
YANDEX_TELEMOST_ENABLED=true
YANDEX_TELEMOST_AUTOPILOT_BATCH=50
```

Допустимый диапазон batch: 1–200. После изменения пересоздайте PHP-контейнеры без удаления volumes:

```powershell
docker compose up -d --force-recreate backend queue scheduler
docker compose exec backend php artisan config:clear
docker compose exec backend php artisan config:cache
```

## Диагностика

```powershell
docker compose logs --tail=100 scheduler
docker compose logs --tail=100 queue
docker compose exec backend php artisan queue:failed
docker compose exec backend php artisan vks:autopilot
```

Если очередь не может создать конференцию, проверьте OAuth-токен, права приложения и журнал Laravel. Синтетические ссылки не создаются.
