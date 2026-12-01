"""Regression tests for meeting date/time passed to SaluteJazz."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bot_pw import _normalize_start_time
from server import _do_create


def main() -> None:
    assert _normalize_start_time("9:05") == "09:05"
    assert _normalize_start_time("09:05:00") == "09:05"
    assert _normalize_start_time("23:59") == "23:59"
    for invalid in ("", "24:00", "12:60", "9", "09:05:99", "tomorrow"):
        assert _normalize_start_time(invalid) is None, invalid
    assert _normalize_start_time(None) is None

    class FakeBot:
        def __init__(self):
            self.call = None

        def create_call(self, title, name, date=None, start_time=None):
            self.call = (title, name, date, start_time)
            return {"ok": False, "error": "CI fake: no external conference created"}

    bot = FakeBot()
    _do_create(bot, "Тест", "Организатор", "2026-12-01", "09:05:00")
    assert bot.call == ("Тест", "Организатор", "01.12.2026", "09:05"), bot.call

    invalid_bot = FakeBot()
    _do_create(invalid_bot, "Тест", "Организатор", "2026-12-01", "09:05:99")
    assert invalid_bot.call == ("Тест", "Организатор", "01.12.2026", None), invalid_bot.call

    print("SaluteJazz meeting date/time normalization and request forwarding checks passed.")


if __name__ == "__main__":
    main()
