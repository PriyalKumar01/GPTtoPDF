import crypto from 'node:crypto';

export interface SealedMediaPayload {
  url: string;
  filename?: string;
  exp?: number;
}

function getSecretKey(): Buffer {
  const raw =
    process.env.LINK_SECRET ||
    process.env.GOOGLE_CLIENT_SECRET ||
    process.env.GITHUB_CLIENT_SECRET ||
    process.env.SUPABASE_ANON_KEY ||
    'qwiksave-media-seal-secret-2026';
  return crypto.createHash('sha256').update(raw).digest();
}

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Encrypts an upstream media URL + filename into a compact opaque token
 * so client-side JSON, hover previews, and proxy URLs never expose upstream CDNs.
 */
export function sealMediaToken(url: string, filename?: string, ttlMs = 6 * 60 * 60 * 1000): string {
  if (!isHttpUrl(url)) return '';
  const key = getSecretKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const payload: SealedMediaPayload = {
    url,
    ...(filename ? { filename } : {}),
    exp: Date.now() + ttlMs,
  };
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

export function unsealMediaToken(token: string): SealedMediaPayload | null {
  try {
    if (!token || typeof token !== 'string') return null;
    const raw = Buffer.from(token.trim(), 'base64url');
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const encrypted = raw.subarray(28);
    const key = getSecretKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as SealedMediaPayload;
    if (!parsed || !isHttpUrl(parsed.url)) return null;
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function buildPreviewStreamUrl(url: string, filename = 'media'): string {
  if (!url) return '';
  if (url.startsWith('/api/')) return url;
  const token = sealMediaToken(url, filename);
  if (!token) return '';
  return `/api/proxy-download?t=${encodeURIComponent(token)}&inline=1`;
}
