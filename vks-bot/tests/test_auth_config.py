#!/usr/bin/env python3
"""Dependency-free regression tests for SaluteJazz login URL validation."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from auth_config import validated_login_url


def expect_rejected(value: str, hosts: str = "salutejazz.ru") -> None:
    try:
        validated_login_url(value, hosts)
    except ValueError:
        return
    raise AssertionError(f"Unsafe login URL was accepted: {value!r}")


def main() -> None:
    assert validated_login_url("", "salutejazz.ru") == ""
    assert validated_login_url(
        "https://sso.example.org/login", "salutejazz.ru,example.org"
    ) == "https://sso.example.org/login"
    assert validated_login_url(
        "https://login.example.org:443/auth", "example.org"
    ) == "https://login.example.org:443/auth"

    for unsafe in (
        "http://salutejazz.ru/login",
        "https://evil.example/login",
        "https://salutejazz.ru.evil.example/login",
        "https://user:secret@salutejazz.ru/login",
        "https://salutejazz.ru:8443/login",
        "javascript:alert(1)",
        "//salutejazz.ru/login",
    ):
        expect_rejected(unsafe)

    expect_rejected("https://sso.example.org/login", "example.org.evil")
    print("All SaluteJazz auth URL validation checks passed.")


if __name__ == "__main__":
    main()
