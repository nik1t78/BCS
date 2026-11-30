"""Validation helpers for SaluteJazz corporate authentication configuration."""

from urllib.parse import urlparse


def validated_login_url(login_url: str, allowed_hosts: str = "salutejazz.ru") -> str:
    """Return a safe HTTPS login URL or raise ValueError before browser navigation."""
    value = (login_url or "").strip()
    if not value:
        return ""

    parsed = urlparse(value)
    host = (parsed.hostname or "").lower()
    allowed = {
        item.strip().lower()
        for item in (allowed_hosts or "").split(",")
        if item.strip()
    }
    host_allowed = any(host == item or host.endswith("." + item) for item in allowed)
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("SALUTEJAZZ_LOGIN_URL содержит некорректный порт") from exc

    if (
        parsed.scheme.lower() != "https"
        or not host_allowed
        or parsed.username is not None
        or parsed.password is not None
        or port not in (None, 443)
        or (parsed.path and not parsed.path.startswith("/"))
    ):
        raise ValueError(
            "SALUTEJAZZ_LOGIN_URL должен использовать HTTPS и проверенный домен "
            "из SALUTEJAZZ_AUTH_ALLOWED_HOSTS; логин, пароль и нестандартный порт запрещены"
        )
    return value
