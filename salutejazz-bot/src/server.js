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
      const normalized = {
        kind: action.kind === 'fill' ? 'fill' : 'click',
        selector: String(action.selector || '').slice(0, 500),
        role: String(action.role || '').slice(0, 40),
        name: String(action.name || '').slice(0, 160),
        label: String(action.label || '').slice(0, 160),
        placeholder: String(action.placeholder || '').slice(0, 160),
        semantic: String(action.semantic || '').slice(0, 40),
        tag: String(action.tag || '').slice(0, 20)
      };
      // Deduplicate input/change/focusout events for the same unchanged descriptor.
      const previous = actions[actions.length - 1];
      if (!previous || JSON.stringify(previous) !== JSON.stringify(normalized)) actions.push(normalized);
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
      if (/назван|тема|title|subject/.test(s)) return 'title';
      if (/описан|description/.test(s)) return 'description';
      if (/дата/.test(s)) return 'date';
      if (/врем.*начал|начал.*врем|начал|start.?time|from/.test(s)) return 'start_time';
      if (/врем.*оконч|оконч.*врем|окончан|завершен|конец|end.?time|to/.test(s)) return 'end_time';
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
      if (!el || !el.matches || !el.matches('input:not([type="password"]):not([type="email"]):not([type="tel"]):not([type="hidden"]):not([type="file"]),textarea,select,[contenteditable="true"]')) return;
      const action = describe(el, 'fill');
      if (action) window.__bcsRecordAction(action);
    };
    // Framework controls may dispatch input before change; values are never read.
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

async function findLink(target, baseline = { clipboard: '', links: [], bodyUrls: [] }) {
  const candidates = [];
  try {
    const clipboard = (await target.evaluate(() => navigator.clipboard.readText())).trim();
    if (clipboard && clipboard !== baseline.clipboard) {
      const copiedUrls = clipboard.match(/https:\/\/[^\s"'<>]+/g) || [clipboard];
      candidates.push(...copiedUrls);
    }
  } catch {}
  try {
    const domLinks = await target.locator('a[href^="https://"]').evaluateAll((els) => els.map((el) => el.href));
    candidates.push(...domLinks.filter((url) => !baseline.links.includes(url)));
  } catch {}
  try {
    const body = await target.locator('body').innerText({ timeout: 3000 });
    const matches = body.match(/https:\/\/[^\s"'<>]+/g) || [];
    candidates.push(...matches.filter((url) => !baseline.bodyUrls.includes(url)));
  } catch {}
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate.replace(/[),.;]+$/, ''));
      if (url.protocol === 'https:' && /(^|\.)salutejazz\.ru$/.test(url.hostname) && !url.pathname.endsWith('/calls')) {
        return url.toString();
      }
    } catch {}
  }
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
  const baseline = { clipboard: '', links: [], bodyUrls: [] };
  try { baseline.clipboard = (await page.evaluate(() => navigator.clipboard.readText())).trim(); } catch {}
  try { baseline.links = await page.locator('a[href^="https://"]').evaluateAll((els) => els.map((el) => el.href)); } catch {}
  try {
    const body = await page.locator('body').innerText({ timeout: 3000 });
    baseline.bodyUrls = body.match(/https:\/\/[^\s"'<>]+/g) || [];
  } catch {}
  lastLink = null;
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
      lastLink = await findLink(page, baseline);
      if (lastLink) break;
    }
  }
  if (!lastLink) lastLink = await findLink(page, baseline);
  if (!lastLink) throw new Error('Последовательность выполнена, но ссылка не найдена. Повторите обучение и покажите кнопку копирования ссылки.');
  logEvent('link_found', 'Получена ссылка SaluteJazz.', { link: lastLink });
  return lastLink;
}

app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    browserOpen: Boolean(context && page && !page.isClosed()),
    pageUrl: page && !page.isClosed() ? page.url() : null,
    training,
    recordedActions: training ? actions.length : (workflow?.actions?.length || actions.length),
    workflowReady: Boolean(workflow && Array.isArray(workflow.actions)
      && ['title', 'date', 'start_time', 'end_time'].every((key) => workflow.actions.some((action) => action.kind === 'fill' && action.semantic === key))
      && workflow.actions.some((action) => action.kind === 'click' && /копир|ссыл|приглаш|copy|link|invite/i.test([action.name, action.label, action.selector].join(' ')))),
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
  const required = ['title', 'date', 'start_time', 'end_time'];
  const missingFields = required.filter((key) => !safeActions.some((action) => action.kind === 'fill' && action.semantic === key));
  const hasCopyStep = safeActions.some((action) => action.kind === 'click' && /копир|ссыл|приглаш|copy|link|invite/i.test([action.name, action.label, action.selector].join(' ')));
  res.json({ ok: true, ready: safeActions.length > 0 && missingFields.length === 0 && hasCopyStep, actions: safeActions, missingFields, hasCopyStep });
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
    const missingFields = required.filter((key) => !actions.some((action) => action.kind === 'fill' && action.semantic === key));
    const hasCopyStep = actions.some((action) => action.kind === 'click' && /копир|ссыл|приглаш|copy|link|invite/i.test([action.name, action.label, action.selector].join(' ')));
    if (missingFields.length || !hasCopyStep) {
      const details = [];
      if (missingFields.length) details.push('не распознаны поля: ' + missingFields.join(', '));
      if (!hasCopyStep) details.push('не распознано нажатие кнопки копирования/получения ссылки');
      logEvent('training_incomplete', 'Обучение не завершено: ' + details.join('; '), { recordedActions: actions.length, missingFields, hasCopyStep });
      return res.status(422).json({ ok: false, ready: false, recordedActions: actions.length, missingFields, hasCopyStep, message: 'Шаги записаны, но бот пока не готов: ' + details.join('; ') + '. Поля должны иметь понятные подписи; нажмите кнопку копирования ссылки.' });
    }
    workflow = { version: 2, createdAt: new Date().toISOString(), actions };
    await fs.writeFile(WORKFLOW_FILE, JSON.stringify(workflow, null, 2), { mode: 0o600 });
    logEvent('training_saved', 'Обучение сохранено и проверено. Шагов: ' + actions.length, { recordedActions: actions.length });
    res.json({ ok: true, ready: true, recordedActions: actions.length, message: 'Обучение сохранено и проверено. Значения полей и пароли не записывались.' });
  } catch (error) {
    training = false;
    res.status(400).json({ ok: false, error: error.message });
  }
});

app.post('/api/meeting/create', async (req, res) => {
  try {
    const link = await replay(req.body || {});
    res.json({ ok: true, link, message: 'Ссылка SaluteJazz получена.' });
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
