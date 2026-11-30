/**
 * Unfold Neural TTS Proxy (Vercel Edge Function)
 *
 * Adapted from Clicky's worker/src/index.ts handleTTS (MIT License, Copyright (c) 2026 Farza).
 * Protected with HMAC-SHA256 session auth, rate limiting, quotas, and strict payload limits.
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

const MAX_TTS_TEXT_CHARS = 1500;
const TTS_TIMEOUT_MS = 20_000;
const ALLOWED_TTS_MODELS = new Set(['eleven_flash_v2_5', 'eleven_multilingual_v2']);

const defaultTtsLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxPerWindow: 20,
  maxPerDay: 120,
});

export interface TtsProxyDependencies {
  fetchImpl?: typeof fetch;
  limiter?: SlidingWindowRateLimiter;
  env?: Record<string, string | undefined>;
}

export async function handleTtsRequest(
  request: Request,
  deps: TtsProxyDependencies = {}
): Promise<Response> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const limiter = deps.limiter ?? defaultTtsLimiter;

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

  const rl = limiter.check(`tts:sid:${verification.payload.sid}`);
  if (!rl.allowed) {
    return jsonError(
      429,
      rl.reason === 'daily_quota' ? 'quota_exceeded' : 'rate_limited',
      'TTS rate limit exceeded. Please wait.',
      { ...corsHeaders, 'Retry-After': String(rl.retryAfterSeconds) }
    );
  }

  let body: any;
  try {
    const raw = await request.text();
    if (raw.length > 8192) {
      return jsonError(413, 'payload_too_large', 'TTS request body too large.', corsHeaders);
    }
    body = JSON.parse(raw);
  } catch {
    return jsonError(400, 'invalid_json', 'Malformed JSON body.', corsHeaders);
  }

  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text) {
    return jsonError(400, 'invalid_request', 'text must be a non-empty string.', corsHeaders);
  }
  if (text.length > MAX_TTS_TEXT_CHARS) {
    return jsonError(400, 'invalid_request', `text exceeds ${MAX_TTS_TEXT_CHARS} characters.`, corsHeaders);
  }

  const apiKey = env.ELEVENLABS_API_KEY?.trim();
  const voiceId = env.ELEVENLABS_VOICE_ID?.trim();
  if (!apiKey || !voiceId) {
    return jsonError(500, 'provider_unconfigured', 'ElevenLabs TTS is not configured on server.', corsHeaders);
  }

  const requestedModel = typeof body?.model_id === 'string' ? body.model_id.trim() : 'eleven_flash_v2_5';
  const model_id = ALLOWED_TTS_MODELS.has(requestedModel) ? requestedModel : 'eleven_flash_v2_5';

  const timeoutSignal = AbortSignal.timeout(TTS_TIMEOUT_MS);
  const combinedSignal =
    typeof AbortSignal.any === 'function' && request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : request.signal || timeoutSignal;

  let upstream: Response;
  try {
    upstream = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'content-type': 'application/json',
        accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id,
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
        },
      }),
      signal: combinedSignal,
    });
  } catch (err: any) {
    if (request.signal?.aborted) {
      return jsonError(499, 'client_cancelled', 'TTS request cancelled.', corsHeaders);
    }
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return jsonError(isTimeout ? 504 : 502, isTimeout ? 'provider_timeout' : 'provider_unreachable', 'TTS provider failed.', corsHeaders);
  }

  if (!upstream.ok) {
    await upstream.text().catch(() => '');
    const safeStatus = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
    return jsonError(safeStatus, 'provider_error', `TTS provider returned HTTP ${safeStatus}.`, corsHeaders);
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': upstream.headers.get('content-type') || 'audio/mpeg',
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
  return handleTtsRequest(request);
}
