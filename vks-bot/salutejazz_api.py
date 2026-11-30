# -*- coding: utf-8 -*-
"""Official SaluteJazz REST API integration.

The SDK secret is read only by this service process and must never be exposed
through HTTP responses, logs, frontend bundles, or source control.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import re
import time
import uuid
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

import jwt
from jwt import PyJWK

log = logging.getLogger("salutejazz-api")

DEFAULT_API_URL = "https://api.salutejazz.ru"
ALLOWED_ROOM_HOSTS = {"jazz.sberbank.ru", "salutejazz.ru"}


class SaluteJazzApiError(RuntimeError):
    """Safe, user-displayable API integration error."""


def _sdk_secret() -> dict:
    encoded = os.getenv("SALUTEJAZZ_SDK_KEY", "").strip()
    if not encoded:
        raise SaluteJazzApiError(
            "Не задан SALUTEJAZZ_SDK_KEY. Выпустите ключ SaluteJazz SDK в кабинете разработчика."
        )
    try:
        raw = base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
        secret = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        raise SaluteJazzApiError("SALUTEJAZZ_SDK_KEY имеет неверный Base64/JSON формат.") from exc

    if not isinstance(secret, dict):
        raise SaluteJazzApiError("SDK-ключ должен содержать JSON-объект.")
    key = secret.get("key")
    if not isinstance(secret.get("projectId"), str) or not isinstance(key, dict):
        raise SaluteJazzApiError("В SDK-ключе отсутствуют projectId или key.")
    required = ("kty", "crv", "kid", "d", "x", "y")
    if any(not isinstance(key.get(field), str) or not key[field] for field in required):
        raise SaluteJazzApiError("В SDK-ключе отсутствуют обязательные параметры EC/JWK.")
    return secret


def create_transport_token(user_name: str) -> str:
    """Create the short-lived ECDSA JWT required by SaluteJazz /auth/login."""
    secret = _sdk_secret()
    jwk_data = secret["key"]
    algorithms = {"P-256": "ES256", "P-384": "ES384", "P-521": "ES512"}
    algorithm = algorithms.get(jwk_data.get("crv"))
    if jwk_data.get("kty") != "EC" or not algorithm:
        raise SaluteJazzApiError("SDK-ключ использует неподдерживаемый алгоритм EC.")

    subject = os.getenv("SALUTEJAZZ_SUBJECT_ID", "").strip()
    if not subject:
        raise SaluteJazzApiError(
            "Не задан SALUTEJAZZ_SUBJECT_ID. Укажите постоянный UUID4 сервисного пользователя BCS."
        )
    try:
        subject_uuid = uuid.UUID(subject)
        if subject_uuid.version != 4:
            raise ValueError("not UUID4")
    except ValueError as exc:
        raise SaluteJazzApiError("SALUTEJAZZ_SUBJECT_ID должен быть UUID4.") from exc

    now = int(time.time())
    payload = {
        "iat": now,
        "exp": now + 120,
        "jti": str(uuid.uuid4()),
        "sdkProjectId": secret["projectId"],
        "iss": "BCS VKS",
        "sub": subject,
        "userName": (user_name or "Организатор ВКС").strip()[:80],
    }
    signing_key = PyJWK.from_dict(jwk_data, algorithm=algorithm).key
    return jwt.encode(
        payload,
        signing_key,
        algorithm=algorithm,
        headers={"typ": "JWT", "kid": jwk_data["kid"]},
    )


def _request_json(url: str, *, method: str, headers: dict[str, str],
                  body: dict | None = None, timeout: int = 25) -> dict:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    request = Request(url, data=data, headers=headers, method=method)
    try:
        with urlopen(request, timeout=timeout) as response:
            payload = response.read(1024 * 1024)
            parsed = json.loads(payload.decode("utf-8")) if payload else {}
            if not isinstance(parsed, dict):
                raise SaluteJazzApiError("SaluteJazz API вернул неожиданный формат ответа.")
            return parsed
    except HTTPError as exc:
        # Do not log request headers or SDK/JWT values.
        try:
            detail = exc.read(2048).decode("utf-8", errors="replace")
        except Exception:
            detail = ""
        log.warning("SaluteJazz API вернул HTTP %s", exc.code)
        raise SaluteJazzApiError(
            f"SaluteJazz API отклонил запрос (HTTP {exc.code}). Проверьте SDK-ключ, тариф и права проекта."
        ) from exc
    except (URLError, TimeoutError, OSError) as exc:
        log.warning("SaluteJazz API недоступен: %s", type(exc).__name__)
        raise SaluteJazzApiError("Не удалось связаться с SaluteJazz API. Проверьте сеть и доступность сервиса.") from exc
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise SaluteJazzApiError("SaluteJazz API вернул некорректный JSON.") from exc


def create_room(room_title: str, user_name: str) -> dict:
    """Authenticate and create a real room using the official REST API."""
    base_url = os.getenv("SALUTEJAZZ_API_URL", DEFAULT_API_URL).strip().rstrip("/")
    if not base_url.startswith("https://"):
        raise SaluteJazzApiError("SALUTEJAZZ_API_URL должен использовать HTTPS.")

    transport_token = create_transport_token(user_name)
    auth = _request_json(
        f"{base_url}/v1/auth/login",
        method="POST",
        headers={"Accept": "application/json", "Authorization": f"Bearer {transport_token}"},
    )
    access_token = auth.get("token")
    if not isinstance(access_token, str) or not access_token:
        raise SaluteJazzApiError("SaluteJazz не выдал токен доступа.")

    room = _request_json(
        f"{base_url}/v1/room/create",
        method="POST",
        headers={
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Authorization": f"Bearer {access_token}",
        },
        body={"roomTitle": (room_title or "Встреча")[:120]},
    )
    link = room.get("roomUrl")
    if not isinstance(link, str):
        raise SaluteJazzApiError("SaluteJazz создал ответ без roomUrl.")
    parsed = urlparse(link)
    if parsed.scheme != "https" or parsed.hostname not in ALLOWED_ROOM_HOSTS:
        raise SaluteJazzApiError("SaluteJazz вернул ссылку комнаты с неизвестным доменом.")

    room_id = room.get("roomId") or parsed.path.strip("/").split("/")[-1]
    password = room.get("roomPassword") or ""
    if not password:
        match = re.search(r"(?:^|&)psw=([^&]+)", parsed.query)
        password = match.group(1) if match else ""

    return {
        "ok": True,
        "provider": "salutejazz-api",
        "link": link,
        "room": str(room_id),
        "password": str(password),
        "title": (room_title or "Встреча")[:120],
        "name": (user_name or "Организатор ВКС")[:80],
    }
