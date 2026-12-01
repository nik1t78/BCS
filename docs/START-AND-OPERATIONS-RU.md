# BCS — подробная инструкция по запуску и эксплуатации

> Актуальная каноническая ветка проекта — main. Все изменения в неё попадают через проверяемые pull request. Перед обновлением локальной копии проверьте git status --short и актуальный статус GitHub Actions для последнего коммита main. Успешный CI подтверждает проверки кода и изолированного Docker-стека, но не означает, что версия уже развернута и проверена на целевом production-сервере.

## 1. Что потребуется

Для запуска рекомендуемый вариант — Docker Compose.

- Windows 10/11: Docker Desktop с включённым Linux engine и Docker Compose v2.
- Git for Windows — чтобы получить нужную ветку.
- Не требуется устанавливать на Windows PHP, Composer, MySQL, Redis, Node.js или Python: они запускаются в контейнерах.
- Для разработки фронтенда отдельно понадобится Node.js 20+; для разработки backend без Docker — PHP 8.4 и Composer.

Перед запуском убедитесь, что Docker Desktop запущен и команда `docker compose version` работает.

## 2. Получить именно эту версию проекта

### Новая папка

Откройте PowerShell:

```powershell
cd D:\server
git clone --branch main --single-branch https://github.com/nik1t78/BCS.git BCS
cd D:\server\BCS
```

Если GitHub попросит авторизацию, используйте разрешённый для этого репозитория способ входа. Не вставляйте токены в команды и не сохраняйте их в документации.

### Проект уже находится в D:\server\BCS

Сначала проверьте локальные изменения:

```powershell
cd D:\server\BCS
git status --short
```

Если команда что-либо вывела, не переключайте ветку и не выполняйте `reset`, `clean` или принудительный checkout: сначала сохраните свои изменения. Если вывод пустой:

```powershell
git fetch origin
git switch --track -c main origin/main
```

Если ветка уже существует локально:

```powershell
git switch main
git pull --ff-only origin main
```

## 3. Первый запуск на чистой локальной машине

В корне проекта выполните:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\START-BCS-WINDOWS.ps1
```

Скрипт:
1. Создаёт корневой `.env`, только если его ещё нет.
2. Генерирует уникальные `APP_KEY`, пароль БД, root-пароль MySQL и пароль Redis.
3. Проверяет Docker Engine и Compose.
4. Собирает и запускает контейнеры.
5. Копирует публичные файлы Laravel в volume для Nginx.
6. Создаёт резервную копию БД, проверяет архив и SHA-256; если создание или проверка не удались, скрипт останавливается до миграций.
7. Выполняет `php artisan migrate --force` и создаёт storage-ссылку.
8. Запускает VKS-бот только если он явно включён и заполнены токен и локальные учётные данные SaluteJazz.

Первый запуск занимает больше времени, потому что Docker скачивает базовые образы и собирает приложение.

### Создать первого администратора

**На новой production-базе** сначала убедитесь, что приложение подключено к правильной БД и есть проверенная резервная копия. Если в базе ещё нет администратора, создайте его интерактивно:

```powershell
docker compose exec backend php artisan vks:admin-bootstrap
```

Команда запросит имя, уникальный логин и пароль длиной не менее 16 символов. Пароль вводится скрыто; команда не сбрасывает существующие учётные записи и откажется работать, если администратор уже есть. Подробности: [безопасное создание первого администратора](PRODUCTION-ADMIN-BOOTSTRAP-RU.md).

**Демо-сидер разрешён только для чистой development/test базы:**

```powershell
docker compose exec backend php artisan db:seed --class=VksDatabaseSeeder --force
```

Он создаёт тестовые учётные записи; список приведён в [DOCS.md, раздел 4](../DOCS.md#4-демо-доступы-и-тестовые-данные). Сразу смените демонстрационные пароли. **Не запускайте демо-сидер и vks:reset-passwords в production.** Не используйте migrate:fresh, db:wipe и не удаляйте Docker volumes для восстановления доступа.

**Важно:** скрипт запуска выполняет миграции только после создания и проверки резервной копии в Docker volume `db_backups`. Если backup/verify завершились ошибкой, миграции не запускаются. Для новой локальной/тестовой установки это ожидаемо. На действующем сервере дополнительно проверьте план миграций и согласуйте применение схемы. Резервная копия внутри того же компьютера не защищает от физической поломки диска: настройте копирование на отдельный диск/NAS. Существующий корневой .env скрипт не перезаписывает.

## 4. Настроить адрес сайта

Откройте корневой файл `.env` в редакторе. Это файл рядом с `docker-compose.yml`, а не `backend/.env`.

Главные параметры:

| Переменная | Назначение |
|---|---|
| `SITE_IP` | IP компьютера/сервера, по которому пользователи открывают сайт; влияет на `APP_URL` |
| `LISTEN_IP` | `0.0.0.0` — доступ из сети; `127.0.0.1` — только локально |
| `APP_KEY` | Ключ Laravel; должен быть заполнен и иметь формат `base64:...` |
| `DB_PASSWORD` | Пароль пользователя MySQL |
| `DB_ROOT_PASSWORD` | Отдельный пароль root MySQL |
| `REDIS_PASSWORD` | Отдельный пароль Redis |
| `TZ`, `APP_TIMEZONE` | Часовой пояс; стандарт проекта — `Europe/Moscow` |
| `BOT_TOKENS` | Токены учётных записей VKS-бота; секрет, не публиковать |
| `VKSBOT_EXPECTED` | Включает ожидание отдельного контейнера VKS-бота |
| `MESSENGER`, `MAX_ENABLED`, `MAX_BOT_TOKEN` | Настройки внешних уведомлений MAX |

Чтобы узнать IPv4-адрес Windows, выполните `ipconfig` и найдите IPv4-адрес активного Ethernet/Wi-Fi адаптера. Запишите его в `SITE_IP`. Для локального доступа с самого компьютера можно использовать `localhost`; для коллег в локальной сети укажите LAN IP компьютера.

Не отправляйте никому содержимое `.env`. Не коммитьте его в Git.

После изменения адреса или параметров окружения проверьте конфигурацию и пересоздайте сервисы:

```powershell
docker compose config --quiet
docker compose up -d
```

Если менялись параметры сборки или исходный код, используйте процедуру обновления ниже с `--build`.

## 5. Открыть сайт

- На компьютере, где запущен Docker: [http://localhost/](http://localhost/)
- С другого компьютера в локальной сети: `http://IP-АДРЕС-СЕРВЕРА/`, например `http://10.0.0.25/`.

Nginx публикует TCP-порт 80. Если он занят IIS, Apache или другим приложением, сначала выясните, кто его использует; не меняйте порт наугад.

Для доступа из локальной сети в Windows Firewall (PowerShell от имени администратора):

```powershell
New-NetFirewallRule -DisplayName "BCS web HTTP" -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow
```

Для публикации в интернете настройте отдельный reverse proxy с HTTPS. Не выставляйте MySQL и Redis в интернет: в Compose они доступны только во внутренней Docker-сети.

## 6. Проверить, что всё запущено

```powershell
docker compose ps
docker compose logs --tail=100 nginx backend mysql redis queue scheduler
```

Проверка API:

```powershell
Invoke-RestMethod http://localhost/api/health
```

Ожидаемый ответ содержит `status: ok`.

Основные сервисы:

| Сервис | Назначение |
|---|---|
| `nginx` | Входная точка сайта, порт 80, раздача frontend и проксирование API |
| `frontend` | Одноразовая сборка React/Vite в volume; контейнер может завершиться с кодом 0 — это нормально |
| `backend` | Laravel API и PHP-FPM |
| `mysql` | Основная база данных; данные хранятся в `./docker/mysql/data` |
| `redis` | Внутренний Redis |
| `queue` | Фоновые задания, уведомления и создание ссылок |
| `scheduler` | Планировщик Laravel, запускает расписание задач раз в минуту |
| `vks-bot` | Необязательный браузерный бот, включается отдельным профилем |

## 7. Обновить уже работающую локальную копию

Перед обновлением убедитесь, что нет незакоммиченных пользовательских изменений:

```powershell
git status --short
```

Если рабочее дерево не чистое, сначала сохраните свои изменения отдельно. Не используйте reset --hard, clean -fd или принудительное переключение ветки. Для чистой копии обновите каноническую ветку:

```powershell
git fetch origin
git switch main
git pull --ff-only origin main
docker compose config --quiet
```

Перед применением миграций создайте резервную копию. Затем пересоберите сервисы и frontend assets:

```powershell
docker compose up -d --build
docker compose run --rm --no-deps backend-assets
docker compose exec backend php artisan migrate:status
```

Если в обновлении есть новые миграции и они проверены для вашей версии БД, примените их:

```powershell
docker compose exec backend php artisan migrate --force
docker compose restart queue scheduler
docker compose ps
```

Не запускайте миграции вслепую на production и не удаляйте строки из таблицы migrations. Не используйте docker compose down -v: это удаляет volumes. Не удаляйте docker/mysql/data, .env или тома backend_storage, db_backups, salutejazz_profile.

После обновления браузер может показывать старые файлы из кеша: выполните жёсткое обновление страницы Ctrl+F5.

## 8. Остановить и снова запустить

Остановить контейнеры, сохранив данные:

```powershell
docker compose stop
```

Запустить снова:

```powershell
docker compose start
```

Перезапустить отдельный сервис:

```powershell
docker compose restart backend
docker compose restart queue scheduler
```

**Никогда не используйте `docker compose down -v` для обычной остановки или обновления.** Флаг `-v` удаляет именованные тома и может уничтожить данные приложения. Не удаляйте `docker/mysql/data`.

## 9. Резервная копия

Перед обновлениями и изменениями БД создавайте резервную копию:

```powershell
docker compose exec backend php artisan db:backup --keep=14
```

Ежедневные архивы создаются планировщиком в 02:30, дополнительные недельные — в воскресенье в 04:00. Они хранятся в отдельном Docker volume db_backups, который переживает пересоздание контейнеров и основного storage volume. Это всё ещё тот же физический диск/сервер, а не off-site копия.

Чтобы включить копирование на отдельный диск или NAS:

1. Заполните ops/windows/backup-destination.txt отдельным путём, например E:\BCS-Backups или \\NAS\Backups\BCS. Файл пустой по умолчанию.
2. Убедитесь, что Windows-учётная запись, под которой работает задача планировщика, имеет права записи в этот каталог.
3. Выполните ops/windows/Copy-BCS-Backups.ps1 вручную и проверьте ops/logs/backup-copy.log.
4. Установите задачи автозапуска через ops/windows/Install-Autostart.ps1. Копирование запускается ежедневно в 04:15; хранятся последние 30 дней проверенных копий.

Если путь назначения не задан или диск/NAS недоступен, копирование завершится ошибкой и запишет её в лог. Не считайте off-site backup настроенным, пока вручную не проверили появление архива на отдельном носителе.

Проверка архива:

```powershell
docker compose exec backend sh -lc 'ls -lh storage/app/backups'
docker compose exec backend php artisan db:backup:verify backup-YYYY-MM-DD_HH-mm-ss.sql.gz
```

Проверку восстановления выполняйте только в отдельную тестовую БД. Никогда не восстанавливайте архив поверх production-базы для проверки.

## 10. Необязательный VKS-бот SaluteJazz

Бот использует Playwright и корпоративную авторизацию SaluteJazz; Chromium-профиль и SSO cookies сохраняются в отдельном Docker volume. Старый Selenium-движок удалён. Реальное создание конференции требует действующей корпоративной учётной записи.

В корневом .env задайте локально:

```dotenv
VKSBOT_EXPECTED=true
VKSBOT_AUTO=true
BOT_TOKENS=уникальный_длинный_секрет
SALUTEJAZZ_EMAIL=корпоративная_почта
SALUTEJAZZ_PASSWORD=пароль_учётной_записи
```

Не передавайте секреты в чат, GitHub, скриншоты или логи. Затем запустите контейнер:

```powershell
docker compose --profile bot up -d --build vks-bot
docker compose ps vks-bot
docker compose logs --tail=100 vks-bot
```

Проверяйте /health и журнал бота в админке. Если SaluteJazz запросит MFA/CAPTCHA, подтвердите её штатным способом вручную; обходить дополнительные проверки нельзя. Если корпоративные данные не настроены, бот не создаёт фиктивную ссылку: встреча остаётся без реальной ссылки и получает ошибку.

## 11. Яндекс Телемост

Интеграция создаёт ссылку через официальный REST API. Для OAuth-приложения требуется право `telemost-api:conferences.create`; токен передаётся серверу через корневой `.env` и не должен попадать в браузер или Git. По документации Яндекса обычную публичную встречу может создавать и пользователь с личным Яндекс ID; доступ только для домена организации, трансляции и другие корпоративные возможности зависят от прав аккаунта и тарифа Яндекс 360 для бизнеса.

В корневом `.env` задайте:

```dotenv
YANDEX_TELEMOST_ENABLED=true
YANDEX_TELEMOST_OAUTH_TOKEN=ВАШ_OAUTH_ТОКЕН
YANDEX_TELEMOST_API_URL=https://cloud-api.yandex.net/v1/telemost-api
YANDEX_TELEMOST_WAITING_ROOM_LEVEL=PUBLIC
```

В интерфейсе создания ВКС выберите «Яндекс Телемост». После изменения конфигурации пересоздайте backend и фоновые службы, затем очистите кеш конфигурации:

```powershell
docker compose up -d --build backend queue scheduler
docker compose exec backend php artisan config:clear
```

Сначала проверьте интеграцию на тестовой встрече. Реальное создание ссылки невозможно подтвердить без действующего OAuth-токена и аккаунта, которому разрешён выбранный режим доступа. Официальные инструкции: [доступ к API](https://yandex.com/dev/telemost/doc/ru/access) и [создание видеовстречи](https://yandex.ru/dev/yandex-360/telemost/ru/conferences/conference-create).

## 12. MAX-уведомления

В корневом `.env` настройте `MESSENGER=max`, `MAX_ENABLED=true`, `MAX_API_URL=https://platform-api2.max.ru`, `MAX_BOT_TOKEN` и `MAX_BOT_LINK` согласно настройкам вашего MAX-бота. Актуальный Bot API использует `POST /messages?chat_id=...` и заголовок `Authorization: <токен>` без `Bearer`. Старые адреса `https://maxapi.ru/v1` и `https://platform-api.max.ru` замените на `https://platform-api2.max.ru`. После изменения:

```powershell
docker compose restart backend queue scheduler
```

Каждый сотрудник должен самостоятельно привязать чат с ботом в профиле приложения. Без MAX in-app уведомления продолжают работать.

## 13. Режим разработки без Docker (для разработчиков)

Это отдельный режим, не рекомендуемый для обычного запуска на сервере.

Frontend, терминал 1 (Node.js 20+):

```powershell
npm ci
npm run dev
```

Откройте второй терминал. Backend требует PHP 8.4, Composer, настроенную MySQL и Redis/queue либо корректно выбранные локальные драйверы. В `backend/.env` должны быть заданы параметры локальной БД (например, `DB_HOST=127.0.0.1`), а не Docker-имя `mysql`.

```powershell
cd backend
composer install
Copy-Item .env.example .env
php artisan key:generate
php artisan migrate
php artisan serve --host=127.0.0.1 --port=8000
```

Vite проксирует запросы `/api` на `http://localhost:8000`. Фронтенд будет доступен по адресу `http://localhost:5173`. Не используйте эту конфигурацию для production.

Проверки frontend:

```powershell
npm run lint
npm run typecheck
npm run build
```

## 14. Частые ошибки

### Docker Engine недоступен
Запустите Docker Desktop, дождитесь состояния Engine running, затем повторите команду.

### Порт 80 уже занят
Проверьте:

```powershell
Get-NetTCPConnection -LocalPort 80 -State Listen
```

Остановите конфликтующий веб-сервер только если понимаете последствия. Не останавливайте системные службы вслепую.

### Сайт не открывается по IP
Проверьте `SITE_IP`, `LISTEN_IP=0.0.0.0`, правило Firewall, `docker compose ps` и логи Nginx.

### API возвращает HTTP 500
Посмотрите логи:

```powershell
docker compose logs --tail=200 backend
docker compose exec backend php artisan about
docker compose exec backend php artisan optimize:clear
```

Проверьте, что `APP_KEY` в корневом `.env` не пустой и начинается с `base64:`, а пароли БД/Redis совпадают с конфигурацией. Не публикуйте значения секретов в логах или сообщениях.

### Форма или стили выглядят старыми после обновления
Убедитесь, что сборка frontend завершилась, затем обновите страницу через `Ctrl+F5`. Проверьте:

```powershell
docker compose logs --tail=100 frontend nginx
docker compose run --rm --no-deps backend-assets
```

### Ошибки очереди или уведомлений

```powershell
docker compose logs --tail=200 queue scheduler
docker compose exec backend php artisan queue:failed
```

Не очищайте очередь и не удаляйте failed jobs массово, пока не выяснили причину.

## 15. Важные ограничения и критерии готовности

- Каноническая ветка разработки и обновления — main. Не используйте старые интеграционные ветки и draft PR как основу рабочего сервера.
- GitHub Actions проверяет frontend, backend, Docker-конфигурацию, сборку контейнера Playwright-бота, Windows-скрипты и изолированный Docker runtime. Изолированные тесты не заменяют эксплуатационную проверку на целевом сервере.
- Реальный вход в SaluteJazz и создание конференции требуют корпоративной учётной записи; это нельзя подтвердить без доступа к ней.
- Для Яндекс Телемоста требуется OAuth-токен приложения с правом telemost-api:conferences.create. Обычную публичную встречу можно создавать и с личным Яндекс ID; корпоративные режимы зависят от прав и тарифа. Токен хранится только в корневом .env.
- Off-host резервное копирование не включено автоматически: сначала заполните ops/windows/backup-destination.txt, затем проверьте копирование на отдельный диск/NAS и восстановление в изолированную тестовую БД.
- Автозапуск Windows через Docker Desktop зависит от пользовательской сессии и настройки автоматического запуска Docker Desktop. Для настоящего unattended-сервера предпочтительнее Linux Server + Docker Engine/systemd.
- До завершения проверок SaluteJazz, целевой Windows-машины, off-host backup и восстановления на отдельной БД проект нельзя честно объявлять на 100% эксплуатационной готовности.
