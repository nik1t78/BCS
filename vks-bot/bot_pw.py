# -*- coding: utf-8 -*-
"""
VKS-бот (Playwright): входит в корпоративный аккаунт SaluteJazz при необходимости,
использует постоянный Chromium-профиль для сохранения SSO cookies, создаёт встречу
и возвращает только фактически полученную ссылку.

Playwright — единственный поддерживаемый движок; Selenium-реализация удалена.
Корпоративная авторизация и SSO cookies сохраняются в persistent Chromium-профиле.

Запуск напрямую (отладка одного создания):
    python bot_pw.py --title "Планёрка" --name "Иван Петров" [--headful]
"""
import argparse
import json
import logging
import os
import re
import threading
from pathlib import Path
import time
from datetime import datetime, timedelta, timezone

from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout
from auth_config import is_allowed_auth_page_url, validated_login_url

HOME_URL = os.getenv("VKSBOT_HOME_URL", "https://salutejazz.ru/calls")
CREATE_URL = os.getenv("VKSBOT_CREATE_URL", "https://salutejazz.ru/calls/create")
PROFILE_DIR = os.getenv("VKSBOT_PROFILE_DIR", "/var/lib/vks-bot/profile")
LINK_RE = re.compile(r"https://salutejazz\.ru/calls/[A-Za-z0-9_-]+(?:\?[^\s\"'<]*)?")

# Таймауты и повторы. 45_000ms не всегда хватает через корпоративный NAT/SSL:
# раньше одна неудачная попытка приводила к «бот не вернул ссылку» и встрече
# без ссылки. Теперь goto идёт с повторами и wait_until="domcontentloaded"; SPA-форму
# дополнительно ожидаем отдельным циклом. Общий timeout берём из env.
GOTO_TIMEOUT_MS = int(os.getenv("VKSBOT_GOTO_TIMEOUT_MS", "90000"))
GOTO_ATTEMPTS = int(os.getenv("VKSBOT_GOTO_ATTEMPTS", "3"))
CREATE_TIMEOUT_S = int(os.getenv("VKSBOT_TIMEOUT", "120"))

# Платформа salutejazz.ru НЕ имеет API планирования встреч: комната живёт
# «сегодня», и дата начала встречи задаётся только полем datetime-local
# в форме создания (если оно есть на странице). Ниже — попытка заполнить
# его передатанной датой; если поля нет, дата остаётся только в ответе API.


def _normalize_start_time(raw: str | None) -> str | None:
    """Normalize HH:MM[:SS] to HH:MM; reject invalid or out-of-range values."""
    if not raw:
        return None
    match = re.fullmatch(r"(\d{1,2}):(\d{2})(?::(\d{2}))?", str(raw).strip())
    if not match:
        return None
    hour, minute = int(match.group(1)), int(match.group(2))
    second = int(match.group(3) or 0)
    if hour > 23 or minute > 59 or second > 59:
        return None
    return f"{hour:02d}:{minute:02d}"


def _fill_datetime_fields(page, date_dmy: str | None, start_time: str | None = None) -> str:
    """Fill date/time fields only with values supplied by the meeting.

    A datetime-local field is deliberately left untouched if no meeting start
    time was supplied. Never substitute an arbitrary time such as 09:00.
    """
    if not date_dmy:
        return "absent"
    try:
        m = re.match(r"^(\d{2})\.(\d{2})\.(\d{4})$", date_dmy)
        if not m:
            return "absent"
        dd, mm, yyyy = m.groups()
        iso_date = f"{yyyy}-{mm}-{dd}"
        normalized_time = _normalize_start_time(start_time)
        filled = page.evaluate(
            """([isoDate, startTime]) => {
                const setter = Object.getOwnPropertyDescriptor(
                    window.HTMLInputElement.prototype, 'value').set;
                let dateCount = 0;
                let dateTimeCount = 0;
                for (const el of document.querySelectorAll('input')) {
                    const ty = (el.type || '').toLowerCase();
                    const nm = ((el.name || '') + ' ' + (el.placeholder || '')).toLowerCase();
                    const isDate = ty === 'date' || (ty === 'text' && /(дата|date)/.test(nm));
                    if (ty === 'datetime-local' && startTime) {
                        setter.call(el, isoDate + 'T' + startTime);
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                        el.dispatchEvent(new Event('change', { bubbles: true }));
                        dateTimeCount++;
                    } else if (isDate) {
                        setter.call(el, ty === 'date' ? isoDate : isoDate);
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                        el.dispatchEvent(new Event('change', { bubbles: true }));
                        dateCount++;
                    }
                }
                return {date: dateCount, datetime: dateTimeCount};
            }""",
            [iso_date, normalized_time],
        )
        if filled.get("datetime"):
            return "filled_date_time"
        return "filled_date" if filled.get("date") else "absent"
    except Exception as e:  # noqa: BLE001 — поле может быть недоступно, не фатально
        return f"failed:{e}"


log = logging.getLogger("vks-bot-playwright")


def _browser_channel() -> str | None:
    """Системный chromium из образа (как с Selenium), чтобы Playwright не
    требовал `playwright install` и не качал свой Chrome-for-Testing."""
    for name in ("chromium", "chromium-browser"):
        for path in (f"/usr/bin/{name}", f"/usr/bin/{name}-stable"):
            if os.path.exists(path):
                return path
    env_bin = os.getenv("CHROME_BIN") or os.getenv("PLAYWRIGHT_CHROMIUM_BIN")
    if env_bin and os.path.exists(env_bin):
        return env_bin
    return None  # падимся на собственный браузер Playwright


def _dismiss_overlays(page):
    """Закрыть всплывающие окна (разрешения, лицензии), перекрывающие форму."""
    closed = True
    while closed:
        closed = False
        try:
            texts = page.eval_on_selector_all(
                "button",
                "els => els.map(e => (e.textContent || '').trim().toLowerCase())",
            )
        except Exception:
            return
        for i, t in enumerate(texts):
            if t in ("later", "позже", "not now", "закрыть", "close",
                     "deny", "отклонить", "block", "заблокировать"):
                try:
                    page.eval_on_selector_all(
                        "button",
                        "(els, idx) => { if (els[idx]) els[idx].click(); }",
                        i,
                    )
                    log.info("Закрыт оверлей кнопкой %r", t)
                    closed = True
                    time.sleep(0.7)
                    break  # DOM мог перерисоваться — перечитываем список
                except Exception:
                    pass


class VkxBotPlaywright:
    """Одна «сессия» = один заход на salutejazz.ru. Потокобезопасно через lock."""

    def __init__(self, headless: bool = True):
        self.headless = headless
        self._lock = threading.Lock()
        # Persistent context сохраняет SSO cookies между задачами и рестартами контейнера.
        self._pw = None
        self._context = None

    def _get_context(self):
        """Запускает Chromium с постоянным профилем: cookies/SSO переживают рестарты."""
        if self._context is not None:
            try:
                if not self._context.is_closed():
                    return self._context
            except Exception:
                pass
            self._context = None
        if self._pw is None:
            self._pw = sync_playwright().start()
        Path(PROFILE_DIR).mkdir(parents=True, exist_ok=True)
        launch_kwargs = dict(
            headless=self.headless,
            locale="ru-RU",
            viewport={"width": 1280, "height": 900},
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/126.0 Safari/537.36"
            ),
            permissions=[],
            args=[
                "--no-sandbox",
                "--disable-dev-shm-usage",
                "--lang=ru-RU",
                "--use-fake-ui-for-media-stream",
                "--use-fake-device-for-media-stream",
                "--autoplay-policy=no-user-gesture-required",
                "--disable-background-networking",
                "--disable-default-apps",
                "--disable-extensions",
                "--disable-sync",
            ],
        )
        channel = _browser_channel()
        if channel:
            launch_kwargs["executable_path"] = channel
        else:
            log.warning("Системный Chromium не найден — используется браузер Playwright")
        self._context = self._pw.chromium.launch_persistent_context(PROFILE_DIR, **launch_kwargs)
        log.info("Chromium запущен с постоянным профилем; SSO-сессия будет сохранена")
        return self._context

    def close(self):
        """Закрывает persistent context при штатной остановке сервиса."""
        with self._lock:
            try:
                if self._context is not None:
                    self._context.close()
            except Exception:
                pass
            self._context = None
            try:
                if self._pw is not None:
                    self._pw.stop()
            except Exception:
                pass
            self._pw = None

    @staticmethod
    def _set_value(page, el, text: str):
        """Надёжный ввод в React-поле: нативный setter + событие input.
        Не требует клика (страница SaluteJazz перекрывает поля оверлеями)."""
        page.evaluate(
            """
            ([el, text]) => {
                const proto = el.tagName === 'TEXTAREA'
                    ? window.HTMLTextAreaElement.prototype
                    : window.HTMLInputElement.prototype;
                const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
                el.focus();
                setter.call(el, '');
                el.dispatchEvent(new Event('input', { bubbles: true }));
                setter.call(el, text);
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }
            """,
            [el, text],
        )

    def _find_input(self, page, tries_css, timeout_ms: int = 4000):
        """Найти первое видимое текстовое поле из списка селекторов."""
        deadline = time.time() + timeout_ms / 1000
        while time.time() < deadline:
            for css in tries_css:
                try:
                    handle = page.query_selector(css)
                    if handle and handle.is_visible():
                        return handle, css
                except Exception:
                    continue
            time.sleep(0.3)
        return None, None

    def _click_action(self, page, labels, timeout_ms: int = 12000) -> str | None:
        """Click a visible, enabled button/link by an explicit accessible text.

        Exact matches are preferred. This avoids treating a generic "Войти"
        link as the final "Создать" action or clicking unrelated controls.
        """
        deadline = time.time() + timeout_ms / 1000
        selectors = "button, a, [role='button'], input[type='button'], input[type='submit']"
        normalized_labels = [str(x).strip().casefold() for x in labels]
        while time.time() < deadline:
            try:
                items = page.locator(selectors)
                exact = []
                partial = []
                for index in range(items.count()):
                    item = items.nth(index)
                    try:
                        if not item.is_visible() or not item.is_enabled():
                            continue
                        text_value = (
                            item.get_attribute("aria-label")
                            or item.get_attribute("value")
                            or item.inner_text(timeout=500)
                            or ""
                        )
                        text_value = " ".join(str(text_value).split()).casefold()
                        if not text_value:
                            continue
                        if text_value in normalized_labels:
                            exact.append((item, text_value))
                        elif any(label in text_value for label in normalized_labels if len(label) >= 8):
                            partial.append((item, text_value))
                    except Exception:
                        continue
                candidate = (exact or partial)
                if candidate:
                    item, text_value = candidate[0]
                    item.scroll_into_view_if_needed(timeout=2000)
                    item.click(timeout=5000)
                    return text_value
            except Exception:
                pass
            time.sleep(0.35)
        return None

    def _authenticate_if_needed(self, page) -> bool:
        """Use an existing corporate account; never attempts self-registration.

        The organization administrator must provision the account and license.
        CAPTCHA/MFA remains a manual provider-controlled step.
        """
        email = os.getenv("SALUTEJAZZ_EMAIL", "").strip()
        password = os.getenv("SALUTEJAZZ_PASSWORD", "")
        login_url = os.getenv("SALUTEJAZZ_LOGIN_URL", "").strip()
        if bool(email) != bool(password):
            raise RuntimeError("Для входа задайте обе переменные SALUTEJAZZ_EMAIL и SALUTEJAZZ_PASSWORD")

        allowed_hosts = os.getenv("SALUTEJAZZ_AUTH_ALLOWED_HOSTS", "salutejazz.ru")
        try:
            login_url = validated_login_url(login_url, allowed_hosts)
        except ValueError as exc:
            raise RuntimeError(str(exc)) from exc

        if login_url and page.url.rstrip("/") != login_url.rstrip("/"):
            page.goto(login_url, wait_until="domcontentloaded", timeout=GOTO_TIMEOUT_MS)

        password_selector = os.getenv("SALUTEJAZZ_PASSWORD_SELECTOR", "input[type='password']")
        email_selector = os.getenv(
            "SALUTEJAZZ_EMAIL_SELECTOR",
            "input[type='email'], input[name='email'], input[name='username'], input[autocomplete='username']",
        )
        submit_selector = os.getenv(
            "SALUTEJAZZ_SUBMIT_SELECTOR",
            "button[type='submit'], input[type='submit']",
        )

        def password_visible() -> bool:
            try:
                locator = page.locator(password_selector)
                for index in range(locator.count()):
                    if locator.nth(index).is_visible():
                        return True
            except Exception:
                return False
            return False

        # On /calls the corporate sign-in form is not present until the user
        # explicitly opens the "Войти" entry point. Do this only when credentials
        # were configured; otherwise keep the supported guest flow.
        if not password_visible() and email and password:
            clicked = self._click_action(
                page,
                ("Войти как сотрудник", "Войти в аккаунт", "Войти", "Sign in", "Log in"),
                timeout_ms=5000,
            )
            if clicked:
                deadline = time.time() + 20
                while time.time() < deadline and not password_visible():
                    time.sleep(0.25)

        if not password_visible():
            if login_url and email and password:
                raise RuntimeError(
                    "Открыта страница входа, но поле пароля не появилось. "
                    "Проверьте страницу SSO и SALUTEJAZZ_PASSWORD_SELECTOR."
                )
            return False

        if not email or not password:
            raise RuntimeError(
                "SaluteJazz запросил корпоративный вход. Укажите SALUTEJAZZ_EMAIL и "
                "SALUTEJAZZ_PASSWORD в локальном .env. Самостоятельная регистрация "
                "ботом не поддерживается: учётную запись и лицензию выдаёт администратор организации."
            )

        if not is_allowed_auth_page_url(page.url, allowed_hosts):
            raise RuntimeError(
                "Форма авторизации находится на домене, не разрешённом "
                "SALUTEJAZZ_AUTH_ALLOWED_HOSTS; добавьте проверенный домен SSO вручную."
            )

        email_locator = page.locator(email_selector).first
        if email_locator.count() == 0 or not email_locator.is_visible():
            raise RuntimeError("Не найдено видимое поле рабочей почты; проверьте SALUTEJAZZ_EMAIL_SELECTOR")
        password_locator = page.locator(password_selector).first
        email_locator.fill(email)
        password_locator.fill(password)

        submit = page.locator(submit_selector).first
        if submit.count() == 0 or not submit.is_visible():
            clicked = self._click_action(page, ("Войти", "Продолжить", "Sign in", "Log in"))
            if not clicked:
                raise RuntimeError("Не найдена активная кнопка отправки формы входа")
        else:
            submit.click()

        try:
            page.wait_for_function(
                """selector => !Array.from(document.querySelectorAll(selector)).some(
                    el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }
                )""",
                arg=password_selector,
                timeout=min(GOTO_TIMEOUT_MS, 45000),
            )
        except PWTimeout:
            try:
                body = page.locator("body").inner_text(timeout=3000).casefold()
            except Exception:
                body = ""
            if any(word in body for word in ("captcha", "робот", "подтвердите вход", "двухфактор", "код из смс")):
                raise RuntimeError(
                    "SaluteJazz требует CAPTCHA или дополнительное подтверждение входа. "
                    "Завершите его вручную в корпоративном аккаунте; бот не обходит защиту."
                )
            raise RuntimeError(
                "Авторизация не завершилась. Проверьте учётные данные, состояние SSO "
                "и селекторы формы; пароль не записывается в журнал."
            )
        log.info("Авторизация SaluteJazz завершена; секреты не журналируются")
        return True

    def create_call(self, title: str, name: str, timeout: int = CREATE_TIMEOUT_S,
                    date: str | None = None, start_time: str | None = None) -> dict:
        """Создать встречу на SaluteJazz и вернуть ссылку.

        Возвращает: {"ok": True, "link": ..., "room": ..., "password": ...}
        либо      {"ok": False, "error": "..."}
        """
        title = (title or "Встреча").strip()[:120]
        name = (name or "Организатор").strip()[:80]
        request_started = time.monotonic()

        with self._lock:
            context = None
            page = None
            try:
                context = self._get_context()
                # Не запрашиваем микрофон/камеру: бот только создаёт комнату и получает ссылку.
                context.clear_permissions()
                # Не загружаем тяжёлые картинки/шрифты/медиа: для создания
                # комнаты нужны JS, HTML и API-запросы платформы.
                page = context.new_page()
                page.route("**/*", lambda route: route.abort()
                           if route.request.resource_type in ("image", "font", "media")
                           else route.continue_())
                page.set_default_timeout(timeout * 1000)
                # Start from the stable calls landing page. The create route can
                # redirect to a shell/login state; the CTA must be opened explicitly.
                last_err = None
                for attempt in range(GOTO_ATTEMPTS):
                    try:
                        page.goto(HOME_URL, wait_until="domcontentloaded",
                                  timeout=GOTO_TIMEOUT_MS)
                        last_err = None
                        break
                    except Exception as exc:  # noqa: BLE001
                        last_err = exc
                        log.warning("SaluteJazz home goto #%d failed: %s", attempt + 1, exc)
                        time.sleep(2)
                if last_err is not None:
                    raise RuntimeError(
                        f"salutejazz.ru недоступен после {GOTO_ATTEMPTS} "
                        f"попыток: {last_err}"
                    )

                self._authenticate_if_needed(page)
                _dismiss_overlays(page)

                # Не используем безусловный wait_for_selector: он раньше выбрасывал
                # TimeoutError через 20 секунд и не давал отработать ниже циклу
                # ожидания SPA/повторному поиску полей. Ждём форму в одном месте,
                # регулярно закрывая возможные оверлеи.
                _dismiss_overlays(page)

                def _form_ready() -> bool:
                    """Check that the actual meeting title/name form is visible."""
                    try:
                        return bool(page.evaluate(
                            """() => Array.from(document.querySelectorAll(
                                "input, textarea")).some(el => {
                                if (el.disabled || el.readOnly) return false;
                                const type = (el.type || '').toLowerCase();
                                if (type && !['text', 'search', ''].includes(type)) return false;
                                const hint = ((el.name || '') + ' ' + (el.placeholder || '') +
                                    ' ' + (el.getAttribute('aria-label') || '')).toLowerCase();
                                const rect = el.getBoundingClientRect();
                                return rect.width > 0 && rect.height > 0 &&
                                    (el.tagName === 'TEXTAREA' ||
                                     /(conference|title|назван|тема|имя|name)/i.test(hint));
                            })"""
                        ))
                    except Exception:
                        return False

                # If the landing page does not already contain the form, open the
                # explicit "Создать видеовстречу" action. Never click "Войти" as
                # a meeting-creation action.
                if not _form_ready():
                    action = self._click_action(
                        page,
                        ("Создать видеовстречу", "Создать встречу", "Create a video meeting"),
                        timeout_ms=15000,
                    )
                    if action:
                        log.info("Открыта форма создания через действие %r", action)
                    elif "/calls/create" not in page.url:
                        log.warning("CTA создания не обнаружен; пробую прямой маршрут /calls/create")
                        page.goto(CREATE_URL, wait_until="domcontentloaded",
                                  timeout=GOTO_TIMEOUT_MS)

                form_deadline = time.time() + min(max(timeout // 2, 20), 60)
                while time.time() < form_deadline and not _form_ready():
                    time.sleep(0.5)
                    _dismiss_overlays(page)

                if not _form_ready():
                    try:
                        page.screenshot(path="/tmp/vksbot_fail.png", full_page=True)
                        page_title = page.title()
                        page_url = page.url
                        body_text = page.locator("body").inner_text(timeout=3000)[:1600]
                        log.error(
                            "Форма SaluteJazz не появилась. url=%r title=%r body=%r; "
                            "скриншот: /tmp/vksbot_fail.png (docker compose cp vks-bot:/tmp/vksbot_fail.png .)",
                            page_url, page_title, body_text,
                        )
                    except Exception as diag_error:
                        log.error("Не удалось собрать диагностику страницы: %s", diag_error)
                    raise RuntimeError(
                        "SaluteJazz: после открытия страницы и ожидания форма создания не появилась. "
                        "Проверьте авторизацию, корпоративную лицензию, CAPTCHA или обновление интерфейса."
                    )

                # Реальные селекторы страницы https://salutejazz.ru/calls/create
                #   input[name='conferenceName'] — название встречи
                #   input[name='userName']       — имя участника
                #   button[data-testid='createConf'] — создать и войти
                # 1) Название встречи
                name_selectors = [
                    "input[name='conferenceName']",
                    "input[name='title']", "input[placeholder*='азван' i]",
                    "input[placeholder*='тема' i]", "input[placeholder*='meet' i]",
                    "textarea", "input[type='text']",
                ]
                el, sel = self._find_input(page, name_selectors)
                # Последний шанс: страница могла перерисоваться в момент поиска —
                # подождать ещё цикл и попробовать снова (раньше здесь бот падал).
                if el is None and not _form_ready():
                    retry_deadline = time.time() + 10
                    while time.time() < retry_deadline and not _form_ready():
                        time.sleep(0.5)
                        _dismiss_overlays(page)
                    el, sel = self._find_input(page, name_selectors,
                                               timeout_ms=8000)
                if el is None:
                    try:
                        page.screenshot(path="/tmp/vksbot_fail.png", full_page=True)
                        page_title = page.title()
                        page_url = page.url
                        body_text = page.locator("body").inner_text(timeout=3000)[:1200]
                        log.error("Форма SaluteJazz не найдена. url=%r title=%r body=%r; "
                                  "скриншот: /tmp/vksbot_fail.png (docker compose cp vks-bot:/tmp/vksbot_fail.png .)",
                                  page_url, page_title, body_text)
                    except Exception as diag_error:
                        log.error("Не удалось собрать диагностику страницы: %s", diag_error)
                    raise RuntimeError("SaluteJazz открыл страницу без видимого поля названия встречи; проверьте авторизацию/капчу/изменение формы. Подробности в логах vks-bot")
                self._set_value(page, el, title)
                log.info("Введено название (%s), значение: %r",
                         sel, el.get_attribute("value"))

                # 2) Имя участника/организатора
                el2, sel2 = self._find_input(page, [
                    "input[name='userName']",
                    "input[name='name']", "input[placeholder*='имя' i]",
                    "input[placeholder*='как вас' i]",
                    "input[placeholder*='представ' i]",
                    "input[type='text']:not([name='conferenceName'])"
                    ":not([name='title'])",
                ])
                if el2 is not None and el2 != el:
                    self._set_value(page, el2, name)
                    log.info("Введено имя (%s)", sel2)
                else:
                    log.warning("Поле имени не найдено — жмём создание сразу")

                # 2.5) Дата встречи: если на форме есть datetime/date-поле —
                # ставим туда дату из запроса (иначе платформа создаёт комнату
                # «на сегодня», и встреча «уезжала» не на тот день).
                dt_status = _fill_datetime_fields(page, date, start_time)
                log.info("Дата/время встречи (%s): %r %r -> поля формы: %s",
                         sel if el is not None else "?", date, start_time, dt_status)
                if start_time and dt_status != "filled_date_time":
                    log.warning(
                        "SaluteJazz не предоставил datetime-local поле; время %s остаётся только в календаре BCS",
                        start_time,
                    )

                # 3) Submit the meeting form. Match only creation actions;
                # generic "Войти"/"Присоединиться" buttons are not accepted.
                clicked = self._click_action(
                    page,
                    (
                        "Создать и присоединиться",
                        "Создать видеовстречу",
                        "Создать конференцию",
                        "Создать встречу",
                        "Создать",
                        "Create and join",
                        "Create video meeting",
                    ),
                    timeout_ms=15000,
                )
                if not clicked:
                    # Older corporate UI exposes a stable test id. Check visibility
                    # and enabled state before clicking it.
                    create_button = page.locator("button[data-testid='createConf']").first
                    if create_button.count() and create_button.is_visible() and create_button.is_enabled():
                        create_button.click(timeout=5000)
                        clicked = "data-testid=createConf"
                if not clicked:
                    try:
                        body_text = page.locator("body").inner_text(timeout=3000)[:1200]
                        log.error("Кнопка создания не найдена. url=%r body=%r", page.url, body_text)
                    except Exception:
                        pass
                    raise RuntimeError(
                        "Форма SaluteJazz заполнена, но активная кнопка «Создать и присоединиться» "
                        "не найдена. Скриншот и текст страницы доступны в диагностике контейнера."
                    )
                log.info("Нажата кнопка создания встречи: %r; ожидаю реальную ссылку", clicked)

                # 4) Ждём ссылку вида https://salutejazz.ru/calls/<код>?psw=<пароль>.
                # Важно: страница /calls/create сама матчится на LINK_RE —
                # игнорируем URL с «create» и ждём реального кода комнаты.
                # Ожидаем появление ссылки средствами браузера, без постоянного
                # скачивания полного HTML (page.content() на каждом цикле).
                page.wait_for_function(
                    r"""() => {
                        const re = /https:\/\/salutejazz\.ru\/calls\/[A-Za-z0-9_-]+(?:\?[^\s\"'<]*)?/;
                        const candidates = [location.href,
                            ...Array.from(document.querySelectorAll('input')).map(e => e.value || ''),
                            ...Array.from(document.querySelectorAll('a[href]')).map(e => e.href || '')];
                        return candidates.some(v => {
                            const m = String(v).match(re);
                            return m && !m[0].split('/calls/')[1].split('?')[0].toLowerCase().startsWith('create');
                        });
                    }""",
                    timeout=timeout * 1000,
                    polling=250,
                )
                link = None
                candidates = [page.url]
                candidates.extend(page.eval_on_selector_all(
                    "input", "els => els.map(e => e.value || '')"))
                candidates.extend(page.eval_on_selector_all(
                    "a[href]", "els => els.map(e => e.href || '')"))
                for candidate in candidates:
                    m = LINK_RE.search(candidate or "")
                    if not m:
                        continue
                    room_part = m.group(0).split("/calls/")[1].split("?")[0]
                    if room_part.lower() != "create":
                        link = m.group(0)
                        break

                if not link:
                    raise RuntimeError(
                        "Ссылка на встречу так и не появилась за отведённое время")

                room = link.split("/calls/")[1].split("?")[0]
                psw_m = re.search(r"[?&]psw=([^&\s]+)", link)
                password = psw_m.group(1) if psw_m else ""

                # created_at — с явным смещением +03:00 (MSK). Контейнер бота
                # может жить в UTC, и «голое» время без таймзоны Laravel/фронт
                # парсили как локальное → дата встречи «уезжала» на 3 часа.
                tz_msk = timezone(timedelta(hours=3))
                result = {
                    "ok": True,
                    "link": link,
                    "room": room,
                    "password": password,
                    "title": title,
                    "date": date,
                    "name": name,
                    "created_at": datetime.now(tz_msk).strftime(
                        "%Y-%m-%d %H:%M:%S%z"),
                }
                log.info("Готово: %s (общее время %.2f сек)",
                         link, time.monotonic() - request_started)
                return result

            except Exception as e:  # noqa: BLE001
                log.exception("Ошибка создания ВКС (Playwright)")
                snippet = ""
                try:
                    if page is not None:
                        snippet = page.content()[:500]
                except Exception:
                    snippet = ""
                return {"ok": False, "error": str(e), "page_snippet": snippet}
            finally:
                # Закрываем вкладку, но сохраняем persistent context и cookies.
                try:
                    if page is not None and not page.is_closed():
                        page.close()
                except Exception:
                    pass
                # Если Chromium аварийно завершился, сбрасываем context;
                # следующий запрос запустит браузер с тем же дисковым профилем.
                try:
                    if self._context is not None and self._context.is_closed():
                        self._context = None
                        if self._pw is not None:
                            self._pw.stop()
                            self._pw = None
                except Exception:
                    self._context = None
                    if self._pw is not None:
                        try:
                            self._pw.stop()
                        except Exception:
                            pass
                        self._pw = None


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s")
    ap = argparse.ArgumentParser(
        description="Создать встречу на salutejazz.ru через Playwright")
    ap.add_argument("--title", default="Тестовая встреча")
    ap.add_argument("--name", default="Иван Петров")
    ap.add_argument("--headful", action="store_true",
                    help="показать браузер (для отладки)")
    args = ap.parse_args()

    bot = VkxBotPlaywright(headless=not args.headful)
    res = bot.create_call(args.title, args.name)
    print(json.dumps(res, ensure_ascii=False, indent=2))
