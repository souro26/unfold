import { describe, it, expect, vi } from 'vitest';
import { StreamClient, StreamError } from '../src/services/StreamClient';
import { CompanionController, CompanionState } from '../src/services/CompanionController';

function makeChunkedStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let idx = 0;
  return new ReadableStream({
    pull(controller) {
      if (idx < chunks.length) {
        controller.enqueue(chunks[idx++]);
      } else {
        controller.close();
      }
    },
  });
}

describe('StreamClient SSE Parsing & Error Handling', () => {
  it('reassembles tokens across arbitrary byte chunks and multi-byte UTF-8 boundaries', async () => {
    const ssePayload =
      'event: content_block_delta\n' +
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello π "}}\n\n' +
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"🧠 world!"}}\n\n' +
      'data: [DONE]\n\n';

    const fullBytes = new TextEncoder().encode(ssePayload);
    // Split at odd byte boundaries (including inside multi-byte UTF-8 sequences for π and 🧠)
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < fullBytes.length; i += 7) {
      chunks.push(fullBytes.slice(i, i + 7));
    }

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/session')) {
        return new Response(JSON.stringify({ token: 'tok.sig', expiresAt: Date.now() + 600_000 }), { status: 200 });
      }
      return new Response(makeChunkedStream(chunks), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const client = new StreamClient({ baseUrl: '', fetchImpl: fetchMock as any });
    const deltas: string[] = [];
    const result = await client.streamChat(
      { messages: [{ role: 'user', content: 'hi' }] },
      { onTextDelta: (d) => deltas.push(d) }
    );

    expect(result).toBe('Hello π 🧠 world!');
    expect(deltas).toEqual(['Hello π ', '🧠 world!']);
  });

  it('aborts stream cleanly via AbortController', async () => {
    const abortController = new AbortController();

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/session')) {
        return new Response(JSON.stringify({ token: 'tok.sig', expiresAt: Date.now() + 600_000 }), { status: 200 });
      }
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(
              new TextEncoder().encode(
                'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"First "}}\n\n'
              )
            );
            init?.signal?.addEventListener('abort', () => {
              controller.error(new DOMException('Aborted', 'AbortError'));
            });
          },
        }),
        { status: 200 }
      );
    });

    const client = new StreamClient({ baseUrl: '', fetchImpl: fetchMock as any });
    await expect(
      client.streamChat(
        { messages: [{ role: 'user', content: 'hi' }] },
        {
          signal: abortController.signal,
          onTextDelta: () => abortController.abort(),
        }
      )
    ).rejects.toMatchObject({ code: 'aborted' });
  });

  it('throws malformed_stream on invalid SSE JSON and provider_error on SSE error event', async () => {
    const badJsonFetch = vi.fn(async (url: string) => {
      if (url.endsWith('/api/session')) {
        return new Response(JSON.stringify({ token: 'tok.sig', expiresAt: Date.now() + 600_000 }), { status: 200 });
      }
      return new Response(
        makeChunkedStream([new TextEncoder().encode('data: {not-json}\n\n')]),
        { status: 200 }
      );
    });

    const c1 = new StreamClient({ baseUrl: '', fetchImpl: badJsonFetch as any });
    await expect(c1.streamChat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({
      code: 'malformed_stream',
    });

    const sseErrFetch = vi.fn(async (url: string) => {
      if (url.endsWith('/api/session')) {
        return new Response(JSON.stringify({ token: 'tok.sig', expiresAt: Date.now() + 600_000 }), { status: 200 });
      }
      return new Response(
        makeChunkedStream([
          new TextEncoder().encode('data: {"type":"error","error":{"message":"overloaded"}}\n\n'),
        ]),
        { status: 200 }
      );
    });

    const c2 = new StreamClient({ baseUrl: '', fetchImpl: sseErrFetch as any });
    await expect(c2.streamChat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({
      code: 'provider_error',
      message: 'overloaded',
    });
  });

  it('maps network failure to StreamError(network_error) and retries once on 401', async () => {
    let chatCalls = 0;
    const retryFetch = vi.fn(async (url: string) => {
      if (url.endsWith('/api/session')) {
        return new Response(JSON.stringify({ token: `tok.${chatCalls}`, expiresAt: Date.now() + 600_000 }), { status: 200 });
      }
      chatCalls++;
      if (chatCalls === 1) {
        return new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'expired' } }), { status: 401 });
      }
      return new Response(
        makeChunkedStream([
          new TextEncoder().encode('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"OK"}}\n\n'),
        ]),
        { status: 200 }
      );
    });

    const client = new StreamClient({ baseUrl: '', fetchImpl: retryFetch as any });
    const text = await client.streamChat({ messages: [{ role: 'user', content: 'hi' }] });
    expect(text).toBe('OK');
    expect(chatCalls).toBe(2);

    const netErrClient = new StreamClient({
      baseUrl: '',
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch');
      }) as any,
    });
    await expect(netErrClient.streamChat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toBeInstanceOf(
      StreamError
    );
  });
});

describe('CompanionController Request Lifecycle', () => {
  it('transitions idle -> processing -> streaming -> idle on success', async () => {
    const controller = new CompanionController();
    const observed: CompanionState[] = [];
    controller.subscribe((s) => observed.push(s.state));

    const outcome = await controller.runRequest(async (ctx) => {
      ctx.markStreaming();
      return 'done';
    });

    expect(outcome).toEqual({ status: 'completed', result: 'done' });
    expect(observed).toEqual(['idle', 'processing', 'streaming', 'idle']);
  });

  it('cancels prior active request when a new request starts', async () => {
    const controller = new CompanionController();
    let firstAborted = false;

    const p1 = controller.runRequest(
      (ctx) =>
        new Promise<string>((_resolve, reject) => {
          ctx.signal.addEventListener('abort', () => {
            firstAborted = true;
            reject(new StreamError('aborted', 'cancelled'));
          });
        })
    );

    const p2 = controller.runRequest(async (ctx) => {
      ctx.markStreaming();
      return 'second-won';
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(firstAborted).toBe(true);
    expect(r1).toEqual({ status: 'cancelled' });
    expect(r2).toEqual({ status: 'completed', result: 'second-won' });
    expect(controller.getState()).toBe('idle');
  });

  it('transitions to error state on failure and recovers on resetError()', async () => {
    const controller = new CompanionController();
    await expect(
      controller.runRequest(async () => {
        throw new Error('Upstream 502');
      })
    ).rejects.toThrow('Upstream 502');

    expect(controller.getState()).toBe('error');
    expect(controller.getSnapshot().errorMessage).toBe('Upstream 502');

    controller.resetError();
    expect(controller.getState()).toBe('idle');
  });
});
