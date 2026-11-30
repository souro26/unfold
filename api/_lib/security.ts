// Server-side security utilities for Unfold API proxy (Vercel Edge / Web Standard)

export interface SessionTokenPayload {
  sid: string;
  ipHash: string;
  iat: number;
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let devFallbackSecret: string | null = null;

export function getSessionSecret(env: Record<string, string | undefined> = process.env): string {
  const configured = env.UNFOLD_SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }

  const isProd = env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production';
  if (isProd) {
    throw new Error('UNFOLD_SESSION_SECRET must be configured in production (min 16 chars).');
  }

  if (!devFallbackSecret) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    devFallbackSecret = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    console.warn('[unfold-proxy] UNFOLD_SESSION_SECRET not set; using ephemeral dev secret.');
  }
  return devFallbackSecret;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    const av = i < aBytes.length ? aBytes[i] : 0;
    const bv = i < bBytes.length ? bBytes[i] : 0;
    diff |= av ^ bv;
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function createSessionToken(
  payload: Omit<SessionTokenPayload, 'iat' | 'exp'>,
  secret: string,
  ttlSeconds: number = 900
): Promise<{ token: string; expiresAt: number }> {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: SessionTokenPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(fullPayload)));
  const key = await importHmacKey(secret);
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return {
    token: `${payloadB64}.${sigB64}`,
    expiresAt: fullPayload.exp * 1000,
  };
}

export async function verifySessionToken(
  token: string,
  expectedIpHash: string,
  secret: string
): Promise<{ valid: true; payload: SessionTokenPayload } | { valid: false; reason: string }> {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'missing_token' };
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'malformed_token' };
  }

  const [payloadB64, sigB64] = parts;

  try {
    const key = await importHmacKey(secret);
    const sigBytes = fromBase64Url(sigB64);
    const isValidSig = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer as ArrayBuffer,
      encoder.encode(payloadB64)
    );
    if (!isValidSig) {
      return { valid: false, reason: 'invalid_signature' };
    }

    const parsed = JSON.parse(decoder.decode(fromBase64Url(payloadB64))) as SessionTokenPayload;
    if (!parsed.sid || !parsed.exp || !parsed.ipHash) {
      return { valid: false, reason: 'incomplete_claims' };
    }

    const now = Math.floor(Date.now() / 1000);
    if (now >= parsed.exp) {
      return { valid: false, reason: 'token_expired' };
    }

    if (!timingSafeEqualStrings(parsed.ipHash, expectedIpHash)) {
      return { valid: false, reason: 'ip_mismatch' };
    }

    return { valid: true, payload: parsed };
  } catch {
    return { valid: false, reason: 'verification_error' };
  }
}

export function getClientIp(request: Request): string {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return '127.0.0.1';
}

export async function hashIp(ip: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(ip));
  return toBase64Url(new Uint8Array(digest)).slice(0, 16);
}

export function resolveAllowedOrigin(
  request: Request,
  env: Record<string, string | undefined> = process.env
): { allowed: boolean; origin: string | null } {
  const origin = request.headers.get('origin');
  // Same-origin non-CORS requests (no Origin header) are allowed by browsers only on same-origin
  // or non-browser callers; we still require bearer token auth on /api/chat.
  if (!origin) {
    return { allowed: true, origin: null };
  }

  const host = request.headers.get('host');
  try {
    const originUrl = new URL(origin);
    if (host && originUrl.host === host) {
      return { allowed: true, origin };
    }
  } catch {
    return { allowed: false, origin: null };
  }

  const configured = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (configured.includes(origin)) {
    return { allowed: true, origin };
  }

  // Allow localhost in non-production environments for Vite/Tauri dev
  const isProd = env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production';
  if (!isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return { allowed: true, origin };
  }

  return { allowed: false, origin: null };
}

export function buildCorsHeaders(allowedOrigin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin',
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }
  return headers;
}
