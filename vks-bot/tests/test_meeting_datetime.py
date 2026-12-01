"""Regression tests for meeting date/time passed to SaluteJazz."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bot_pw import _normalize_start_time


def main() -> None:
    assert _normalize_start_time("9:05") == "09:05"
    assert _normalize_start_time("09:05:00") == "09:05"
    assert _normalize_start_time("23:59") == "23:59"
    for invalid in ("", "24:00", "12:60", "9", "09:05:99", "tomorrow"):
        assert _normalize_start_time(invalid) is None, invalid
    assert _normalize_start_time(None) is None
    print("SaluteJazz meeting start-time normalization checks passed.")


if __name__ == "__main__":
    main()
