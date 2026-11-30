# Авторизация ВКС-бота SaluteJazz

Бот использует Playwright и выполняет вход только если форма авторизации обнаружена или задан `SALUTEJAZZ_LOGIN_URL`.

## Настройка

В локальном корневом `.env` (не в GitHub) задайте:

```dotenv
BOT_TOKENS=<длинный случайный секрет>
VKSBOT_EXPECTED=true
VKSBOT_AUTO=true
SALUTEJAZZ_EMAIL=<рабочая почта>
SALUTEJAZZ_PASSWORD=<пароль>
SALUTEJAZZ_LOGIN_URL=
SALUTEJAZZ_AUTH_ALLOWED_HOSTS=salutejazz.ru
```

Если платформа использует корпоративный SSO на отдельном домене, сначала проверьте домен вручную, затем добавьте его в `SALUTEJAZZ_AUTH_ALLOWED_HOSTS` через запятую. Не добавляйте широкие домены вроде `com` или `ru`. `SALUTEJAZZ_LOGIN_URL` должен быть HTTPS-адресом на одном из явно разрешённых доменов; HTTP, нестандартные порты и URL со встроенными логином/паролем бот отклоняет до перехода на страницу. При изменении формы можно настроить CSS-селекторы через `SALUTEJAZZ_EMAIL_SELECTOR`, `SALUTEJAZZ_PASSWORD_SELECTOR` и `SALUTEJAZZ_SUBMIT_SELECTOR`.

## Запуск

```powershell
docker compose --profile bot up -d --build vks-bot
docker compose ps vks-bot
docker compose logs --tail=100 vks-bot
```

Бот доступен backend внутри Docker-сети как `http://vks-bot:8090`; наружу порт не публикуется. В Laravel должны быть заданы `VKSBOT_EXPECTED=true`, `VKSBOT_AUTO=true` и тот же `BOT_TOKENS`.

## Проверка

```powershell
docker compose exec backend php artisan bot:monitor
docker compose logs --tail=200 vks-bot
```

Для фактической проверки создания конференции выполните тестовое создание из интерфейса и убедитесь, что ответ содержит реальный URL `https://salutejazz.ru/calls/...`. Успешный HTTP healthcheck подтверждает только доступность процесса, а не успешный вход на сайт.

## Ограничения безопасности

- Не отправляйте пароль в чат, issue или Pull Request и не добавляйте его в Git.
- Бот передаёт секреты только в поля формы на разрешённых доменах; домен внешнего SSO должен быть явно добавлен администратором.
- CAPTCHA, MFA и ручное подтверждение входа не обходятся. Если провайдер их требует, завершите подтверждение штатным способом и согласуйте безопасный способ хранения авторизованной сессии.
- При неудачном входе бот возвращает явную ошибку, а не создаёт фиктивную ссылку.
- Реальная авторизация и создание встречи требуют локальных корпоративных учётных данных и проверки на стороне организации; CI не может проверить ваш аккаунт.
