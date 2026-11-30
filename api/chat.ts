/**
 * Unfold Streaming Chat API Proxy (Vercel Edge Function)
 *
 * Adapted from Clicky's worker/src/index.ts (MIT License, Copyright (c) 2026 Farza).
 * Extended with HMAC-SHA256 session authentication, sliding-window rate limiting,
 * per-session daily quotas, payload validation, cost caps, timeouts, and cancellation.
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

const MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MB
const MAX_MESSAGES = 20;
const MAX_SYSTEM_CHARS = 32_000;
const MAX_TOKENS_CAP = 2048;
const PROVIDER_TIMEOUT_MS = 45_000;

const ALLOWED_MODELS = new Set([
  'claude-sonnet-4-6',
  'claude-opus-4-6',
  'claude-haiku-4-5-20251001',
]);

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const defaultChatLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxPerWindow: 12,
  maxPerDay: 60,
});

export interface ChatProxyDependencies {
  fetchImpl?: typeof fetch;
  limiter?: SlidingWindowRateLimiter;
  env?: Record<string, string | undefined>;
}

export async function handleChatRequest(
  request: Request,
  deps: ChatProxyDependencies = {}
): Promise<Response> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const limiter = deps.limiter ?? defaultChatLimiter;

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

  // 1. Authenticate via HMAC-signed session token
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

  // 2. Enforce per-session + per-IP rate limit and daily quota
  const rlSession = limiter.check(`chat:sid:${verification.payload.sid}`);
  if (!rlSession.allowed) {
    return jsonError(
      429,
      rlSession.reason === 'daily_quota' ? 'quota_exceeded' : 'rate_limited',
      rlSession.reason === 'daily_quota'
        ? 'Daily usage quota reached for this session.'
        : 'Rate limit exceeded. Please slow down.',
      {
        ...corsHeaders,
        'Retry-After': String(rlSession.retryAfterSeconds),
      }
    );
  }

  // 3. Enforce payload size limit before parsing
  const declaredLen = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
    return jsonError(413, 'payload_too_large', 'Request payload exceeds 4 MB limit.', corsHeaders);
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return jsonError(400, 'invalid_body', 'Unable to read request body.', corsHeaders);
  }

  if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
    return jsonError(413, 'payload_too_large', 'Request payload exceeds 4 MB limit.', corsHeaders);
  }

  let parsedBody: any;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    return jsonError(400, 'invalid_json', 'Malformed JSON request body.', corsHeaders);
  }

  // 4. Validate & sanitize request payload + apply cost controls
  const validated = validateAndNormalizeChatBody(parsedBody);
  if (!validated.ok) {
    return jsonError(400, 'invalid_request', validated.error, corsHeaders);
  }

  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    return jsonError(500, 'provider_unconfigured', 'AI provider key is not configured on server.', corsHeaders);
  }

  // 5. Propagate client cancellation + enforce provider timeout
  const timeoutSignal = AbortSignal.timeout(PROVIDER_TIMEOUT_MS);
  const combinedSignal =
    typeof AbortSignal.any === 'function' && request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : request.signal || timeoutSignal;

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify(validated.payload),
      signal: combinedSignal,
    });
  } catch (err: any) {
    if (request.signal?.aborted) {
      return jsonError(499, 'client_cancelled', 'Request cancelled by client.', corsHeaders);
    }
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return jsonError(
      isTimeout ? 504 : 502,
      isTimeout ? 'provider_timeout' : 'provider_unreachable',
      isTimeout ? 'AI provider timed out.' : 'Unable to reach AI provider.',
      corsHeaders
    );
  }

  if (!upstreamResponse.ok) {
    const status = upstreamResponse.status;
    // Consume body without leaking raw upstream secrets or internal headers
    await upstreamResponse.text().catch(() => '');
    const safeStatus = status >= 400 && status < 600 ? status : 502;
    const message =
      safeStatus === 429
        ? 'AI provider rate limit reached. Please retry shortly.'
        : safeStatus === 401 || safeStatus === 403
          ? 'Server AI provider credentials were rejected.'
          : `AI provider returned HTTP ${safeStatus}.`;

    return jsonError(safeStatus, 'provider_error', message, corsHeaders);
  }

  if (!upstreamResponse.body) {
    return jsonError(502, 'empty_upstream_stream', 'AI provider returned an empty response stream.', corsHeaders);
  }

  return new Response(upstreamResponse.body, {
    status: 200,
    headers: {
      'Content-Type': upstreamResponse.headers.get('content-type') || 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-RateLimit-Remaining': String(rlSession.remaining),
      ...corsHeaders,
    },
  });
}

function validateAndNormalizeChatBody(
  body: any
): { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return { ok: false, error: 'messages must be a non-empty array.' };
  }
  if (body.messages.length > MAX_MESSAGES) {
    return { ok: false, error: `messages exceeds maximum of ${MAX_MESSAGES} turns.` };
  }

  const sanitizedMessages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];
  for (const msg of body.messages) {
    if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) {
      return { ok: false, error: 'Each message must have role "user" or "assistant".' };
    }
    if (typeof msg.content === 'string') {
      if (!msg.content.trim()) {
        return { ok: false, error: 'Message text content cannot be empty.' };
      }
      sanitizedMessages.push({ role: msg.role, content: msg.content });
    } else if (Array.isArray(msg.content)) {
      const blocks: unknown[] = [];
      for (const block of msg.content) {
        if (block?.type === 'text' && typeof block.text === 'string') {
          blocks.push({ type: 'text', text: block.text });
        } else if (
          block?.type === 'image' &&
          block.source?.type === 'base64' &&
          ALLOWED_IMAGE_MIMES.has(block.source?.media_type) &&
          typeof block.source?.data === 'string' &&
          block.source.data.length > 0
        ) {
          blocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: block.source.media_type,
              data: block.source.data,
            },
          });
        } else {
          return { ok: false, error: 'Unsupported or malformed content block.' };
        }
      }
      if (blocks.length === 0) {
        return { ok: false, error: 'Content block array cannot be empty.' };
      }
      sanitizedMessages.push({ role: msg.role, content: blocks });
    } else {
      return { ok: false, error: 'Message content must be a string or content block array.' };
    }
  }

  const requestedModel = typeof body.model === 'string' ? body.model.trim() : 'claude-sonnet-4-6';
  const model = ALLOWED_MODELS.has(requestedModel) ? requestedModel : 'claude-sonnet-4-6';

  const requestedMaxTokens = Number(body.max_tokens);
  const max_tokens =
    Number.isFinite(requestedMaxTokens) && requestedMaxTokens > 0
      ? Math.min(Math.floor(requestedMaxTokens), MAX_TOKENS_CAP)
      : MAX_TOKENS_CAP;

  const payload: Record<string, unknown> = {
    model,
    max_tokens,
    stream: true,
    messages: sanitizedMessages,
  };

  if (typeof body.system === 'string' && body.system.trim()) {
    if (body.system.length > MAX_SYSTEM_CHARS) {
      return { ok: false, error: `system prompt exceeds ${MAX_SYSTEM_CHARS} characters.` };
    }
    payload.system = body.system;
  }

  if (typeof body.temperature === 'number' && Number.isFinite(body.temperature)) {
    payload.temperature = Math.min(1, Math.max(0, body.temperature));
  }

  return { ok: true, payload };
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
  return handleChatRequest(request);
}
