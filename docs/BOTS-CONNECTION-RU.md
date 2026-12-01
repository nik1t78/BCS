# Подключение ботов и видеосервисов BCS/VKS

Эта инструкция относится к репозиторию `nik1t78/BCS`, ветке `main`, Docker Compose и Windows PowerShell. Все секреты вводятся в **корневой файл** `.env` рядом с `docker-compose.yml`. Не размещайте токены и пароли в GitHub, исходном коде, скриншотах и сообщениях.

## 1. Что подключается

| Интеграция | Назначение | Что требуется |
|---|---|---|
| SaluteJazz Playwright-бот | Автоматически создаёт настоящую комнату ВКС и возвращает ссылку в карточку встречи | Корпоративная учётная запись SaluteJazz, пароль, внутренний секрет BCS |
| MAX Bot API | Отправляет сотрудникам уведомления о встречах и событиях | Зарегистрированный бот MAX, токен, chat_id каждого сотрудника |
| Яндекс Телемост API | Создаёт конференцию вместо SaluteJazz по выбору в форме ВКС | Яндекс 360 для бизнеса, OAuth-приложение и OAuth-токен |
| Собственная ссылка | Использует уже созданную внешнюю конференцию | HTTPS-ссылка на встречу |

**Важно:** MAX в текущем BCS используется для исходящих уведомлений. Приём команд и сообщений из MAX через webhook/long polling в приложение не включён. Для однократного получения chat_id ниже используется официальный тестовый метод `GET /updates`; это не production-поллинг. Яндекс Телемост — API-провайдер конференций, а не бот BCS.

## 2. Подготовить сервер

Откройте PowerShell:

```powershell
Set-Location 'D:\server\BCS'
git status --short
git switch main
git pull --ff-only origin main
docker compose version
docker compose ps
```

Перед обновлением действующего экземпляра убедитесь, что настроено резервное копирование. Скрипт Windows запускайте из корня проекта: он делает архив БД, проверяет архив и только затем запускает миграции. Не удаляйте volumes.

При первой установке **не копируйте `.env.example` вручную**. Запустите штатный скрипт — он создаст корневой `.env` с уникальными `APP_KEY`, DB- и Redis-паролями, соберёт контейнеры, создаст и проверит резервную копию БД и только после этого применит миграции:

```powershell
.\\START-BCS-WINDOWS.ps1
```

Если `.env` уже существует, скрипт **не перезаписывает его и не меняет пароли**. После первого запуска добавляйте/обновляйте только нужные строки через VS Code или Notepad++. Секреты ниже — placeholders, замените их своими значениями.

## 3. SaluteJazz — автоматическое создание ВКС

### Где получить доступ

Нужна рабочая корпоративная учётная запись SaluteJazz, которой разрешено создавать встречи. Используйте её рабочую почту и пароль. Если включены MFA/CAPTCHA, пройдите проверку штатным способом; обходить её нельзя.

### Что добавить в корневой `.env`

```dotenv
VKSBOT_EXPECTED=true
VKSBOT_AUTO=true
BOT_TOKENS=ВСТАВЬТЕ_ДЛИННЫЙ_СЛУЧАЙНЫЙ_СЕКРЕТ
SALUTEJAZZ_EMAIL=корпоративная_почта
SALUTEJAZZ_PASSWORD=пароль
SALUTEJAZZ_LOGIN_URL=
SALUTEJAZZ_AUTH_ALLOWED_HOSTS=salutejazz.ru
```

`BOT_TOKENS` — внутренний пароль связи Laravel с контейнером бота. Это **не** пароль SaluteJazz. Compose передаёт одно и то же значение backend и vks-bot. Не задавайте разные значения в контейнерах. Если секрет содержит символы, требующие экранирования для dotenv, используйте безопасный формат и проверьте `docker compose config` без публикации вывода с секретами.

Сгенерировать случайный секрет локально в PowerShell 5.1:

```powershell
$bytes = New-Object byte[] 48
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$BOT_TOKEN = [Convert]::ToBase64String($bytes)
$rng.Dispose()
$BOT_TOKEN
```

Скопируйте полученное значение в `BOT_TOKENS=` вручную и сохраните файл. Не отправляйте значение в чат.

### Запуск

```powershell
docker compose --profile bot up -d --build vks-bot
docker compose up -d --force-recreate backend queue scheduler
docker compose ps
docker compose logs --tail=150 vks-bot
docker compose exec backend php artisan queue:failed
```

Проверить, что секреты присутствуют, не выводя их значения:

```powershell
docker compose exec backend sh -lc 'printf "BOT_TOKEN=%s EXPECTED=%s AUTO=%s\n" "$([ -n "$BOT_TOKENS" ] && echo SET || echo MISSING)" "$VKSBOT_EXPECTED" "$VKSBOT_AUTO"'
docker compose exec vks-bot sh -lc 'printf "BOT_TOKEN=%s EMAIL=%s PASSWORD=%s\n" "$([ -n "$BOT_TOKENS" ] && echo SET || echo MISSING)" "$([ -n "$SALUTEJAZZ_EMAIL" ] && echo SET || echo MISSING)" "$([ -n "$SALUTEJAZZ_PASSWORD" ] && echo SET || echo MISSING)"'
docker compose exec vks-bot python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8090/health', timeout=5).read().decode())"
```

### Проверка реального создания

1. В приложении создайте тестовую встречу с ближайшим временем и выберите SaluteJazz.
2. Дождитесь выполнения фоновой задачи.
3. Откройте карточку встречи и убедитесь, что сохранена настоящая ссылка `https://salutejazz.ru/calls/...`.
4. Проверьте журнал администратора «Дневник ВКС-бота» и `docker compose logs --tail=200 vks-bot`.
5. Если ссылка не появилась, проверьте авторизацию и `docker compose logs --tail=200 queue`; не создавайте фиктивную ссылку вручную.

Бот сохраняет корпоративную сессию в Docker volume `salutejazz_profile`. Не удаляйте этот volume при обычном обновлении. Если сессия истекла, войдите повторно штатным способом. Для работы браузерного контейнера предусмотрен лимит памяти около 2 ГБ; учитывайте это при планировании ресурсов сервера.

## 4. MAX — уведомления сотрудникам

### Где получить токен

Создайте и подтвердите бота через платформу **MAX для бизнеса** → «Чат-боты» → выберите бота → «Настройки» → скопируйте токен. Возможность создания ботов MAX сейчас ограничена юридическими лицами, ИП и самозанятыми — резидентами РФ. Проверьте актуальные требования платформы.

Официальный API использует базовый адрес `https://platform-api2.max.ru` и заголовок `Authorization: <токен>` без `Bearer`. Передавать токен в URL-параметрах нельзя.

### Что добавить в корневой `.env`

```dotenv
MESSENGER=max
MAX_ENABLED=true
MAX_API_URL=https://platform-api2.max.ru
MAX_BOT_TOKEN=ТОКЕН_ВАШЕГО_MAX_БОТА
MAX_BOT_LINK=https://max.ru/ИМЯ_ВАШЕГО_БОТА
```

Перезапустите backend и обработчики очереди:

```powershell
docker compose up -d --force-recreate backend queue scheduler
docker compose exec backend php artisan config:clear
docker compose exec backend php artisan config:cache
```

### Привязать MAX каждому сотруднику

1. Сотрудник открывает свой профиль BCS → блок MAX → «Написать боту в MAX».
2. В MAX нажимает Start или отправляет `/start` этому боту.
3. Администратор/сотрудник получает свой `chat_id` способом ниже.
4. Сотрудник вставляет этот ID в поле привязки MAX в своём профиле и сохраняет.
5. В статусе профиля должно появиться «Привязан чат».

### Получить chat_id для первоначальной настройки

На сервере или доверенном рабочем ПК откройте PowerShell в папке проекта. Сначала сотрудник должен отправить боту `/start`. Затем выполните команду. Она читает токен из локального `.env`, запрашивает последние события и выводит только тип события, chat_id и имя отправителя:

```powershell
$tokenLine = Get-Content .env | Where-Object { $_ -match '^MAX_BOT_TOKEN=' } | Select-Object -First 1
if (-not $tokenLine) { throw 'MAX_BOT_TOKEN отсутствует в корневом .env' }
$token = ($tokenLine -replace '^MAX_BOT_TOKEN=', '').Trim().Trim('"').Trim("'")
if (-not $token) { throw 'MAX_BOT_TOKEN пуст' }
$headers = @{ Authorization = $token }
$updates = Invoke-RestMethod -Method Get -Uri 'https://platform-api2.max.ru/updates' -Headers $headers
$updates.updates | ForEach-Object { [pscustomobject]@{ Type=$_.update_type; ChatId=$_.chat_id; UserId=$_.user.user_id; Name=$_.user.first_name } } | Format-Table -AutoSize
```

Сопоставьте имя сотрудника и событие `bot_started`, затем используйте его `ChatId`. Метод `GET /updates` предназначен для разработки и тестирования, имеет ограничения по сроку хранения/частоте и не должен использоваться как постоянный обработчик production-событий. Если бот уже подписан на webhook, метод может быть недоступен. Не публикуйте полный JSON событий: там могут быть персональные данные.

### Проверить отправку

После привязки создайте тестовое уведомление (например, тестовую встречу или событие). Проверить настройки без вывода токена:

```powershell
docker compose exec backend sh -lc 'printf "MAX_ENABLED=%s TOKEN=%s API=%s\n" "$MAX_ENABLED" "$([ -n "$MAX_BOT_TOKEN" ] && echo SET || echo MISSING)" "$MAX_API_URL"'
docker compose logs --since=15m --tail=150 backend
docker compose logs --since=15m --tail=100 queue
```

Уведомления внутри BCS продолжают работать, даже если MAX не настроен; внешний канал не должен ломать основную работу приложения.

## 5. Яндекс Телемост — создание ВКС через OAuth API

### Требования и получение OAuth

API Яндекс Телемоста доступен пользователям Яндекс 360 для бизнеса с аккаунтами на домене организации. Для создания конференций нужно OAuth-приложение и право `telemost-api:conferences.create`.

1. Откройте [Яндекс OAuth](https://oauth.yandex.ru/client/new/) и создайте приложение для доступа к API.
2. В разрешениях приложения добавьте `telemost-api:conferences.create`.
3. Получите OAuth-токен по официальной инструкции [Доступ к API Телемоста](https://yandex.com/dev/telemost/doc/ru/access).
4. Сохраните токен в защищённом месте. Яндекс не показывает ранее выданный токен повторно; если потеряли — получите новый.

### Что добавить в корневой `.env`

```dotenv
YANDEX_TELEMOST_ENABLED=true
YANDEX_TELEMOST_OAUTH_TOKEN=ВАШ_OAUTH_ТОКЕН
YANDEX_TELEMOST_API_URL=https://cloud-api.yandex.net/v1/telemost-api
YANDEX_TELEMOST_WAITING_ROOM_LEVEL=PUBLIC
```

Допустимые уровни комнаты ожидания: `PUBLIC`, `ORGANIZATION`, `ADMINS`. Перезапустите Laravel:

```powershell
docker compose up -d --force-recreate backend queue scheduler
docker compose exec backend php artisan config:clear
docker compose exec backend php artisan config:cache
```

При создании ВКС в форме выберите «Яндекс Телемост». Проверьте, что карточка встречи получила настоящую ссылку `https://telemost.yandex.ru/...`. Ошибки 401 означают неверный/истёкший токен, 403 — отсутствие нужного OAuth scope или прав организации. Не отправляйте OAuth-токен в чат или GitHub.

## 6. Команды обновления и проверки проекта

Из корня `D:\server\BCS`:

```powershell
git switch main
git pull --ff-only origin main
docker compose ps
docker compose up -d --build
docker compose exec backend php artisan migrate:status
docker compose exec backend php artisan config:clear
docker compose exec backend php artisan config:cache
docker compose exec backend php artisan queue:failed
docker compose logs --tail=200 backend
docker compose logs --tail=200 queue
docker compose logs --tail=200 scheduler
docker compose logs --tail=200 nginx
```

После изменения только секретов/настроек достаточно пересоздать зависимые сервисы без пересборки:

```powershell
docker compose up -d --force-recreate backend queue scheduler
docker compose --profile bot up -d --force-recreate vks-bot
```

Проверка общей готовности:

```powershell
docker compose ps
docker stats --no-stream
docker compose exec backend php artisan about
docker compose exec backend php artisan queue:failed
docker compose exec backend php artisan schedule:list
```

Не используйте для обычного обновления `docker compose down -v`, `php artisan migrate:fresh`, `php artisan db:wipe`, `git reset --hard` или `git clean -fd`: они могут удалить данные, тома или локальные настройки.

## 7. Что ещё требует реальной приёмки

GitHub CI проверяет код, контейнеры и изолированные тестовые сценарии, но не может войти в корпоративный SaluteJazz под вашей учётной записью, получить ваш OAuth-токен, проверить реальный MAX-чат или перезагрузить ваш компьютер. После подключения проверьте:

- создание настоящей комнаты SaluteJazz и настоящей ссылки;
- создание настоящей встречи Яндекс Телемост;
- доставку MAX-уведомления каждому привязанному сотруднику;
- работу очереди и scheduler после перезапуска;
- резервную копию на отдельном диске/NAS и восстановление в отдельную тестовую БД;
- автозапуск Docker после перезагрузки целевого Windows-хоста.

В прошлых сообщениях в чат передавались данные доступа SaluteJazz. Для безопасности смените тот пароль и используйте новый только в локальном `.env`.

## Официальная документация

- [MAX Bot API — обзор и авторизация](https://dev.max.ru/docs-api/)
- [MAX Bot API — отправка сообщений](https://dev.max.ru/docs-api/methods/POST/messages)
- [MAX Bot API — Long Polling для тестового получения chat_id](https://dev.max.ru/docs-api/methods/GET/updates)
- [Яндекс Телемост — доступ к API](https://yandex.com/dev/telemost/doc/ru/access)
- [Яндекс Телемост — создание видеовстречи](https://yandex.ru/dev/yandex-360/telemost/ru/conferences/conference-create)
