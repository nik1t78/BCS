import 'dotenv/config';
import express from 'express';
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const HOST = process.env.BOT_HOST || '127.0.0.1';
const PORT = Number(process.env.BOT_PORT || 4179);
const TOKEN = process.env.BOT_TOKEN || '';
const START_URL = process.env.SALUTEJAZZ_URL || 'https://salutejazz.ru/calls';
const PROFILE_DIR = path.resolve(root, process.env.BOT_PROFILE_DIR || '.browser-profile');
const WORKFLOW_FILE = path.resolve(root, process.env.BOT_WORKFLOW_FILE || 'workflow.json');

if (!['127.0.0.1', '::1', 'localhost'].includes(HOST)) {
  throw new Error('Для первого прототипа BOT_HOST должен быть loopback: 127.0.0.1');
}
if (TOKEN.length < 24 || TOKEN === 'change-this-to-a-long-random-secret') {
  throw new Error('Укажите BOT_TOKEN длиной не менее 24 символов в salutejazz-bot/.env');
}
if (!START_URL.startsWith('https://salutejazz.ru/')) {
  throw new Error('SALUTEJAZZ_URL должен вести на https://salutejazz.ru/');
}

const app = express();
app.disable('x-powered-by');

// Разрешаем браузерной админ-панели BCS обращаться к локальному агенту.
// Для домена production добавь его в BOT_ALLOWED_ORIGINS в локальном .env.
const configuredOrigins = (process.env.BOT_ALLOWED_ORIGINS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
app.use((req, res, next) => {
  const origin = req.get('origin');
  const localOrigin = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(origin || '');
  const allowed = !origin || configuredOrigins.includes(origin) || localOrigin;
  if (origin && allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type, x-bcs-agent-token');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.get('access-control-request-private-network') === 'true') {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
  }
  if (req.method === 'OPTIONS') return res.sendStatus(allowed ? 204 : 403);
  next();
});
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(root, 'public'), { index: 'index.html' }));

let context = null;
let page = null;
let training = false;
let actions = [];
let workflow = null;
const recorderInstalledPages = new WeakSet();
let lastLink = null;
let lastInvite = null;
const events = [];
let nextEventId = 1;
const agentInstanceId = crypto.randomUUID();

function logEvent(type, message, details = {}) {
  events.push({
    id: nextEventId++,
    type,
    message: String(message).slice(0, 300),
    timestamp: new Date().toISOString(),
    details
  });
  if (events.length > 150) events.shift();
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

app.get('/healthz', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, service: 'bcs-salutejazz-agent', host: HOST, port: PORT });
});

app.use('/api', (req, res, next) => {
  if (!safeEqual(req.get('x-bcs-agent-token'), TOKEN)) {
    return res.status(401).json({ ok: false, error: 'Неверный токен локального агента.' });
  }
  next();
});

function assertServicePage() {
  if (!page || page.isClosed()) throw new Error('Браузер не открыт. Нажмите «Открыть SaluteJazz».');
  const current = new URL(page.url());
  if (current.protocol !== 'https:' || !/(^|\.)salutejazz\.ru$/.test(current.hostname)) {
    throw new Error('Текущая страница не относится к salutejazz.ru. Откройте сервис и авторизуйтесь.');
  }
}

async function getAuthenticationState(target = page) {
  if (!target || target.isClosed()) return { authenticated: false, loginRequired: true };
  let current;
  try { current = new URL(target.url()); } catch { return { authenticated: false, loginRequired: true }; }
  if (current.protocol !== 'https:' || !/(^|\.)salutejazz\.ru$/.test(current.hostname)) {
    return { authenticated: false, loginRequired: true };
  }
  const loginFormVisible = await target.locator('form#kc-form-login').isVisible().catch(() => false);
  const loginUrl = /\/realms\/s2b\/login-actions\//i.test(current.pathname);
  const loginRequired = loginFormVisible || loginUrl;
  // Отсутствие формы Keycloak само по себе не доказывает вход:
  // приложение должно реально отрисовать экран списка встреч.
  const appReady = !loginRequired && /^\/calls\/?$/i.test(current.pathname)
    && await target.evaluate(() => {
      const root = document.querySelector('#root');
      return document.readyState !== 'loading'
        && Boolean(root && root.childElementCount > 0 && String(root.innerText || '').trim());
    }).catch(() => false);
  return { authenticated: Boolean(appReady), loginRequired, appReady: Boolean(appReady) };
}

async function assertAuthenticatedServicePage() {
  assertServicePage();
  const state = await getAuthenticationState();
  if (!state.authenticated) {
    if (state.loginRequired) {
      throw new Error('SaluteJazz ещё не авторизован. Войдите вручную в открытом окне браузера. Пароль и коды подтверждения бот не считывает.');
    }
    throw new Error('Не удалось подтвердить загрузку приложения SaluteJazz. После входа дождитесь экрана списка встреч и повторите действие.');
  }
}

async function openBrowser() {
  if (context && page && !page.isClosed()) return;
  if (context) await context.close().catch(() => {});
  context = null;
  page = null;
  await fs.mkdir(PROFILE_DIR, { recursive: true });
  context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    viewport: { width: 1440, height: 900 },
    acceptDownloads: false,
    args: ['--disable-features=Translate']
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://salutejazz.ru' });
  context.on('page', (newPage) => {
    installRecorder(newPage).catch((error) => {
      logEvent('recorder_error', 'Не удалось подключить запись действий к новой вкладке: ' + String(error.message || error).slice(0, 180));
    });
    newPage.on('framenavigated', (frame) => {
      if (frame !== newPage.mainFrame()) return;
      let url;
      try { url = new URL(newPage.url()); } catch { return; }
      if (url.protocol === 'https:' && (url.hostname === 'salutejazz.ru' || url.hostname.endsWith('.salutejazz.ru'))) {
        page = newPage;
        logEvent('navigation', 'Открыта страница SaluteJazz: ' + (url.pathname || '/'));
      }
    });
  });
  page = context.pages()[0] || await context.newPage();
  await installRecorder(page);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  logEvent('browser', 'Открыт браузер SaluteJazz. Требуется ручной вход пользователя.');
}

function recorderInit() {
  if (window.__bcsRecorderInstalled) return;
  window.__bcsRecorderInstalled = true;
  window.__bcsSeenFields = new Set();
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 180);
  const uniqueSelector = (selector) => {
    try { return document.querySelectorAll(selector).length === 1; } catch { return false; }
  };
  const cssEscape = (value) => {
    try { return CSS.escape(String(value)); } catch { return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&'); }
  };
  const selectorFor = (el) => {
    if (el.id && uniqueSelector('#' + cssEscape(el.id))) return '#' + cssEscape(el.id);
    for (const attr of ['data-testid', 'name', 'aria-label', 'placeholder']) {
      const value = el.getAttribute(attr);
      if (value) {
        const selector = '[' + attr + '="' + cssEscape(value) + '"]';
        if (uniqueSelector(selector)) return selector;
      }
    }
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      let part = node.tagName.toLowerCase();
      if (node.id) {
        part += '#' + cssEscape(node.id);
        parts.unshift(part);
        break;
      }
      const parent = node.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
        if (sameTag.length > 1) part += ':nth-of-type(' + (sameTag.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      const candidate = parts.join(' > ');
      if (uniqueSelector(candidate)) return candidate;
      node = parent;
    }
    return parts.join(' > ');
  };
  const fieldLabel = (el) => {
    const labelledBy = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)?.innerText || '').join(' ');
    const nativeLabel = el.labels ? Array.from(el.labels).map((item) => item.innerText).join(' ') : '';
    const wrapper = el.closest('label')?.innerText || '';
    const described = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)?.innerText || '').join(' ');
    return clean([nativeLabel, wrapper, labelledBy, el.getAttribute('aria-label'),
      el.getAttribute('placeholder'), el.getAttribute('name'), el.getAttribute('id'), described].join(' '));
  };
  const semanticFor = (el, label) => {
    const text = clean([label, el.getAttribute('type')].join(' ')).toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (/парол|password|одноразов|подтвержден|verification|otp|sms|телефон|e-mail|электронн.*почт/.test(text)) return '';
    if (/назван|тема|subject|title|имя встречи/.test(text)) return 'title';
    if (/описан|description/.test(text)) return 'description';
    if (type === 'date' || /дата|date/.test(text)) return 'date';
    if (type === 'time') {
      if (/оконч|заверш|конец|до |end|finish/.test(text)) return 'end_time';
      if (/начал|с |from|start/.test(text)) return 'start_time';
      const times = Array.from(document.querySelectorAll('input[type="time"]'));
      const index = times.indexOf(el);
      if (index === 0) return 'start_time';
      if (index === 1) return 'end_time';
    }
    if (/время.*начал|начал.*врем|начал|start.?time/.test(text)) return 'start_time';
    if (/время.*оконч|оконч.*врем|заверш|конец|end.?time/.test(text)) return 'end_time';
    return '';
  };
  const describe = (el, kind) => {
    if (!el || !el.tagName) return null;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (['password', 'email', 'tel', 'hidden', 'file'].includes(type)) return null;
    if (el.getAttribute('autocomplete') === 'one-time-code') return null;
    const label = fieldLabel(el);
    if (kind === 'fill' && /парол|password|одноразов|код подтверж|verification|otp|sms|телефон|e-mail|почт/.test(label.toLowerCase())) return null;
    const role = el.getAttribute('role') || (tag === 'button' ? 'button' : tag === 'a' ? 'link' : '');
    const name = clean(el.getAttribute('aria-label') || el.getAttribute('title') ||
      (['button', 'a'].includes(tag) ? el.innerText : ''));
    return {
      kind, selector: selectorFor(el), role, name, label,
      placeholder: clean(el.getAttribute('placeholder')),
      semantic: kind === 'fill' ? semanticFor(el, label) : '',
      tag
    };
  };
  const send = (action) => {
    if (action && typeof window.__bcsRecordAction === 'function') {
      try { window.__bcsRecordAction(action); } catch {}
    }
  };
  document.addEventListener('click', (event) => {
    if (!localStorage.getItem('bcs-salutejazz-recording')) return;
    const target = event.target;
    const el = target && target.closest ? target.closest(
      'button,a,[role="button"],[role="menuitem"],input[type="submit"],[data-testid]'
    ) : null;
    if (!el) return;
    const action = describe(el, 'click');
    if (action) send(action);
  }, true);
  const recordField = (event) => {
    if (!localStorage.getItem('bcs-salutejazz-recording')) return;
    const el = event.target;
    if (!el || !el.matches || !el.matches('input,textarea,select,[contenteditable="true"]')) return;
    const action = describe(el, 'fill');
    if (!action) return;
    const key = [action.selector, action.semantic, action.label].join('|');
    if (window.__bcsSeenFields.has(key)) return;
    window.__bcsSeenFields.add(key);
    send(action);
  };
  document.addEventListener('input', recordField, true);
  document.addEventListener('change', recordField, true);
  document.addEventListener('focusout', recordField, true);
}

async function installRecorder(target) {
  // openBrowser() installs the recorder once; training/start may call this again.
  // Playwright cannot expose the same binding twice on one Page.
  if (recorderInstalledPages.has(target)) return;
  recorderInstalledPages.add(target);
  try {
  const bindingReady = await target.evaluate(() => typeof window.__bcsRecordAction === 'function').catch(() => false);
  if (!bindingReady) {
    await target.exposeFunction('__bcsRecordAction', (action) => {
    if (!training || !action || typeof action !== 'object') return;
    const normalized = {
      kind: action.kind === 'fill' ? 'fill' : 'click',
      selector: String(action.selector || '').slice(0, 500),
      role: String(action.role || '').slice(0, 40),
      name: String(action.name || '').slice(0, 160),
      label: String(action.label || '').slice(0, 180),
      placeholder: String(action.placeholder || '').slice(0, 160),
      semantic: String(action.semantic || '').slice(0, 40),
      tag: String(action.tag || '').slice(0, 20)
    };
    // Поля фиксируем один раз, а клики сохраняем каждый раз: в мастере
    // создания встречи одна и та же кнопка «Далее» может нажиматься несколько раз.
    const duplicateField = normalized.kind === 'fill' && actions.some((item) =>
      item.kind === 'fill' && item.selector === normalized.selector &&
      item.semantic === normalized.semantic
    );
    if (duplicateField) return;
    actions.push(normalized);
    const label = normalized.semantic || normalized.name || normalized.label || normalized.kind || 'элемент';
    logEvent('training_step', 'Записан шаг обучения: ' + String(label).slice(0, 120), {
      kind: normalized.kind, semantic: normalized.semantic, count: actions.length
    });
    });
  }
  await target.addInitScript(recorderInit);
  // addInitScript действует только на последующие загрузки. Подключаем обработчики
  // также к уже открытому документу, иначе пользовательские действия теряются.
  await target.evaluate(recorderInit).catch(() => {});
  } catch (error) {
    recorderInstalledPages.delete(target);
    throw error;
  }
}
function resolveValue(semantic, meeting) {
  if (!semantic) return undefined;
  const value = meeting[semantic];
  return value === undefined || value === null ? undefined : String(value);
}

function parseInviteText(text) {
  const value = String(text || '').trim();
  const urls = value.match(/https:\/\/[^\s"'<>]+/g) || [];
  const url = urls.map((item) => item.replace(/[),.;]+$/, '')).find((item) => {
    try {
      const parsed = new URL(item);
      return parsed.protocol === 'https:' && /(^|\.)salutejazz\.ru$/.test(parsed.hostname);
    } catch { return false; }
  }) || '';
  const codeMatch = value.match(/(?:код\s+(?:видео)?встречи|код\s+встречи|meeting\s+code)\s*[:：]?\s*([A-Za-z0-9@._-]+)/i);
  const passwordMatch = value.match(/(?:пароль|password)\s*[:：]?\s*([^\s]+)/i);
  return { url, meetingCode: codeMatch?.[1] || '', meetingPassword: passwordMatch?.[1] || '' };
}

async function readInvitationDialog(target) {
  const readField = async (testId) => {
    const field = target.locator(`input[data-testid="${testId}"]`).first();
    if (!(await field.count().catch(() => 0))) return '';
    return field.inputValue({ timeout: 2500 }).catch(() => '');
  };
  const [urlValue, codeValue, passwordValue] = await Promise.all([
    readField('link'), readField('code'), readField('pass')
  ]);
  const url = String(urlValue || '').trim();
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !/(^|\\.)salutejazz\\.ru$/.test(parsed.hostname)) return null;
  } catch { return null; }
  return {
    url,
    meetingCode: String(codeValue || '').trim(),
    meetingPassword: String(passwordValue || '').trim(),
    inviteText: ''
  };
}

async function findInvite(target, baselineClipboard = '') {
  // В SaluteJazz реальные значения находятся в readonly input[data-testid=link|code|pass].
  // Считываем их напрямую из окна приглашения, не полагаясь на текст буфера обмена.
  const dialogInvite = await readInvitationDialog(target).catch(() => null);
  if (dialogInvite) return dialogInvite;
  try {
    const clipboard = (await target.evaluate(() => navigator.clipboard.readText())).trim();
    if (clipboard && clipboard !== baselineClipboard) {
      const invite = parseInviteText(clipboard);
      if (invite.url) return { ...invite, inviteText: '' };
    }
  } catch {}
  try {
    const body = await target.locator('body').innerText({ timeout: 3000 });
    const invite = parseInviteText(body);
    if (invite.url) return { ...invite, inviteText: '' };
  } catch {}
  return null;
}

async function locatorFor(target, action) {
  if (action.role && action.name) {
    const byRole = target.getByRole(action.role, { name: action.name, exact: true }).first();
    if (await byRole.count().catch(() => 0)) return byRole;
  }
  if (action.label) {
    const byLabel = target.getByLabel(action.label, { exact: true }).first();
    if (await byLabel.count().catch(() => 0)) return byLabel;
  }
  if (action.placeholder) {
    const byPlaceholder = target.getByPlaceholder(action.placeholder, { exact: true }).first();
    if (await byPlaceholder.count().catch(() => 0)) return byPlaceholder;
  }
  if (action.selector) {
    const bySelector = target.locator(action.selector).first();
    if (await bySelector.count().catch(() => 0)) return bySelector;
  }
  throw new Error('Не удалось найти элемент из шага обучения: ' + (action.name || action.label || action.selector));
}

async function replay(meeting) {
  await assertAuthenticatedServicePage();
  if (!workflow || !Array.isArray(workflow.actions) || workflow.actions.length === 0) {
    throw new Error('Сначала запишите последовательность действий в режиме обучения.');
  }
  if (!meeting || typeof meeting !== 'object') throw new Error('Не получены данные встречи BCS.');
  const hasCopyStep = workflow.actions.some((action) =>
    action.kind === 'click' && /копир|ссыл|приглаш|copy|link|invite/i.test([action.name, action.label, action.selector].join(' '))
  );
  if (!hasCopyStep) {
    throw new Error('В обучении нет шага «Скопировать приглашение». Запишите сценарий до появления окна «Пригласить участников» и нажмите эту кнопку.');
  }
  let baselineClipboard = '';
  try { baselineClipboard = (await page.evaluate(() => navigator.clipboard.readText())).trim(); } catch {}
  lastLink = null;
  lastInvite = null;
  logEvent('create_started', 'Начато создание ссылки для встречи: ' + String(meeting.title || 'Без названия').slice(0, 120));
  for (let index = 0; index < workflow.actions.length; index++) {
    const action = workflow.actions[index];
    const actionLabel = action.semantic || action.name || action.label || action.selector || action.kind;
    logEvent('create_step', `Шаг ${index + 1}/${workflow.actions.length}: ${action.kind === 'fill' ? 'заполнение поля' : 'нажатие'} — ${String(actionLabel).slice(0, 100)}`);
    if (action.kind === 'fill') {
      const value = resolveValue(action.semantic, meeting);
      if (value === undefined) continue;
      const locator = await locatorFor(page, action);
      await locator.fill(value, { timeout: 10000 });
      logEvent('create_step_done', 'Поле заполнено: ' + String(action.semantic || action.label || 'значение').slice(0, 100));
      continue;
    }
    const locator = await locatorFor(page, action);
    await locator.click({ timeout: 15000 });
    logEvent('create_step_done', 'Нажата кнопка: ' + String(action.name || action.label || 'кнопка').slice(0, 100));
    const label = (action.name + ' ' + action.label + ' ' + action.selector).toLowerCase();
    if (/копир|ссыл|приглаш|copy|link|invite/.test(label)) {
      await page.waitForTimeout(500);
      lastInvite = await findInvite(page, baselineClipboard);
      lastLink = lastInvite?.url || null;
      if (lastLink) break;
    }
  }
  if (!lastInvite) lastInvite = await findInvite(page, baselineClipboard);
  lastLink = lastInvite?.url || null;
  if (!lastLink) {
    const hasInvitationDialog = await page.locator('[data-testid="link"], [data-testid="code"], [data-testid="pass"]').count().catch(() => 0);
    throw new Error(hasInvitationDialog
      ? 'Окно приглашения найдено, но адрес видеовстречи пуст. Проверьте создание встречи в SaluteJazz.'
      : 'Не найдено окно «Пригласить участников». Проверьте записанный сценарий: после создания встречи должно открыться окно с адресом, кодом и паролем.');
  }
  logEvent('link_found', 'Адрес видеовстречи получен из окна SaluteJazz.', {
    hasCode: Boolean(lastInvite.meetingCode),
    hasPassword: Boolean(lastInvite.meetingPassword)
  });
  return lastInvite;
}

app.get('/api/status', async (req, res) => {
  const browserOpen = Boolean(context && page && !page.isClosed());
  const authState = browserOpen ? await getAuthenticationState() : { authenticated: false, loginRequired: true, appReady: false };
  res.json({
    ok: true,
    browserOpen,
    pageUrl: browserOpen ? page.url() : null,
    authenticated: authState.authenticated,
    loginRequired: authState.loginRequired,
    appReady: Boolean(authState.appReady),
    training,
    recordedActions: training ? actions.length : (workflow?.actions?.length || actions.length),
    workflowReady: Boolean(workflow && workflow.actions && workflow.actions.length),
    lastLink
  });
});

app.get('/api/events', (req, res) => {
  const after = Math.max(0, Number(req.query.after || 0));
  res.json({
    ok: true,
    agentId: agentInstanceId,
    events: events.filter((event) => event.id > after),
    lastEventId: nextEventId - 1
  });
});

app.get('/api/workflow', (req, res) => {
  const safeActions = Array.isArray(workflow?.actions)
    ? workflow.actions.map(({ kind, semantic, name, label, selector }) => ({
        kind, semantic, name, label, selector
      }))
    : [];
  res.json({ ok: true, ready: safeActions.length > 0, actions: safeActions });
});

app.post('/api/browser/open', async (req, res) => {
  try {
    await openBrowser();
    res.json({ ok: true, message: 'Браузер открыт. Войдите в SaluteJazz вручную.' });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

app.post('/api/training/start', async (req, res) => {
  try {
    await assertAuthenticatedServicePage();
    actions = [];
    training = true;
    logEvent('training_started', 'Режим обучения включён. Покажите создание тестовой встречи и копирование ссылки.');
    await installRecorder(page);
    const recorderReady = await page.evaluate(() => typeof window.__bcsRecordAction === 'function');
    if (!recorderReady) throw new Error('Обработчик записи не подключён к браузеру. Закройте окно SaluteJazz, перезапустите локальный агент и повторите попытку.');
    await page.evaluate(() => {
      localStorage.setItem('bcs-salutejazz-recording', '1');
      window.__bcsSeenFields = new Set();
    });
    logEvent('training_ready', 'Запись подключена к текущей странице. Действия будут отображаться в журнале сразу.');
    res.json({ ok: true, message: 'Обучение начато. Проверьте, что счётчик шагов меняется после каждого действия.' });
  } catch (error) {
    training = false;
    logEvent('training_error', 'Не удалось начать обучение: ' + String(error.message || error).slice(0, 220));
    res.status(400).json({ ok: false, error: error.message });
  }
});

app.post('/api/training/stop', async (req, res) => {
  try {
    if (page && !page.isClosed()) {
      await page.evaluate(() => localStorage.removeItem('bcs-salutejazz-recording')).catch(() => {});
    }
    training = false;
    if (actions.length < 2) {
      logEvent('training_invalid', 'Обучение не сохранено: записано слишком мало действий.', { recordedActions: actions.length });
      throw new Error('Записано слишком мало действий. Проверьте журнал: если шаги не появляются, запись не подключена к текущей вкладке SaluteJazz.');
    }
    const hasCopy = actions.some((action) => action.kind === 'click'
      && (/копир|ссыл|приглаш|поделит|copy|link|invite/i.test([action.name, action.label, action.selector].join(' '))
        || /copyinvite/i.test(action.selector)));
    const hasCreate = actions.some((action) => action.kind === 'click'
      && /создат|начать|нов.*встреч|create|start.*meeting/i.test([action.name, action.label, action.selector].join(' ')));
    if (!hasCopy || actions.filter((action) => action.kind === 'click').length < 2) {
      const parts = [];
      if (!hasCreate) parts.push('не записано создание/открытие встречи');
      if (!hasCopy) parts.push('не записано нажатие «Скопировать приглашение»');
      logEvent('training_invalid', 'Обучение неполное: ' + parts.join('; '), { hasCreate, hasCopy });
      return res.status(422).json({
        ok: false,
        recordedActions: actions.length,
        hasCreate,
        hasCopy,
        error: 'Сценарий не сохранён: ' + parts.join('; ')
          + '. Покажите боту полный путь от списка встреч до окна «Пригласить участников». Поля даты/времени в окне приглашения не требуются.'
      });
    }
    workflow = { version: 2, createdAt: new Date().toISOString(), actions };
    await fs.writeFile(WORKFLOW_FILE, JSON.stringify(workflow, null, 2), { mode: 0o600 });
    logEvent('training_saved', 'Обучение сохранено. Записано шагов: ' + actions.length, { recordedActions: actions.length });
    res.json({ ok: true, recordedActions: actions.length, message: 'Последовательность сохранена. Значения полей и пароли не записывались.' });
  } catch (error) {
    training = false;
    res.status(400).json({ ok: false, error: error.message });
  }
});

app.post('/api/meeting/create', async (req, res) => {
  try {
    const invite = await replay(req.body || {});
    res.json({
      ok: true,
      link: invite.url,
      meetingCode: invite.meetingCode || null,
      meetingPassword: invite.meetingPassword || null,
      inviteText: '',
      inviteComplete: Boolean(invite.meetingCode && invite.meetingPassword),
      message: invite.meetingCode && invite.meetingPassword
        ? 'Получены адрес, код и пароль из окна приглашения.'
        : 'Адрес получен; код или пароль не удалось прочитать из окна приглашения.'
    });
  } catch (error) {
    logEvent('error', 'Ошибка создания ссылки: ' + String(error.message || error).slice(0, 250));
    res.status(422).json({ ok: false, error: error.message });
  }
});

app.post('/api/browser/close', async (req, res) => {
  try {
    training = false;
    if (context) await context.close();
    logEvent('browser_closed', 'Браузер закрыт. Локальный профиль авторизации сохранён.');
    context = null;
    page = null;
    res.json({ ok: true, message: 'Браузер закрыт. Профиль авторизации сохранён локально.' });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

app.listen(PORT, HOST, async () => {
  try {
    const parsed = new URL(START_URL);
    if (parsed.hostname !== 'salutejazz.ru') throw new Error('URL сервиса не прошёл проверку.');
    try {
      const raw = await fs.readFile(WORKFLOW_FILE, 'utf8');
      workflow = JSON.parse(raw);
    } catch {}
    console.log('BCS SaluteJazz Agent: http://' + HOST + ':' + PORT);
    console.log('Откройте локальную панель, введите BOT_TOKEN из .env и нажмите «Открыть SaluteJazz».');
    console.log('Браузер не запускается автоматически; пароль и коды подтверждения не считываются.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
});
