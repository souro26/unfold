// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  extractSpeakableSentences,
  parsePointingTags,
  stripPointingTagsForSpeech,
} from '../src/utils/pointParser';
import { handleSessionRequest } from '../api/session';
import { handleTtsRequest } from '../api/tts';
import { SlidingWindowRateLimiter } from '../api/_lib/rateLimit';

const TEST_ENV = {
  NODE_ENV: 'test',
  ELEVENLABS_API_KEY: 'xi-test-secret-key',
  ELEVENLABS_VOICE_ID: 'voice_123',
  UNFOLD_SESSION_SECRET: 'test-session-secret-at-least-32-chars-long',
  ALLOWED_ORIGINS: 'https://unfold-sand.vercel.app',
};

async function mintToken(): Promise<string> {
  const req = new Request('https://unfold-sand.vercel.app/api/session', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://unfold-sand.vercel.app',
      'x-forwarded-for': '10.0.0.1',
    },
    body: '{}',
  });
  const res = await handleSessionRequest(req, TEST_ENV, new SlidingWindowRateLimiter());
  const data = await res.json();
  return data.token;
}

describe('Pointing & Focus Tag Parser (Clicky Port)', () => {
  it('parses [POINT:x,y:label] and strips tag from cleanText', () => {
    const res = parsePointingTags(
      'Click the run button up top. [POINT:1100,42:run button]'
    );
    expect(res.cleanText).toBe('Click the run button up top.');
    expect(res.point).toEqual({
      x: 1100,
      y: 42,
      label: 'run button',
      screenNumber: undefined,
    });
    expect(res.hasNoneTag).toBe(false);
  });

  it('parses [POINT:none] and [FOCUS:element_id:label]', () => {
    const noneRes = parsePointingTags('Here is the overview. [POINT:none]');
    expect(noneRes.cleanText).toBe('Here is the overview.');
    expect(noneRes.point).toBeNull();
    expect(noneRes.hasNoneTag).toBe(true);

    const focusRes = parsePointingTags(
      'Notice the 90 degree angle here. [FOCUS:tan_sq_1:90 degree angle]'
    );
    expect(focusRes.cleanText).toBe('Notice the 90 degree angle here.');
    expect(focusRes.focus).toEqual({
      elementId: 'tan_sq_1',
      label: '90 degree angle',
    });
  });

  it('strips complete and partial trailing tags before speech', () => {
    expect(
      stripPointingTagsForSpeech('Look right here. [POINT:320,180:bug]')
    ).toBe('Look right here.');
    expect(
      stripPointingTagsForSpeech('Look right here. [POINT:320,18')
    ).toBe('Look right here.');
  });

  it('extracts completed speakable sentences incrementally while ignoring reasoning and JSON blocks', () => {
    const stream1 = '<reasoning>Internal thought.</reasoning> Look at the circle! Now draw';
    const r1 = extractSpeakableSentences(stream1, 0);
    expect(r1.sentences).toEqual(['Look at the circle!']);

    const stream2 = `${stream1} the tangent line. \`\`\`json\n{"steps":[]}\n\`\`\` [POINT:100,200:here]`;
    const r2 = extractSpeakableSentences(stream2, r1.nextOffset);
    expect(r2.sentences).toEqual(['Now draw the tangent line.']);
  });
});

describe('Neural TTS Proxy (/api/tts)', () => {
  let limiter: SlidingWindowRateLimiter;

  beforeEach(() => {
    limiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxPerWindow: 3, maxPerDay: 10 });
  });

  it('rejects unauthenticated requests with 401', async () => {
    const req = new Request('https://unfold-sand.vercel.app/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hello' }),
    });
    const res = await handleTtsRequest(req, { env: TEST_ENV, limiter });
    expect(res.status).toBe(401);
  });

  it('validates text length and enforces rate limit', async () => {
    const token = await mintToken();
    const badReq = new Request('https://unfold-sand.vercel.app/api/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: JSON.stringify({ text: '   ' }),
    });
    expect((await handleTtsRequest(badReq, { env: TEST_ENV, limiter })).status).toBe(400);

    const mockFetch = vi.fn(async () => {
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      });
    });

    for (let i = 0; i < 2; i++) {
      const okReq = new Request('https://unfold-sand.vercel.app/api/tts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'x-forwarded-for': '10.0.0.1',
        },
        body: JSON.stringify({ text: 'Hello student' }),
      });
      const res = await handleTtsRequest(okReq, { env: TEST_ENV, limiter, fetchImpl: mockFetch as any });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('audio/mpeg');
    }

    const blockedReq = new Request('https://unfold-sand.vercel.app/api/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
      body: JSON.stringify({ text: 'Third call' }),
    });
    expect((await handleTtsRequest(blockedReq, { env: TEST_ENV, limiter, fetchImpl: mockFetch as any })).status).toBe(429);
  });
});
