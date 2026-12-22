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
  const localOrigin = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin || '');
  const allowed = !origin || configuredOrigins.includes(origin) || localOrigin;
  if (origin && allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type, x-bcs-agent-token');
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
let lastLink = null;
let lastInvite = null;
const events = [];
let nextEventId = 1;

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
    page = newPage;
    installRecorder(newPage).catch(() => {});
  });
  page = context.pages()[0] || await context.newPage();
  await installRecorder(page);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  logEvent('browser', 'Открыт браузер SaluteJazz. Требуется ручной вход пользователя.');
}

async function installRecorder(target) {
  await target.exposeFunction('__bcsRecordAction', (action) => {
    if (training && action && typeof action === 'object') {
      actions.push({
        kind: action.kind === 'fill' ? 'fill' : 'click',
        selector: String(action.selector || '').slice(0, 500),
        role: String(action.role || '').slice(0, 40),
        name: String(action.name || '').slice(0, 160),
        label: String(action.label || '').slice(0, 160),
        placeholder: String(action.placeholder || '').slice(0, 160),
        semantic: String(action.semantic || '').slice(0, 40),
        tag: String(action.tag || '').slice(0, 20)
      });
      const label = action.semantic || action.name || action.label || action.kind || 'элемент';
      logEvent('training_step', 'Записан шаг обучения: ' + String(label).slice(0, 120), {
        kind: action.kind === 'fill' ? 'fill' : 'click',
        semantic: String(action.semantic || '').slice(0, 40)
      });
    }
  }).catch(() => {});
  await target.addInitScript(() => {
    if (window.__bcsRecorderInstalled) return;
    window.__bcsRecorderInstalled = true;
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    const selectorFor = (el) => {
      const unique = (selector) => {
        try { return document.querySelectorAll(selector).length === 1; } catch { return false; }
      };
      if (el.id) return '#' + CSS.escape(el.id);
      for (const attr of ['data-testid', 'name', 'aria-label', 'placeholder']) {
        const value = el.getAttribute(attr);
        if (value) {
          const selector = '[' + attr + '="' + CSS.escape(value) + '"]';
          if (unique(selector)) return selector;
        }
      }
      const parts = [];
      let node = el;
      while (node && node.nodeType === 1 && node !== document.documentElement) {
        let part = node.tagName.toLowerCase();
        if (node.id) {
          part += '#' + CSS.escape(node.id);
          parts.unshift(part);
          break;
        }
        const parent = node.parentElement;
        if (parent) {
          const sameTag = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
          if (sameTag.length > 1) part += ':nth-of-type(' + (sameTag.indexOf(node) + 1) + ')';
        }
        parts.unshift(part);
        const selector = parts.join(' > ');
        if (unique(selector)) return selector;
        node = parent;
      }
      return parts.join(' > ');
    };
    const semanticFor = (el, label) => {
      const s = clean([label, el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('name')].join(' ')).toLowerCase();
      if (/назван|тема|title/.test(s)) return 'title';
      if (/описан|description/.test(s)) return 'description';
      if (/дата/.test(s)) return 'date';
      if (/начал|start.?time/.test(s)) return 'start_time';
      if (/окончан|завершен|конец|end.?time/.test(s)) return 'end_time';
      return '';
    };
    const describe = (el, kind) => {
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['password', 'email', 'tel', 'hidden', 'file'].includes(type)) return null;
      if (el.closest('form') && /парол|password|код подтверж|одноразов|otp|sms|телефон|e-mail|почт/.test(clean(el.closest('form').innerText).toLowerCase()) && kind === 'fill') return null;
      const label = el.labels && el.labels.length ? clean(el.labels[0].innerText) : '';
      const role = el.getAttribute('role') || (tag === 'button' ? 'button' : tag === 'a' ? 'link' : '');
      const name = clean(el.getAttribute('aria-label') || el.getAttribute('title') || (['button', 'a'].includes(tag) ? el.innerText : ''));
      return {
        kind,
        selector: selectorFor(el),
        role,
        name,
        label,
        placeholder: clean(el.getAttribute('placeholder')),
        semantic: semanticFor(el, label),
        tag
      };
    };
    document.addEventListener('click', (event) => {
      if (!localStorage.getItem('bcs-salutejazz-recording')) return;
      const el = event.target && event.target.closest ? event.target.closest('button,a,[role="button"],input[type="submit"]') : null;
      if (!el) return;
      const action = describe(el, 'click');
      if (action) window.__bcsRecordAction(action);
    }, true);
    const recordField = (event) => {
      if (!localStorage.getItem('bcs-salutejazz-recording')) return;
      const el = event.target;
      if (!el || !el.matches || !el.matches('input,textarea,select,[contenteditable="true"]')) return;
      const action = describe(el, 'fill');
      if (!action) return;
      const key = [action.selector, action.semantic].join('|');
      if (el.__bcsLastRecordedKey === key) return;
      el.__bcsLastRecordedKey = key;
      window.__bcsRecordAction(action);
    };
    document.addEventListener('input', recordField, true);
    document.addEventListener('change', recordField, true);
    document.addEventListener('focusout', recordField, true);
  });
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
  const codeMatch = value.match(/(?:код\s+(?:видео)?встречи|код\s+встречи|meeting\s+code)\s*[:：]?\s*([A-Za-z0-9-]+)/i);
  const passwordMatch = value.match(/(?:пароль|password)\s*[:：]?\s*([^\s]+)/i);
  return { url, meetingCode: codeMatch?.[1] || '', meetingPassword: passwordMatch?.[1] || '', inviteText: value.slice(0, 5000) };
}

async function findInvite(target, baselineClipboard = '') {
  try {
    const clipboard = (await target.evaluate(() => navigator.clipboard.readText())).trim();
    if (clipboard && clipboard !== baselineClipboard) {
      const invite = parseInviteText(clipboard);
      if (invite.url) return invite;
    }
  } catch {}
  try {
    const body = await target.locator('body').innerText({ timeout: 3000 });
    const invite = parseInviteText(body);
    if (invite.url) return invite;
  } catch {}
  try {
    const links = await target.locator('a[href^="https://"]').evaluateAll((els) => els.map((el) => el.href));
    for (const href of links) {
      const invite = parseInviteText(href);
      if (invite.url) return invite;
    }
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
  assertServicePage();
  if (!workflow || !Array.isArray(workflow.actions) || workflow.actions.length === 0) {
    throw new Error('Сначала запишите последовательность действий в режиме обучения.');
  }
  const required = ['title', 'date', 'start_time', 'end_time'];
  for (const key of required) {
    if (!meeting[key]) throw new Error('Не передано обязательное поле встречи: ' + key);
  }
  const missingSteps = required.filter((key) => !workflow.actions.some((action) => action.kind === 'fill' && action.semantic === key));
  if (missingSteps.length) {
    throw new Error('Обучение не распознало поля: ' + missingSteps.join(', ') + '. Повторите обучение и используйте подписанные поля темы, даты и времени.');
  }
  const hasCopyStep = workflow.actions.some((action) =>
    action.kind === 'click' && /копир|ссыл|приглаш|copy|link|invite/i.test([action.name, action.label, action.selector].join(' '))
  );
  if (!hasCopyStep) {
    throw new Error('В обучении нет шага копирования ссылки. Повторите обучение и нажмите кнопку «Копировать ссылку» в SaluteJazz.');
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
      await page.waitForTimeout(700);
      lastInvite = await findInvite(page, baselineClipboard);
      lastLink = lastInvite?.url || null;
      if (lastLink) break;
    }
  }
  if (!lastInvite) lastInvite = await findInvite(page, baselineClipboard);
  lastLink = lastInvite?.url || null;
  if (!lastLink) throw new Error('Не удалось получить приглашение. Проверьте, что сценарий нажимает «Скопировать приглашение», затем повторите тест.');
  logEvent('link_found', 'Приглашение SaluteJazz получено.', { hasCode: Boolean(lastInvite.meetingCode), hasPassword: Boolean(lastInvite.meetingPassword) });
  return lastInvite;
}

app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    browserOpen: Boolean(context && page && !page.isClosed()),
    pageUrl: page && !page.isClosed() ? page.url() : null,
    training,
    recordedActions: training ? actions.length : (workflow?.actions?.length || actions.length),
    workflowReady: Boolean(workflow && workflow.actions && workflow.actions.length),
    lastLink
  });
});

app.get('/api/events', (req, res) => {
  const after = Number(req.query.after || 0);
  res.json({ ok: true, events: events.filter((event) => event.id > after) });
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
    assertServicePage();
    actions = [];
    training = true;
    logEvent('training_started', 'Режим обучения включён. Покажите создание тестовой встречи и копирование ссылки.');
    await page.evaluate(() => {
      localStorage.setItem('bcs-salutejazz-recording', '1');
    });
    res.json({ ok: true, message: 'Обучение начато. Покажите создание встречи и копирование ссылки.' });
  } catch (error) {
    training = false;
    res.status(400).json({ ok: false, error: error.message });
  }
});

app.post('/api/training/stop', async (req, res) => {
  try {
    if (page && !page.isClosed()) {
      await page.evaluate(() => localStorage.removeItem('bcs-salutejazz-recording')).catch(() => {});
    }
    training = false;
    if (actions.length < 2) throw new Error('Записано слишком мало действий. Повторите обучение после входа в аккаунт.');
    const required = ['title', 'date', 'start_time', 'end_time'];
    const missing = required.filter((key) => !actions.some((action) => action.kind === 'fill' && action.semantic === key));
    const hasCopy = actions.some((action) => action.kind === 'click' && /копир|приглаш|copy|invite/i.test([action.name, action.label, action.selector].join(' ')));
    if (missing.length || !hasCopy) {
      const parts = [];
      if (missing.length) parts.push('не распознаны поля: ' + missing.join(', '));
      if (!hasCopy) parts.push('не записано нажатие «Скопировать приглашение»');
      logEvent('training_invalid', 'Обучение неполное: ' + parts.join('; '), { missing, hasCopy });
      return res.status(422).json({ ok: false, recordedActions: actions.length, missing, hasCopy, error: 'Обучение записало действия, но сценарий пока непригоден: ' + parts.join('; ') + '. Измените поля темы, даты и времени, затем нажмите «Скопировать приглашение».' });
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
    res.json({ ok: true, link: invite.url, meetingCode: invite.meetingCode || null, meetingPassword: invite.meetingPassword || null, inviteText: invite.inviteText || null, inviteComplete: Boolean(invite.meetingCode && invite.meetingPassword), message: invite.meetingCode && invite.meetingPassword ? 'Приглашение получено: ссылка, код и пароль.' : 'Ссылка получена, но код или пароль не извлечён из приглашения.' });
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
