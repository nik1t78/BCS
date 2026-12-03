/**
 * Ссылки ВКС. Единственная поддерживаемая платформа — Яндекс Телемост.
 * Конференции и ссылки создаются backend-интеграцией; фиктивные ссылки запрещены.
 */
export const VKS_LINK_BASE = "https://telemost.yandex.ru/";

export function randomVksRoomCode(_length = 8): string {
  return "";
}

export function randomVksPassword(_length = 16): string {
  return "";
}

/** Локальные фиктивные ссылки не генерируются — ссылку выдаёт API Яндекса. */
export function generateVksLink(): string {
  return "";
}

export function sanitizeVksLink(link?: string | null): string {
  if (!link) return "";

  const value = Array.from(String(link).trim())
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code > 31 && code !== 127 && code !== 0x200b && code !== 0xfeff;
    })
    .join("");

  const candidate = /^telemost\.yandex\.ru\//i.test(value)
    ? "https://" + value
    : value;

  try {
    const url = new URL(candidate);
    if (
      url.protocol !== "https:" ||
      url.hostname.toLowerCase() !== "telemost.yandex.ru" ||
      url.username ||
      url.password ||
      url.port
    ) {
      return "";
    }
    return url.toString();
  } catch {
    return "";
  }
}

export function normalizeVksLink(link: string): string {
  return sanitizeVksLink(link);
}

/** Распознаёт только официальные ссылки Яндекс Телемоста. */
export function isVksLink(link?: string | null): boolean {
  if (!link) return false;

  try {
    const url = new URL(sanitizeVksLink(link));
    return (
      url.protocol === "https:" &&
      url.hostname.toLowerCase() === "telemost.yandex.ru"
    );
  } catch {
    return false;
  }
}

export function buildJoinUrl(
  link?: string | null,
  _meetingPassword?: string | null,
  _extra?: { description?: string | null; note?: string | null } | null
): string {
  return sanitizeVksLink(link);
}

export function extractPswFromAny(value?: string | null): string | null {
  if (!value) return null;
  const match = /[?&]psw=([^&\\s]+)/.exec(value);
  return match ? decodeURIComponent(match[1]) : null;
}

export function vksRoomCodeFromLink(link?: string | null): string | null {
  if (!link || !isVksLink(link)) return null;

  try {
    const url = new URL(sanitizeVksLink(link));
    const segments = url.pathname.split("/").filter(Boolean);
    return segments.length >= 2 && segments[0] === "j" ? segments[1] : null;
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
