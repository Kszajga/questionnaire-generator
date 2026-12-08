export type Env = {
  DB: D1Database;
  ASSETS: Fetcher;
  ADMIN_PASSWORD?: string;
};

const enc = new TextEncoder();

export function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

async function hmacKey(env: Env): Promise<CryptoKey> {
  if (!env.ADMIN_PASSWORD) throw new HttpError(500, 'Az ADMIN_PASSWORD titok nincs beállítva a szerveren.');
  const raw = await crypto.subtle.digest('SHA-256', enc.encode('qg-key|' + env.ADMIN_PASSWORD));
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

export async function hmac(env: Env, data: string): Promise<string> {
  return toHex(await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(data)));
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Aláírt, lejáró token: "<payload>.<exp>.<sig>" */
export async function signToken(env: Env, payload: string, ttlSeconds: number): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = `${payload}.${exp}`;
  return `${body}.${await hmac(env, body)}`;
}

export async function verifyToken(env: Env, token: string | undefined | null): Promise<string | null> {
  if (!token) return null;
  const i = token.lastIndexOf('.');
  if (i < 0) return null;
  const body = token.slice(0, i);
  const sig = token.slice(i + 1);
  if (!safeEqual(sig, await hmac(env, body))) return null;
  const j = body.lastIndexOf('.');
  const exp = Number(body.slice(j + 1));
  if (!exp || exp < Date.now() / 1000) return null;
  return body.slice(0, j);
}

export function randomCode(len = 10): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export type SessionStatus = 'open' | 'not_yet' | 'closed';

export function sessionStatus(s: { closed: number; opens_at: string | null; closes_at: string | null }): SessionStatus {
  const now = nowIso();
  if (s.closed) return 'closed';
  if (s.opens_at && now < s.opens_at) return 'not_yet';
  if (s.closes_at && now >= s.closes_at) return 'closed';
  return 'open';
}

export type Tag = { key: string; value: string };

export function normalizeTags(input: unknown): Tag[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: Tag[] = [];
  for (const t of input) {
    const key = String(t?.key ?? '').trim();
    const value = String(t?.value ?? '').trim();
    if (!key || !value) continue;
    const k = `${key.toLowerCase()}=${value}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ key, value });
  }
  return out;
}

/** Címkék elmentése: visszaadja a tag id-kat (létrehozza, ha még nincs). */
export async function upsertTags(db: D1Database, tags: Tag[]): Promise<number[]> {
  const ids: number[] = [];
  for (const t of tags) {
    await db.prepare('INSERT OR IGNORE INTO tags (key, value) VALUES (?, ?)').bind(t.key, t.value).run();
    const row = await db.prepare('SELECT id FROM tags WHERE key = ? AND value = ?').bind(t.key, t.value).first<{ id: number }>();
    ids.push(row!.id);
  }
  return ids;
}

export function parseOptions(s: string | null): string[] {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}
