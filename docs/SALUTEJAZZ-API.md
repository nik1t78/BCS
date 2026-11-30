# Подключение официального SaluteJazz API к BCS

BCS поддерживает два способа создания комнат:

- `browser` — существующий Playwright-бот (режим по умолчанию);
- `api` — официальный SaluteJazz REST API. Для него нужен SDK-ключ.

## 1. Выпустить SDK-ключ

1. Войдите в [кабинет разработчика Sber](https://developers.sber.ru/studio/).
2. Откройте рабочее пространство корпоративной организации. Для создания проекта нужны права владельца пространства или администратора.
3. Создайте проект **SaluteJazz SDK Cloud** в разделе «Видеоконференцсвязь и вебинары».
4. Откройте проект → «Ключи» → «Выпустить ключ».
5. Укажите название и период действия, нажмите «Выпустить».
6. Скопируйте Base64-ключ из открывшегося окна и сохраните его в менеджере секретов. Не публикуйте его в GitHub, переписке, фронтенде или логах. В документации Sber указано, что значение ключа доступно в окне выпуска до его закрытия.

Официальная инструкция: https://developers.sber.ru/docs/ru/jazz/sdk/sdk-key

## 2. Настроить сервер BCS

В корневом `.env` (не в `.env.example`) заполните:

```dotenv
SALUTEJAZZ_PROVIDER=api
SALUTEJAZZ_API_URL=https://api.salutejazz.ru
SALUTEJAZZ_SDK_KEY=<вставить Base64 SDK-ключ>
SALUTEJAZZ_SUBJECT_ID=<постоянный UUID4 сервисного пользователя>
VKSBOT_EXPECTED=true
VKSBOT_AUTO=true
BOT_TOKENS=<существующий длинный случайный секрет BCS>
```

Создайте UUID4 один раз в PowerShell:

```powershell
[guid]::NewGuid().ToString()
```

Сохраните полученный UUID в `SALUTEJAZZ_SUBJECT_ID` и не меняйте его между перезапусками. Не используйте значение из примера документации Sber.

## 3. Пересобрать только сервисы ВКС

Из каталога BCS:

```powershell
docker compose config --quiet
docker compose --profile bot up -d --build vks-bot backend queue scheduler
docker compose logs --tail=100 vks-bot
```

Проверить состояние:

```powershell
docker compose exec -T vks-bot python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8090/health').read().decode())"
```

Для API-режима health должен вернуть `ok: true` и `provider: salutejazz-api`. Если SDK-ключ или UUID не заданы, health вернёт 503 — создание комнат не будет выдавать фиктивные ссылки.

## 4. Схема работы

1. Laravel передаёт боту название встречи и имя организатора по внутреннему `X-Bot-Token`.
2. Бот формирует короткоживущий транспортный JWT, подписанный приватной EC-частью SDK-ключа.
3. Бот обменивает JWT на токен доступа через `POST /v1/auth/login`.
4. Бот создаёт комнату через `POST /v1/room/create` с `roomTitle`.
5. Настоящие `roomUrl`, `roomId` и `roomPassword` возвращаются в BCS и сохраняются в карточке встречи.

Секрет SDK используется только в контейнере `vks-bot`. Он не передаётся в React и не должен попадать в журналы. Текущий браузерный режим остаётся доступен переключением `SALUTEJAZZ_PROVIDER=browser`.

Официальные документы:
- Авторизация: https://developers.sber.ru/docs/ru/jazz/api/authorization
- Создание комнаты: https://developers.sber.ru/docs/ru/jazz/api/reference/create-room
