# Проверка релиза BCS на Windows

Проверка выполняется на компьютере с Docker Desktop, локальным `.env` и рабочими данными проекта. Не публикуйте секреты.

## Безопасная диагностика

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ops\windows\Test-BCS-Release.ps1
```

Для другого адреса сайта:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ops\windows\Test-BCS-Release.ps1 -BaseUrl http://10.48.4.235
```

Скрипт проверяет Compose, Docker, MySQL, Redis, миграции, HTTP и API. Он не удаляет тома, не очищает базу и не выполняет миграции.

## Настройки Яндекс Телемоста

В корневом `.env` должны быть заданы `YANDEX_TELEMOST_ENABLED=true` и OAuth-токен с правом `telemost-api:conferences.create`. Проверять наличие токена можно только без вывода самого значения.

```powershell
docker compose exec backend sh -lc 'printf "YANDEX_TELEMOST_ENABLED=%s TOKEN=%s\n" "$YANDEX_TELEMOST_ENABLED" "$([ -n "$YANDEX_TELEMOST_OAUTH_TOKEN" ] && echo SET || echo MISSING)"'
docker compose logs --since=15m --tail=150 backend queue scheduler
docker compose exec backend php artisan queue:failed
```

## Настоящий end-to-end тест

- [ ] Использовать тестовую учётную запись Яндекс 360 и отдельную тестовую встречу.
- [ ] Создать конференцию из интерфейса BCS.
- [ ] Убедиться, что API вернул реальный `join_url`, а ссылка и внешний ID сохранены у нужной встречи.
- [ ] Открыть ссылку в браузере и проверить подключение.
- [ ] Проверить понятную ошибку при отсутствующем/отозванном OAuth-токене.
- [ ] Проверить очередь после перезапуска Docker.
- [ ] Убедиться, что старые встречи и их ссылки остались на месте.

MAX проверяется отдельно как канал исходящих уведомлений. Не присылайте токены и пароли в чат.
