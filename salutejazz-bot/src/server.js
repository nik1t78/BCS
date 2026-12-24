import 'dotenv/config';
import express from 'express';
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const HOST = process.env.BOT_HOST || '0.0.0.0';
const PORT = Number(process.env.BOT_PORT || 4179);
const TOKEN = process.env.BOT_TOKEN || '';
const START_URL = process.env.SALUTEJAZZ_URL || 'https://salutejazz.ru/calls';
const PROFILE_DIR = path.resolve(process.env.BOT_PROFILE_DIR || '/data/profile');
const WORKFLOW_FILE = path.resolve(process.env.BOT_WORKFLOW_FILE || '/data/workflow.json');

if (TOKEN.length < 24 || TOKEN === 'change-this-to-a-long-random-secret') {
  throw new Error('Укажите BOT_TOKEN длиной не менее 24 символов в salutejazz-bot/.env');
}
if (!START_URL.startsWith('https://salutejazz.ru/')) {
  throw new Error('SALUTEJAZZ_URL должен вести на https://salutejazz.ru/');
}

const app = express();
app.disable('x-powered-by');

// Доступ к агенту только из внутренней Docker-сети; CORS не используется.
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
  const appReady = !loginRequired && /^\/calls(?:\/.*)?$/i.test(current.pathname)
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
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password
        && (parsed.hostname === 'salutejazz.ru' || parsed.hostname.endsWith('.salutejazz.ru'))
        && !/\/realms\/|login-actions/i.test(parsed.pathname)
        && !/^\/calls?\/?$/i.test(parsed.pathname);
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
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password
      || !(parsed.hostname === 'salutejazz.ru' || parsed.hostname.endsWith('.salutejazz.ru'))
      || /\\/realms\\/|login-actions/i.test(parsed.pathname)
      || /^\\/calls?\\/?$/i.test(parsed.pathname)) return null;
