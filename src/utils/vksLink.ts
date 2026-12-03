/**
 * Совместимый набор утилит для ссылок ВКС.
 * BCS использует только реальные ссылки Яндекс Телемоста.
 * Никакие локальные/случайные ссылки или пароли не генерируются.
 */
export const VKS_LINK_BASE = "";

export function randomVksRoomCode(_length = 8): string {
  return "";
}

export function randomVksPassword(_length = 16): string {
  return "";
}

export function generateVksLink(): string {
  return "";
}

export function sanitizeVksLink(link?: string | null): string {
  if (!link) return "";
  const candidate = String(link).trim().split(/\s+/)[0].replace(/^<|>$/g, "");
  try {
    const url = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
    if (!["telemost.yandex.ru", "telemost.yandex.com"].includes(url.hostname.toLowerCase())) return "";
    url.protocol = "https:";
    return url.toString();
  } catch {
    return "";
  }
}

export function normalizeVksLink(link: string): string {
  return sanitizeVksLink(link);
}

export function isVksLink(link?: string | null): boolean {
  return !!sanitizeVksLink(link);
}

export function buildJoinUrl(link?: string | null, _meetingPassword?: string | null, _extra?: { description?: string | null; note?: string | null } | null): string {
  return sanitizeVksLink(link);
}

export function extractPswFromAny(_value?: string | null): string | null {
  return null;
}

export function vksRoomCodeFromLink(link?: string | null): string | null {
  const clean = sanitizeVksLink(link);
  if (!clean) return null;
  try {
    return new URL(clean).pathname.split("/").filter(Boolean).pop() || null;
  } catch {
    return null;
  }
}

export function vksPasswordFromLink(_link?: string | null): string | null {
  return null;
}

export async function createRoomViaPlatformApi(_token?: string): Promise<{ link: string } | null> {
  void _token;
  return null;
}
