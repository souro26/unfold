/**
 * Unfold Streaming Transcription Token Proxy (Vercel Edge Function)
 *
 * Adapted from Clicky's worker/src/index.ts handleTranscribeToken
 * (MIT License, Copyright (c) 2026 Farza).
 * Protected with HMAC-SHA256 session auth, rate limiting, and origin checks.
 */

import {
  buildCorsHeaders,
  getClientIp,
  getSessionSecret,
  hashIp,
  resolveAllowedOrigin,
  verifySessionToken,
} from './_lib/security';
import { SlidingWindowRateLimiter } from './_lib/rateLimit';

export const config = {
  runtime: 'edge',
};

const TOKEN_TIMEOUT_MS = 10_000;

const defaultTokenLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxPerWindow: 15,
  maxPerDay: 80,
});

export interface TranscribeTokenDependencies {
  fetchImpl?: typeof fetch;
  limiter?: SlidingWindowRateLimiter;
  env?: Record<string, string | undefined>;
}

export async function handleTranscribeTokenRequest(
  request: Request,
  deps: TranscribeTokenDependencies = {}
): Promise<Response> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const limiter = deps.limiter ?? defaultTokenLimiter;

  const originCheck = resolveAllowedOrigin(request, env);
  const corsHeaders = buildCorsHeaders(originCheck.origin);

  if (request.method === 'OPTIONS') {
    if (!originCheck.allowed) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (!originCheck.allowed) {
    return jsonError(403, 'forbidden_origin', 'Origin not allowed.', corsHeaders);
  }

  if (request.method !== 'POST') {
    return jsonError(405, 'method_not_allowed', 'Method not allowed.', corsHeaders);
  }

  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return jsonError(401, 'unauthorized', 'Missing Bearer session token.', corsHeaders);
  }

  let secret: string;
  try {
    secret = getSessionSecret(env);
  } catch {
    return jsonError(500, 'server_misconfigured', 'Session signing is not configured.', corsHeaders);
  }

  const ipHash = await hashIp(getClientIp(request));
  const verification = await verifySessionToken(token, ipHash, secret);
  if (!verification.valid) {
    return jsonError(401, 'unauthorized', `Invalid session token (${verification.reason}).`, corsHeaders);
  }

  const rl = limiter.check(`stt:sid:${verification.payload.sid}`);
  if (!rl.allowed) {
    return jsonError(
      429,
      rl.reason === 'daily_quota' ? 'quota_exceeded' : 'rate_limited',
      'Transcription token rate limit exceeded.',
      { ...corsHeaders, 'Retry-After': String(rl.retryAfterSeconds) }
    );
  }

  const apiKey = env.ASSEMBLYAI_API_KEY?.trim();
  if (!apiKey) {
    return jsonError(500, 'provider_unconfigured', 'AssemblyAI STT is not configured on server.', corsHeaders);
  }

  const timeoutSignal = AbortSignal.timeout(TOKEN_TIMEOUT_MS);
  const combinedSignal =
    typeof AbortSignal.any === 'function' && request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : request.signal || timeoutSignal;

  let upstream: Response;
  try {
    upstream = await fetchImpl('https://streaming.assemblyai.com/v3/token?expires_in_seconds=480', {
      method: 'GET',
      headers: {
        authorization: apiKey,
      },
      signal: combinedSignal,
    });
  } catch (err: any) {
    if (request.signal?.aborted) {
      return jsonError(499, 'client_cancelled', 'Token request cancelled.', corsHeaders);
    }
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return jsonError(
      isTimeout ? 504 : 502,
      isTimeout ? 'provider_timeout' : 'provider_unreachable',
      'Unable to reach transcription token service.',
      corsHeaders
    );
  }

  if (!upstream.ok) {
    await upstream.text().catch(() => '');
    const safeStatus = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
    return jsonError(safeStatus, 'provider_error', `Transcription token service returned HTTP ${safeStatus}.`, corsHeaders);
  }

  let data: any;
  try {
    data = await upstream.json();
  } catch {
    return jsonError(502, 'provider_error', 'Invalid token payload from transcription provider.', corsHeaders);
  }

  if (!data?.token || typeof data.token !== 'string') {
    return jsonError(502, 'provider_error', 'Transcription provider omitted token.', corsHeaders);
  }

  return new Response(JSON.stringify({ token: data.token }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...corsHeaders,
    },
  });
}

function jsonError(
  status: number,
  code: string,
  message: string,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export default function handler(request: Request): Promise<Response> {
  return handleTranscribeTokenRequest(request);
}
