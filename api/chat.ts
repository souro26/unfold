/**
 * Unfold Streaming Chat API Proxy (Vercel Edge Function)
 *
 * Adapted from Clicky's worker/src/index.ts (MIT License, Copyright (c) 2026 Farza).
 * Supports free-tier providers (Google Gemini, Groq, NVIDIA NIM) as well as Anthropic,
 * normalizing all upstream SSE streams into a unified text_delta event stream.
 * Protected with HMAC-SHA256 session auth, rate limits, quotas, payload & cost caps.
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
const MAX_TOKENS_CAP = 4096;
const PROVIDER_TIMEOUT_MS = 45_000;

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const ALLOWED_ANTHROPIC_MODELS = new Set([
  'claude-sonnet-4-6',
  'claude-opus-4-6',
  'claude-haiku-4-5-20251001',
]);

type ProviderKind = 'gemini' | 'groq' | 'nvidia' | 'anthropic';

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

interface NormalizedMessage {
  role: 'user' | 'assistant';
  content:
    | string
    | Array<
        | { type: 'text'; text: string }
        | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
      >;
}

interface ValidatedChatInput {
  model?: string;
  system?: string;
  messages: NormalizedMessage[];
  max_tokens: number;
  temperature: number;
}

function resolveProvider(
  env: Record<string, string | undefined>
): { provider: ProviderKind; apiKey: string } | null {
  const explicit = env.LLM_PROVIDER?.trim().toLowerCase() as ProviderKind | undefined;
  if (explicit === 'gemini' && env.GEMINI_API_KEY?.trim()) {
    return { provider: 'gemini', apiKey: env.GEMINI_API_KEY.trim() };
  }
  if (explicit === 'groq' && env.GROQ_API_KEY?.trim()) {
    return { provider: 'groq', apiKey: env.GROQ_API_KEY.trim() };
  }
  if (explicit === 'nvidia' && env.NVIDIA_API_KEY?.trim()) {
    return { provider: 'nvidia', apiKey: env.NVIDIA_API_KEY.trim() };
  }
  if (explicit === 'anthropic' && env.ANTHROPIC_API_KEY?.trim()) {
    return { provider: 'anthropic', apiKey: env.ANTHROPIC_API_KEY.trim() };
  }

  // Auto-detect: prefer free-tier providers first
  if (env.GEMINI_API_KEY?.trim()) return { provider: 'gemini', apiKey: env.GEMINI_API_KEY.trim() };
  if (env.GROQ_API_KEY?.trim()) return { provider: 'groq', apiKey: env.GROQ_API_KEY.trim() };
  if (env.NVIDIA_API_KEY?.trim()) return { provider: 'nvidia', apiKey: env.NVIDIA_API_KEY.trim() };
  if (env.ANTHROPIC_API_KEY?.trim()) return { provider: 'anthropic', apiKey: env.ANTHROPIC_API_KEY.trim() };
  return null;
}

function hasImageContent(messages: NormalizedMessage[]): boolean {
  return messages.some(
    (m) => Array.isArray(m.content) && m.content.some((b) => b.type === 'image')
  );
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
    if (!originCheck.allowed) return new Response(null, { status: 403 });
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

  const rlSession = limiter.check(`chat:sid:${verification.payload.sid}`);
  if (!rlSession.allowed) {
    return jsonError(
      429,
      rlSession.reason === 'daily_quota' ? 'quota_exceeded' : 'rate_limited',
      rlSession.reason === 'daily_quota'
        ? 'Daily usage quota reached for this session.'
        : 'Rate limit exceeded. Please slow down.',
      { ...corsHeaders, 'Retry-After': String(rlSession.retryAfterSeconds) }
    );
  }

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

  const validated = validateChatBody(parsedBody);
  if (!validated.ok) {
    return jsonError(400, 'invalid_request', validated.error, corsHeaders);
  }

  const resolved = resolveProvider(env);
  if (!resolved) {
    return jsonError(
      500,
      'provider_unconfigured',
      'No AI provider key configured on server (set GEMINI_API_KEY, GROQ_API_KEY, NVIDIA_API_KEY, or ANTHROPIC_API_KEY).',
      corsHeaders
    );
  }

  const timeoutSignal = AbortSignal.timeout(PROVIDER_TIMEOUT_MS);
  const combinedSignal =
    typeof AbortSignal.any === 'function' && request.signal
      ? AbortSignal.any([request.signal, timeoutSignal])
      : request.signal || timeoutSignal;

  const { url, init } = buildUpstreamRequest(resolved.provider, resolved.apiKey, validated.input, env);

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetchImpl(url, { ...init, signal: combinedSignal });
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

  const normalizedStream =
    resolved.provider === 'anthropic'
      ? upstreamResponse.body
      : normalizeSSEStream(upstreamResponse.body, resolved.provider);

  return new Response(normalizedStream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-RateLimit-Remaining': String(rlSession.remaining),
      ...corsHeaders,
    },
  });
}

function buildUpstreamRequest(
  provider: ProviderKind,
  apiKey: string,
  input: ValidatedChatInput,
  env: Record<string, string | undefined>
): { url: string; init: RequestInit } {
  const withImage = hasImageContent(input.messages);

  if (provider === 'gemini') {
    const model = env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
    const contents = input.messages.map((m) => {
      const role = m.role === 'assistant' ? 'model' : 'user';
      const parts =
        typeof m.content === 'string'
          ? [{ text: m.content }]
          : m.content.map((b) =>
              b.type === 'text'
                ? { text: b.text }
                : { inlineData: { mimeType: b.source.media_type, data: b.source.data } }
            );
      return { role, parts };
    });

    const body: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature: input.temperature,
        maxOutputTokens: Math.max(input.max_tokens, 1024),
        ...(model.includes('2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    };
    if (input.system) {
      body.systemInstruction = { parts: [{ text: input.system }] };
    }

    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    };
  }

  if (provider === 'groq' || provider === 'nvidia') {
    const isGroq = provider === 'groq';
    const endpoint = isGroq
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://integrate.api.nvidia.com/v1/chat/completions';
    const defaultModel = isGroq
      ? withImage
        ? 'meta-llama/llama-4-scout-17b-16e-instruct'
        : 'llama-3.3-70b-versatile'
      : withImage
        ? 'nvidia/nemotron-3.5-super-vl-120b-a12b'
        : 'nvidia/nemotron-3.5-bolt-e4b';
    const model = (isGroq ? env.GROQ_MODEL : env.NVIDIA_MODEL)?.trim() || defaultModel;

    const openaiMessages: Array<{ role: string; content: unknown }> = [];
    if (input.system) {
      openaiMessages.push({ role: 'system', content: input.system });
    }
    for (const m of input.messages) {
      if (typeof m.content === 'string') {
        openaiMessages.push({ role: m.role, content: m.content });
      } else {
        openaiMessages.push({
          role: m.role,
          content: m.content.map((b) =>
            b.type === 'text'
              ? { type: 'text', text: b.text }
              : {
                  type: 'image_url',
                  image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` },
                }
          ),
        });
      }
    }

    const payload: Record<string, unknown> = {
      model,
      messages: openaiMessages,
      max_tokens: isGroq
        ? input.max_tokens
        : Math.min(Math.max(input.max_tokens, 2048), MAX_TOKENS_CAP),
      temperature: input.temperature,
      stream: true,
    };

    // Disable chain-of-thought reasoning on NVIDIA Nemotron 3.5 models so they
    // don't burn max_tokens on delta.reasoning_content with an empty delta.content.
    if (!isGroq) {
      payload.chat_template_kwargs = { enable_thinking: false };
    }

    return {
      url: endpoint,
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      },
    };
  }

  // Anthropic
  const requestedModel = input.model?.trim() || 'claude-sonnet-4-6';
  const model = ALLOWED_ANTHROPIC_MODELS.has(requestedModel) ? requestedModel : 'claude-sonnet-4-6';
  const payload: Record<string, unknown> = {
    model,
    max_tokens: input.max_tokens,
    temperature: input.temperature,
    stream: true,
    messages: input.messages,
  };
  if (input.system) payload.system = input.system;

  return {
    url: 'https://api.anthropic.com/v1/messages',
    init: {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
  };
}

/**
 * Normalizes Gemini and OpenAI-compatible (Groq/NVIDIA) SSE streams into
 * Clicky/Anthropic `content_block_delta` (`text_delta`) SSE events.
 */
function normalizeSSEStream(
  upstreamBody: ReadableStream<Uint8Array>,
  provider: 'gemini' | 'groq' | 'nvidia'
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let emittedAnyDelta = false;
  let emittedAnyError = false;
  let sawReasoningOnly = false;
  let lastFinishReason: string | null = null;
  let sentDone = false;

  const emitDelta = (controller: ReadableStreamDefaultController<Uint8Array>, text: string) => {
    if (!text) return;
    emittedAnyDelta = true;
    const event = JSON.stringify({
      type: 'content_block_delta',
      delta: { type: 'text_delta', text },
    });
    controller.enqueue(encoder.encode(`data: ${event}\n\n`));
  };

  const emitStreamError = (controller: ReadableStreamDefaultController<Uint8Array>, message: string) => {
    emittedAnyError = true;
    const event = JSON.stringify({
      type: 'error',
      error: { message },
    });
    controller.enqueue(encoder.encode(`data: ${event}\n\n`));
  };

  const emitEmptyStreamErrorIfNeeded = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (emittedAnyDelta || emittedAnyError) return;
    if (
      lastFinishReason === 'SAFETY' ||
      lastFinishReason === 'RECITATION' ||
      lastFinishReason === 'content_filter'
    ) {
      emitStreamError(controller, 'AI provider blocked the response due to safety filtering.');
      return;
    }
    if (lastFinishReason === 'length' || lastFinishReason === 'MAX_TOKENS') {
      emitStreamError(
        controller,
        sawReasoningOnly
          ? 'AI provider spent its token limit on internal reasoning. Please retry.'
          : 'AI provider hit its token limit before generating text. Please retry.'
      );
      return;
    }
    emitStreamError(controller, 'AI provider returned an empty response. Please retry.');
  };

  const processLine = (line: string, controller: ReadableStreamDefaultController<Uint8Array>): boolean => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return false;
    const jsonStr = trimmed.slice(5).trimStart();
    if (!jsonStr) return false;
    if (jsonStr === '[DONE]') {
      emitEmptyStreamErrorIfNeeded(controller);
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      sentDone = true;
      return true;
    }

    try {
      const parsed = JSON.parse(jsonStr);
      if (parsed?.error?.message) {
        emitStreamError(controller, String(parsed.error.message));
        return false;
      }
      if (provider === 'gemini') {
        const candidate = parsed?.candidates?.[0];
        if (typeof candidate?.finishReason === 'string' && candidate.finishReason) {
          lastFinishReason = candidate.finishReason;
        }
        const parts = candidate?.content?.parts;
        if (Array.isArray(parts)) {
          for (const p of parts) {
            if (typeof p?.text === 'string') emitDelta(controller, p.text);
          }
        }
      } else {
        const choice = parsed?.choices?.[0];
        if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
          lastFinishReason = choice.finish_reason;
        }
        if (typeof choice?.delta?.reasoning_content === 'string' && choice.delta.reasoning_content) {
          sawReasoningOnly = true;
        }
        const text = choice?.delta?.content ?? choice?.message?.content;
        if (typeof text === 'string') emitDelta(controller, text);
      }
    } catch {
      // Ignore malformed/keepalive chunks safely
    }
    return false;
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstreamBody.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (processLine(line, controller)) {
              controller.close();
              return;
            }
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          processLine(buffer, controller);
        }
        if (!sentDone) {
          emitEmptyStreamErrorIfNeeded(controller);
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      } finally {
        reader.releaseLock();
      }
    },
  });
}

function validateChatBody(
  body: any
): { ok: true; input: ValidatedChatInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return { ok: false, error: 'messages must be a non-empty array.' };
  }
  if (body.messages.length > MAX_MESSAGES) {
    return { ok: false, error: `messages exceeds maximum of ${MAX_MESSAGES} turns.` };
  }

  const sanitizedMessages: NormalizedMessage[] = [];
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
      const blocks: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
      > = [];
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

  const requestedMaxTokens = Number(body.max_tokens);
  const max_tokens =
    Number.isFinite(requestedMaxTokens) && requestedMaxTokens > 0
      ? Math.min(Math.floor(requestedMaxTokens), MAX_TOKENS_CAP)
      : MAX_TOKENS_CAP;

  const temperature =
    typeof body.temperature === 'number' && Number.isFinite(body.temperature)
      ? Math.min(1, Math.max(0, body.temperature))
      : 0.7;

  let system: string | undefined;
  if (typeof body.system === 'string' && body.system.trim()) {
    if (body.system.length > MAX_SYSTEM_CHARS) {
      return { ok: false, error: `system prompt exceeds ${MAX_SYSTEM_CHARS} characters.` };
    }
    system = body.system;
  }

  return {
    ok: true,
    input: {
      model: typeof body.model === 'string' ? body.model : undefined,
      system,
      messages: sanitizedMessages,
      max_tokens,
      temperature,
    },
  };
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
