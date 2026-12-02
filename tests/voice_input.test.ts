// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleSessionRequest } from '../api/session';
import { handleTranscribeTokenRequest } from '../api/transcribe-token';
import { SlidingWindowRateLimiter } from '../api/_lib/rateLimit';
import { VoiceInputService, float32ToPcm16 } from '../src/services/VoiceInputService';

const TEST_ENV = {
  NODE_ENV: 'test',
  ASSEMBLYAI_API_KEY: 'aai-test-secret-do-not-leak',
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

describe('Transcription Token Proxy (/api/transcribe-token)', () => {
  let limiter: SlidingWindowRateLimiter;

  beforeEach(() => {
    limiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxPerWindow: 2, maxPerDay: 10 });
  });

  it('rejects unauthenticated requests with 401 and returns 500 when unconfigured', async () => {
    const noAuth = new Request('https://unfold-sand.vercel.app/api/transcribe-token', {
      method: 'POST',
    });
    expect((await handleTranscribeTokenRequest(noAuth, { env: TEST_ENV, limiter })).status).toBe(401);

    const token = await mintToken();
    const unconfiguredReq = new Request('https://unfold-sand.vercel.app/api/transcribe-token', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
    });
    const res = await handleTranscribeTokenRequest(unconfiguredReq, {
      env: { ...TEST_ENV, ASSEMBLYAI_API_KEY: '' },
      limiter,
    });
    expect(res.status).toBe(500);
  });

  it('mints temporary token from AssemblyAI and enforces rate limit', async () => {
    const token = await mintToken();
    const mockFetch = vi.fn(async () => {
      return new Response(JSON.stringify({ token: 'temp_aai_token_123' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    for (let i = 0; i < 2; i++) {
      const req = new Request('https://unfold-sand.vercel.app/api/transcribe-token', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'x-forwarded-for': '10.0.0.1',
        },
      });
      const res = await handleTranscribeTokenRequest(req, { env: TEST_ENV, limiter, fetchImpl: mockFetch as any });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ token: 'temp_aai_token_123' });
    }

    const blockedReq = new Request('https://unfold-sand.vercel.app/api/transcribe-token', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'x-forwarded-for': '10.0.0.1',
      },
    });
    expect(
      (await handleTranscribeTokenRequest(blockedReq, { env: TEST_ENV, limiter, fetchImpl: mockFetch as any })).status
    ).toBe(429);
  });
});

describe('VoiceInputService PCM16 & Turn Assembly (Clicky Port)', () => {
  it('downsamples 48kHz Float32 audio to 16kHz Int16 PCM safely', () => {
    const input = new Float32Array(480);
    for (let i = 0; i < input.length; i++) {
      input[i] = i % 2 === 0 ? 1.5 : -1.5; // test clamping
    }
    const pcm16 = float32ToPcm16(input, 48_000);
    expect(pcm16.length).toBe(160);
    expect(pcm16[0]).toBe(32767);
    expect(pcm16[1]).toBe(-32768);
  });

  it('assembles multi-turn AssemblyAI transcripts and preserves formatted turns', () => {
    const partials: string[] = [];
    const errors: string[] = [];
    const voice = new VoiceInputService({
      onPartialTranscript: (t) => partials.push(t),
      onError: (e) => errors.push(e),
    });

    voice.handleAssemblyAIMessage(
      JSON.stringify({ type: 'Turn', turn_order: 0, transcript: 'explain', end_of_turn: false })
    );
    voice.handleAssemblyAIMessage(
      JSON.stringify({
        type: 'Turn',
        turn_order: 0,
        transcript: 'Explain tangents.',
        end_of_turn: true,
        turn_is_formatted: true,
      })
    );
    // Unformatted duplicate for same turn should not overwrite formatted turn
    voice.handleAssemblyAIMessage(
      JSON.stringify({
        type: 'Turn',
        turn_order: 0,
        transcript: 'explain tangents',
        end_of_turn: true,
        turn_is_formatted: false,
      })
    );
    voice.handleAssemblyAIMessage(
      JSON.stringify({ type: 'Turn', turn_order: 1, transcript: 'please', end_of_turn: false })
    );

    expect(partials[partials.length - 1]).toBe('Explain tangents. please');

    voice.handleAssemblyAIMessage(JSON.stringify({ type: 'Error', error: 'mic_timeout' }));
    expect(errors).toEqual(['mic_timeout']);

    voice.cancel();
    expect(voice.getState()).toBe('idle');
  });

  it('fires onTurnComplete automatically on end_of_turn for hands-free CallManager', () => {
    const completedTurns: string[] = [];
    const voice = new VoiceInputService({
      onTurnComplete: (t) => completedTurns.push(t),
    });

    voice.handleAssemblyAIMessage(
      JSON.stringify({ type: 'Turn', turn_order: 0, transcript: 'what is parseTerm', end_of_turn: true })
    );
    expect(completedTurns).toEqual(['what is parseTerm']);
    voice.cancel();
  });
});
