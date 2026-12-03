"""Regression tests for SaluteJazz Playwright action selection."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bot_pw import VkxBotPlaywright


class FakeElement:
    def __init__(self, text, visible=True, enabled=True):
        self.text = text
        self.visible = visible
        self.enabled = enabled
        self.clicked = False

    def is_visible(self):
        return self.visible

    def is_enabled(self):
        return self.enabled

    def get_attribute(self, name):
        return None

    def inner_text(self, timeout=500):
        return self.text

    def scroll_into_view_if_needed(self, timeout=2000):
        return None

    def click(self, timeout=5000):
        self.clicked = True


class FakeLocator:
    def __init__(self, elements):
        self.elements = elements

    def count(self):
        return len(self.elements)

    def nth(self, index):
        return self.elements[index]


class FakePage:
    def __init__(self, elements):
        self.elements = elements

    def locator(self, selector):
        return FakeLocator(self.elements)


def main():
    bot = VkxBotPlaywright()
    login = FakeElement("Войти")
    partial = FakeElement("Создать видеовстречу — настройки")
    exact = FakeElement("Создать и присоединиться")
    hidden = FakeElement("Создать и присоединиться", visible=False)
    disabled = FakeElement("Создать и присоединиться", enabled=False)

    page = FakePage([login, partial, hidden, disabled, exact])
    selected = bot._click_action(
        page,
        ("Создать и присоединиться", "Создать видеовстречу"),
        timeout_ms=100,
    )

    assert selected == "создать и присоединиться"
    assert exact.clicked
    assert not login.clicked
    assert not partial.clicked
    assert not hidden.clicked
    assert not disabled.clicked

    # A sign-in control must not be mistaken for a meeting-create action.
    page = FakePage([login])
    selected = bot._click_action(
        page,
        ("Создать и присоединиться", "Создать видеовстречу"),
        timeout_ms=100,
    )
    assert selected is None
    assert not login.clicked

    print("SaluteJazz action selection regression checks passed.")


if __name__ == "__main__":
    main()
