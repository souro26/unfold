// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import { handleSessionRequest } from '../api/session';
import { handleChatRequest } from '../api/chat';
import { SlidingWindowRateLimiter } from '../api/_lib/rateLimit';

const TEST_ENV = {
  NODE_ENV: 'test',
  ANTHROPIC_API_KEY: 'sk-ant-test-secret-do-not-leak',
  UNFOLD_SESSION_SECRET: 'test-session-secret-at-least-32-chars-long',
  ALLOWED_ORIGINS: 'https://unfold-sand.vercel.app',
};

async function mintToken(
  env: Record<string, string | undefined> = TEST_ENV,
  accessCode?: string,
  ip: string = '10.0.0.1'
): Promise<string> {
  const req = new Request('https://unfold-sand.vercel.app/api/session', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Origin': 'https://unfold-sand.vercel.app',
      'x-forwarded-for': ip,
    },
    body: JSON.stringify(accessCode ? { accessCode } : {}),
  });
  const res = await handleSessionRequest(req, env, new SlidingWindowRateLimiter());
  expect(res.status).toBe(200);
  const data = await res.json();
  return data.token;
}

describe('API Proxy Security & Abuse Prevention', () => {
  let chatLimiter: SlidingWindowRateLimiter;

  beforeEach(() => {
    chatLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxPerWindow: 3, maxPerDay: 5 });
  });

  it('rejects disallowed CORS origins with 403', async () => {
    const req = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: { Origin: 'https://evil.example.com' },
      body: '{}',
    });
    const res = await handleChatRequest(req, { env: TEST_ENV, limiter: chatLimiter });
    expect(res.status).toBe(403);
  });

  it('enforces UNFOLD_ACCESS_CODE on /api/session when configured', async () => {
    const gatedEnv = { ...TEST_ENV, UNFOLD_ACCESS_CODE: 'secret-pass-42' };
    const badReq = new Request('https://unfold-sand.vercel.app/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://unfold-sand.vercel.app' },
      body: JSON.stringify({ accessCode: 'wrong' }),
    });
    const badRes = await handleSessionRequest(badReq, gatedEnv, new SlidingWindowRateLimiter());
    expect(badRes.status).toBe(401);

    const token = await mintToken(gatedEnv, 'secret-pass-42');
    expect(token).toContain('.');
  });

  it('rejects /api/chat without Bearer token or with tampered/IP-mismatched token', async () => {
    const noAuth = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    });
    expect((await handleChatRequest(noAuth, { env: TEST_ENV, limiter: chatLimiter })).status).toBe(401);

    const token = await mintToken(TEST_ENV, undefined, '10.0.0.1');
    const tampered = `${token.slice(0, -3)}xxx`;
    const tamperedReq = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tampered}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    });
    expect((await handleChatRequest(tamperedReq, { env: TEST_ENV, limiter: chatLimiter })).status).toBe(401);

    const wrongIpReq = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.99',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    });
    expect((await handleChatRequest(wrongIpReq, { env: TEST_ENV, limiter: chatLimiter })).status).toBe(401);
  });

  it('enforces sliding-window rate limit (429 + Retry-After)', async () => {
    const token = await mintToken();
    const mockFetch = async () =>
      new Response(new ReadableStream({ start(c) { c.close(); } }), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });

    for (let i = 0; i < 3; i++) {
      const req = new Request('https://unfold-sand.vercel.app/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'x-forwarded-for': '10.0.0.1',
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
      });
      const res = await handleChatRequest(req, { env: TEST_ENV, limiter: chatLimiter, fetchImpl: mockFetch as any });
      expect(res.status).toBe(200);
    }

    const blockedReq = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
    });
    const blockedRes = await handleChatRequest(blockedReq, { env: TEST_ENV, limiter: chatLimiter, fetchImpl: mockFetch as any });
    expect(blockedRes.status).toBe(429);
    expect(Number(blockedRes.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('rejects oversized payloads (413) and invalid message schemas (400)', async () => {
    const token = await mintToken();
    const hugeReq = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(5 * 1024 * 1024),
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: '{}',
    });
    expect((await handleChatRequest(hugeReq, { env: TEST_ENV, limiter: chatLimiter })).status).toBe(413);

    const badSchemaReq = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: JSON.stringify({ messages: [] }),
    });
    expect((await handleChatRequest(badSchemaReq, { env: TEST_ENV, limiter: chatLimiter })).status).toBe(400);
  });

  it('enforces max_tokens cap, model allowlist, and never leaks provider key on error', async () => {
    const token = await mintToken();
    let capturedBody: any = null;
    const mockFetch = async (_url: any, init: any) => {
      capturedBody = JSON.parse(init.body);
      return new Response('Upstream error with key sk-ant-test-secret-do-not-leak', { status: 401 });
    };

    const req = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: JSON.stringify({
        model: 'disallowed-expensive-model',
        max_tokens: 99999,
        messages: [{ role: 'user', content: 'test' }],
      }),
    });

    const res = await handleChatRequest(req, { env: TEST_ENV, limiter: chatLimiter, fetchImpl: mockFetch as any });
    expect(capturedBody.model).toBe('claude-sonnet-4-6');
    expect(capturedBody.max_tokens).toBe(4096);
    expect(capturedBody.stream).toBe(true);

    const errText = await res.text();
    expect(res.status).toBe(401);
    expect(errText).not.toContain('sk-ant-test-secret-do-not-leak');
  });

  it('propagates client cancellation and maps provider timeout to 504', async () => {
    const token = await mintToken();
    const timeoutFetch = async () => {
      const err = new Error('Timed out');
      err.name = 'TimeoutError';
      throw err;
    };

    const req = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'test' }] }),
    });

    const timeoutRes = await handleChatRequest(req, { env: TEST_ENV, limiter: chatLimiter, fetchImpl: timeoutFetch as any });
    expect(timeoutRes.status).toBe(504);

    const abortController = new AbortController();
    abortController.abort();
    const cancelReq = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'test' }] }),
      signal: abortController.signal,
    });
    const cancelFetch = async () => {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      throw err;
    };
    const cancelRes = await handleChatRequest(cancelReq, { env: TEST_ENV, limiter: chatLimiter, fetchImpl: cancelFetch as any });
    expect(cancelRes.status).toBe(499);
  });

  it('normalizes free-tier Gemini and Groq SSE streams into text_delta events', async () => {
    const geminiEnv = {
      NODE_ENV: 'test',
      GEMINI_API_KEY: 'AIza-test-free-key',
      UNFOLD_SESSION_SECRET: TEST_ENV.UNFOLD_SESSION_SECRET,
      ALLOWED_ORIGINS: TEST_ENV.ALLOWED_ORIGINS,
    };
    const token = await mintToken(geminiEnv);

    const geminiStream = new ReadableStream({
      start(c) {
        c.enqueue(
          new TextEncoder().encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"Hello from Gemini!"}]}}]}\n\n'
          )
        );
        c.close();
      },
    });
    const geminiFetch = async (url: string) => {
      expect(url).toContain('generativelanguage.googleapis.com');
      expect(url).toContain('alt=sse');
      return new Response(geminiStream, { status: 200 });
    };

    const gReq = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    });
    const gRes = await handleChatRequest(gReq, { env: geminiEnv, limiter: chatLimiter, fetchImpl: geminiFetch as any });
    expect(gRes.status).toBe(200);
    const gBody = await gRes.text();
    expect(gBody).toContain('"type":"content_block_delta"');
    expect(gBody).toContain('Hello from Gemini!');

    const groqEnv = {
      NODE_ENV: 'test',
      GROQ_API_KEY: 'gsk-test-free-key',
      UNFOLD_SESSION_SECRET: TEST_ENV.UNFOLD_SESSION_SECRET,
      ALLOWED_ORIGINS: TEST_ENV.ALLOWED_ORIGINS,
    };
    const groqStream = new ReadableStream({
      start(c) {
        c.enqueue(
          new TextEncoder().encode(
            'data: {"choices":[{"delta":{"content":"Hello from Groq!"}}]}\n\ndata: [DONE]\n\n'
          )
        );
        c.close();
      },
    });
    const groqFetch = async (url: string) => {
      expect(url).toContain('api.groq.com');
      return new Response(groqStream, { status: 200 });
    };

    const qReq = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    });
    const qRes = await handleChatRequest(qReq, { env: groqEnv, limiter: chatLimiter, fetchImpl: groqFetch as any });
    expect(qRes.status).toBe(200);
    const qBody = await qRes.text();
    expect(qBody).toContain('"type":"content_block_delta"');
    expect(qBody).toContain('Hello from Groq!');
  });

  it('disables thinking and enforces token floor for NVIDIA NIM, and surfaces reasoning-limit errors', async () => {
    const token = await mintToken(TEST_ENV, undefined, '10.0.0.2');
    const chatLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxPerWindow: 20, maxPerDay: 100 });
    const nvidiaEnv = {
      NODE_ENV: 'test',
      NVIDIA_API_KEY: 'nvapi-test-key',
      UNFOLD_SESSION_SECRET: TEST_ENV.UNFOLD_SESSION_SECRET,
      ALLOWED_ORIGINS: TEST_ENV.ALLOWED_ORIGINS,
    };

    const reasoningOnlyStream = new ReadableStream({
      start(c) {
        c.enqueue(
          new TextEncoder().encode(
            'data: {"choices":[{"delta":{"reasoning_content":"Thinking..."}}]}\n\n' +
              'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n' +
              'data: [DONE]\n\n'
          )
        );
        c.close();
      },
    });

    let capturedBody: any = null;
    const nvidiaFetch = async (url: string, init?: RequestInit) => {
      expect(url).toContain('integrate.api.nvidia.com');
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(reasoningOnlyStream, { status: 200 });
    };

    const req = new Request('https://unfold-sand.vercel.app/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.2',
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Explain this screen' }],
        max_tokens: 1024,
      }),
    });

    const res = await handleChatRequest(req, { env: nvidiaEnv, limiter: chatLimiter, fetchImpl: nvidiaFetch as any });
    expect(res.status).toBe(200);
    expect(capturedBody.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(capturedBody.max_tokens).toBe(2048);

    const body = await res.text();
    expect(body).toContain('"type":"error"');
    expect(body).toContain('internal reasoning');
  });
});
