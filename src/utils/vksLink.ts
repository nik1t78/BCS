/**
 * Утилиты ссылок ВКС. Новые конференции создаются только через Яндекс Телемост.
 * Старые ссылки сохраняются как исторические и открываются без преобразования,
 * чтобы не ломать уже отправленные приглашения.
 */
export const VKS_LINK_BASE = "https://telemost.yandex.ru/";

export function randomVksRoomCode(_length = 8): string { return ""; }
export function randomVksPassword(_length = 16): string { return ""; }

/** Локальные фиктивные ссылки больше не генерируются — ссылку выдаёт API Яндекса. */
export function generateVksLink(): string { return ""; }

export function sanitizeVksLink(link?: string | null): string {
  if (!link) return "";
  const value = String(link).trim().replace(/[\u0000-\u001F\u007F\u200B\uFEFF]/g, "");
  const candidate = /^(?:https?:\/\/)?(?:telemost\.yandex\.ru|salutejazz\.ru)\//i.test(value)
    ? (/^https?:\/\//i.test(value) ? value : "https://" + value)
    : value;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" || url.username || url.password) return value;
    if (!["telemost.yandex.ru", "salutejazz.ru"].includes(url.hostname.toLowerCase())) return value;
    return url.toString();
  } catch {
    return value;
  }
}

export function normalizeVksLink(link: string): string {
  return sanitizeVksLink(link) || link;
}

/** Распознаёт Яндекс Телемост и поддерживает открытие ранее сохранённых ссылок. */
export function isVksLink(link?: string | null): boolean {
  if (!link) return false;
  try {
    const url = new URL(sanitizeVksLink(link));
    return url.protocol === "https:" && ["telemost.yandex.ru", "salutejazz.ru"].includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function buildJoinUrl(\n  link?: string | null,\n  _meetingPassword?: string | null,\n  _extra?: { description?: string | null; note?: string | null } | null\n): string {
  return link ? sanitizeVksLink(link) || link : "";
}

export function extractPswFromAny(value?: string | null): string | null {
  if (!value) return null;
  const match = /[?&]psw=([^&\s]+)/.exec(value);
  return match ? decodeURIComponent(match[1]) : null;
}

export function vksRoomCodeFromLink(link?: string | null): string | null {
  if (!link || !isVksLink(link)) return null;
  try {
    const url = new URL(sanitizeVksLink(link));
    return url.hostname === "salutejazz.ru" ? url.pathname.split("/").filter(Boolean).pop() || null : null;
  } catch {
    return null;
  }
}

export function vksPasswordFromLink(link?: string | null): string | null {
  if (!link || !isVksLink(link)) return null;
  try {
    return new URL(sanitizeVksLink(link)).searchParams.get("psw");
  } catch {
    return null;
  }
}
