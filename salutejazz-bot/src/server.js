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
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(root, 'public'), { index: 'index.html' }));

let context = null;
let page = null;
let training = false;
let actions = [];
let workflow = null;
let lastLink = null;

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
  if (context) return;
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
    }
  }).catch(() => {});
  await target.addInitScript(() => {
    if (window.__bcsRecorderInstalled) return;
    window.__bcsRecorderInstalled = true;
    const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    const selectorFor = (el) => {
      if (el.id) return '#' + CSS.escape(el.id);
      for (const attr of ['data-testid', 'name', 'aria-label', 'placeholder']) {
        const value = el.getAttribute(attr);
        if (value) return '[' + attr + '="' + CSS.escape(value) + '"]';
      }
      return el.tagName.toLowerCase();
    };
    const semanticFor = (el, label) => {
      const s = clean([label, el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('name')].join(' ')).toLowerCase();
      if (/назван|тема|title/.test(s)) return 'title';
      if (/описан|description/.test(s)) return 'description';
      if (/дата/.test(s)) return 'date';
      if (/начал|start.?time/.test(s)) return 'start_time';
      if (/окончан|завершен|конец|end.?time/.test(s)) return 'end_time';
      if (/участник|приглашенн|participant/.test(s)) return 'participants';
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
    document.addEventListener('change', (event) => {
      if (!localStorage.getItem('bcs-salutejazz-recording')) return;
      const el = event.target;
      if (!el || !el.matches || !el.matches('input,textarea,select')) return;
      const action = describe(el, 'fill');
      if (action) window.__bcsRecordAction(action);
    }, true);
  });
}

function resolveValue(semantic, meeting) {
  if (!semantic) return undefined;
  const value = meeting[semantic];
  return value === undefined || value === null ? undefined : String(value);
}

async function findLink(target) {
  const candidates = [];
  try {
    const clipboard = await target.evaluate(() => navigator.clipboard.readText());
    if (clipboard) candidates.push(clipboard.trim());
  } catch {}
  try {
    const domLinks = await target.locator('a[href^="https://"]').evaluateAll((els) => els.map((el) => el.href));
    candidates.push(...domLinks);
  } catch {}
  try {
    const body = await target.locator('body').innerText({ timeout: 3000 });
    const matches = body.match(/https:\/\/[^\s"'<>]+/g) || [];
    candidates.push(...matches);
  } catch {}
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate.replace(/[),.;]+$/, ''));
      if (url.protocol === 'https:' && /(^|\.)salutejazz\.ru$|(^|\.)jazz\.sber\.ru$|(^|\.)sberjazz\.ru$/.test(url.hostname) && !url.pathname.endsWith('/calls')) {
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
  lastLink = null;
  for (const action of workflow.actions) {
    if (action.kind === 'fill') {
      const value = resolveValue(action.semantic, meeting);
      if (value === undefined) continue;
      const locator = await locatorFor(page, action);
      await locator.fill(value, { timeout: 10000 });
      continue;
    }
    const locator = await locatorFor(page, action);
    await locator.click({ timeout: 15000 });
    const label = (action.name + ' ' + action.label + ' ' + action.selector).toLowerCase();
    if (/копир|ссыл|приглаш|copy|link|invite/.test(label)) {
      await page.waitForTimeout(700);
      lastLink = await findLink(page);
      if (lastLink) break;
    }
  }
  if (!lastLink) lastLink = await findLink(page);
  if (!lastLink) throw new Error('Последовательность выполнена, но ссылка не найдена. Повторите обучение и покажите кнопку копирования ссылки.');
  return lastLink;
}

app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    browserOpen: Boolean(context),
    pageUrl: page && !page.isClosed() ? page.url() : null,
    training,
    recordedActions: actions.length,
    workflowReady: Boolean(workflow && workflow.actions && workflow.actions.length),
    lastLink
  });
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
    workflow = { version: 1, createdAt: new Date().toISOString(), actions };
    await fs.writeFile(WORKFLOW_FILE, JSON.stringify(workflow, null, 2), { mode: 0o600 });
    res.json({ ok: true, recordedActions: actions.length, message: 'Последовательность сохранена. Значения полей и пароли не записывались.' });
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
    res.status(422).json({ ok: false, error: error.message });
  }
});

app.post('/api/browser/close', async (req, res) => {
  try {
    training = false;
    if (context) await context.close();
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
