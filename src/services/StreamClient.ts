/**
 * StreamClient — Server-Sent Events (SSE) Streaming Client for Unfold
 *
 * SSE `content_block_delta` / `text_delta` parsing adapted from Clicky's
 * ClaudeAPI.swift (MIT License, Copyright (c) 2026 Farza).
 *
 * Security: Session tokens are held strictly in memory (never localStorage),
 * and provider API keys never touch the browser.
 */

export type StreamErrorCode =
  | 'aborted'
  | 'unauthorized'
  | 'forbidden'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'payload_too_large'
  | 'provider_error'
  | 'provider_timeout'
  | 'malformed_stream'
  | 'network_error';

export class StreamError extends Error {
  public readonly code: StreamErrorCode;
  public readonly status?: number;
  public readonly retryAfterSeconds?: number;

  constructor(
    code: StreamErrorCode,
    message: string,
    options?: { status?: number; retryAfterSeconds?: number }
  ) {
    super(message);
    this.name = 'StreamError';
    this.code = code;
    this.status = options?.status;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

export interface StreamChatMessage {
  role: 'user' | 'assistant';
  content:
    | string
    | Array<
        | { type: 'text'; text: string }
        | {
            type: 'image';
            source: { type: 'base64'; media_type: 'image/jpeg' | 'image/png' | 'image/webp'; data: string };
          }
      >;
}

export interface StreamChatRequest {
  model?: string;
  system?: string;
  messages: StreamChatMessage[];
  max_tokens?: number;
  temperature?: number;
}

export interface StreamChatCallbacks {
  signal?: AbortSignal;
  onTextDelta?: (delta: string, accumulated: string) => void;
}

interface CachedSession {
  token: string;
  expiresAt: number;
}

export class StreamClient {
  private static instance: StreamClient;
  private cachedSession: CachedSession | null = null;
  private accessCode: string | null = null;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: { baseUrl?: string; fetchImpl?: typeof fetch }) {
    const envBase =
      typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL
        ? String((import.meta as any).env.VITE_API_BASE_URL).replace(/\/+$/, '')
        : '';
    this.baseUrl = options?.baseUrl !== undefined ? options.baseUrl.replace(/\/+$/, '') : envBase;
    this.fetchImpl = options?.fetchImpl ?? ((...args) => fetch(...args));
  }

  public static getInstance(): StreamClient {
    if (!StreamClient.instance) {
      StreamClient.instance = new StreamClient();
    }
    return StreamClient.instance;
  }

  public setAccessCode(code: string | null): void {
    this.accessCode = code?.trim() || null;
    this.cachedSession = null;
  }

  public clearSession(): void {
    this.cachedSession = null;
  }

  /**
   * Eagerly pre-mints a session token in the background (adapted from Clicky's
   * ClaudeAPI.swift TLS warmup) so the first user prompt has zero session-init delay.
   */
  public warmUp(): void {
    void this.ensureSessionToken().catch(() => {
      // Best-effort warmup; real errors surface when streamChat is invoked
    });
  }

  private async ensureSessionToken(signal?: AbortSignal): Promise<string> {
    const now = Date.now();
    if (this.cachedSession && this.cachedSession.expiresAt - now > 30_000) {
      return this.cachedSession.token;
    }

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.accessCode ? { accessCode: this.accessCode } : {}),
        signal,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw new StreamError('aborted', 'Request cancelled.');
      }
      throw new StreamError('network_error', 'Unable to reach session service.');
    }

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const msg = errBody?.error?.message || `Session authentication failed (HTTP ${res.status}).`;
      if (res.status === 401) {
        throw new StreamError('unauthorized', msg, { status: res.status });
      }
      if (res.status === 403) {
        throw new StreamError('forbidden', msg, { status: res.status });
      }
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after') || '0') || undefined;
        throw new StreamError('rate_limited', msg, { status: res.status, retryAfterSeconds: retryAfter });
      }
      throw new StreamError('provider_error', msg, { status: res.status });
    }

    const data = await res.json();
    if (!data?.token || typeof data.token !== 'string') {
      throw new StreamError('malformed_stream', 'Session service returned an invalid token payload.');
    }

    this.cachedSession = {
      token: data.token,
      expiresAt: typeof data.expiresAt === 'number' ? data.expiresAt : now + 600_000,
    };
    return this.cachedSession.token;
  }

  public async streamChat(
    request: StreamChatRequest,
    callbacks: StreamChatCallbacks = {}
  ): Promise<string> {
    if (callbacks.signal?.aborted) {
      throw new StreamError('aborted', 'Request cancelled.');
    }

    let token = await this.ensureSessionToken(callbacks.signal);
    let response = await this.postChat(request, token, callbacks.signal);

    // Retry once with a fresh session token on 401 (e.g. token expired mid-idle)
    if (response.status === 401) {
      this.clearSession();
      token = await this.ensureSessionToken(callbacks.signal);
      response = await this.postChat(request, token, callbacks.signal);
    }

    if (!response.ok) {
      throw await this.mapHttpError(response);
    }

    if (!response.body) {
      throw new StreamError('malformed_stream', 'Response stream body is missing.');
    }

    return await this.consumeSSEStream(response.body, callbacks);
  }

  public async synthesizeTTS(text: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    if (signal?.aborted) {
      throw new StreamError('aborted', 'TTS request cancelled.');
    }

    let token = await this.ensureSessionToken(signal);
    let res = await this.postTts(text, token, signal);

    if (res.status === 401) {
      this.clearSession();
      token = await this.ensureSessionToken(signal);
      res = await this.postTts(text, token, signal);
    }

    if (!res.ok) {
      throw await this.mapHttpError(res);
    }

    return await res.arrayBuffer();
  }

  public async fetchTranscribeToken(signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) {
      throw new StreamError('aborted', 'Token request cancelled.');
    }

    let sessionToken = await this.ensureSessionToken(signal);
    let res = await this.postTranscribeToken(sessionToken, signal);

    if (res.status === 401) {
      this.clearSession();
      sessionToken = await this.ensureSessionToken(signal);
      res = await this.postTranscribeToken(sessionToken, signal);
    }

    if (!res.ok) {
      throw await this.mapHttpError(res);
    }

    const data = await res.json().catch(() => ({}));
    if (!data?.token || typeof data.token !== 'string') {
      throw new StreamError('malformed_stream', 'Invalid transcription token response.');
    }
    return data.token;
  }

  public async generateSceneMedia(
    query: string,
    visualPrompt?: string,
    signal?: AbortSignal
  ): Promise<{ mediaType: 'video' | 'image' | 'none'; url: string; source: string }> {
    const cleanQuery = query.trim();
    if (!cleanQuery) return { mediaType: 'none', url: '', source: 'none' };

    try {
      let token = await this.ensureSessionToken(signal);
      let res = await this.fetchImpl(`${this.baseUrl}/api/generate-video`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query: cleanQuery, visualPrompt: visualPrompt || cleanQuery }),
        signal,
      });

      if (res.status === 401) {
        this.clearSession();
        token = await this.ensureSessionToken(signal);
        res = await this.fetchImpl(`${this.baseUrl}/api/generate-video`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ query: cleanQuery, visualPrompt: visualPrompt || cleanQuery }),
          signal,
        });
      }

      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.url && (data.mediaType === 'video' || data.mediaType === 'image')) {
          return {
            mediaType: data.mediaType,
            url: data.url,
            source: String(data.source || 'proxy'),
          };
        }
      }
    } catch {}

    // Direct client-side Wikimedia Commons fallback (useful when running plain Vite dev server without /api/*)
    try {
      const imgRes = await this.fetchImpl(
        `https://commons.wikimedia.org/w/api.php?action=query&origin=*&generator=search&gsrsearch=${encodeURIComponent(
          cleanQuery
        )}&gsrnamespace=6&gsrlimit=4&prop=imageinfo&iiprop=url|mime&iiurlwidth=1280&format=json`,
        { signal }
      );
      if (imgRes.ok) {
        const imgData: any = await imgRes.json();
        const pages = Object.values(imgData?.query?.pages || {}) as any[];
        for (const page of pages) {
          const info = page?.imageinfo?.[0];
          const mime = String(info?.mime || '');
          if (info?.url && (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp')) {
            return { mediaType: 'image', url: info.thumburl || info.url, source: 'wikimedia-direct' };
          }
        }
      }
    } catch {}

    return { mediaType: 'none', url: '', source: 'none' };
  }

  private async postTranscribeToken(token: string, signal?: AbortSignal): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.baseUrl}/api/transcribe-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: '{}',
        signal,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw new StreamError('aborted', 'Token request cancelled.');
      }
      throw new StreamError('network_error', 'Network error requesting transcription token.');
    }
  }

  private async postTts(text: string, token: string, signal?: AbortSignal): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.baseUrl}/api/tts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ text, model_id: 'eleven_flash_v2_5' }),
        signal,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw new StreamError('aborted', 'TTS request cancelled.');
      }
      throw new StreamError('network_error', 'Network error during TTS synthesis.');
    }
  }

  private async postChat(
    request: StreamChatRequest,
    token: string,
    signal?: AbortSignal
  ): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify(request),
        signal,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw new StreamError('aborted', 'Request cancelled.');
      }
      throw new StreamError('network_error', 'Network error while connecting to AI service.');
    }
  }

  private async mapHttpError(response: Response): Promise<StreamError> {
    const body = await response.json().catch(() => ({}));
    const code = body?.error?.code as string | undefined;
    const message = body?.error?.message || `AI request failed (HTTP ${response.status}).`;
    const retryAfter = Number(response.headers.get('retry-after') || '0') || undefined;

    switch (response.status) {
      case 401:
        return new StreamError('unauthorized', message, { status: 401 });
      case 403:
        return new StreamError('forbidden', message, { status: 403 });
      case 413:
        return new StreamError('payload_too_large', message, { status: 413 });
      case 429:
        return new StreamError(
          code === 'quota_exceeded' ? 'quota_exceeded' : 'rate_limited',
          message,
          { status: 429, retryAfterSeconds: retryAfter }
        );
      case 504:
        return new StreamError('provider_timeout', message, { status: 504 });
      default:
        return new StreamError('provider_error', message, { status: response.status });
    }
  }

  private async consumeSSEStream(
    body: ReadableStream<Uint8Array>,
    callbacks: StreamChatCallbacks
  ): Promise<string> {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    let lineBuffer = '';
    let accumulatedText = '';

    try {
      while (true) {
        if (callbacks.signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new StreamError('aborted', 'Request cancelled.');
        }

        const { done, value } = await reader.read();
        if (done) {
          break;
        }

        lineBuffer += decoder.decode(value, { stream: true });
        const lines = lineBuffer.split(/\r?\n/);
        // Keep trailing incomplete line in buffer until next chunk or EOF
        lineBuffer = lines.pop() ?? '';

        for (const line of lines) {
          const finished = this.processSSELine(line, (delta) => {
            accumulatedText += delta;
            callbacks.onTextDelta?.(delta, accumulatedText);
          });
          if (finished) {
            await reader.cancel().catch(() => {});
            return accumulatedText;
          }
        }
      }

      // Flush remaining UTF-8 bytes and trailing buffered line at EOF
      lineBuffer += decoder.decode();
      if (lineBuffer.trim()) {
        this.processSSELine(lineBuffer, (delta) => {
          accumulatedText += delta;
          callbacks.onTextDelta?.(delta, accumulatedText);
        });
      }

      return accumulatedText;
    } catch (err: any) {
      if (err instanceof StreamError) {
        throw err;
      }
      if (err?.name === 'AbortError' || callbacks.signal?.aborted) {
        throw new StreamError('aborted', 'Request cancelled.');
      }
      throw new StreamError('malformed_stream', err?.message || 'Stream interrupted unexpectedly.');
    } finally {
      reader.releaseLock();
    }
  }

  /**
   * Parses a single SSE line. Returns true if stream termination marker is reached.
   */
  private processSSELine(rawLine: string, onDelta: (text: string) => void): boolean {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith(':') || line.startsWith('event:')) {
      return false;
    }

    if (!line.startsWith('data:')) {
      return false;
    }

    const jsonString = line.slice(5).trimStart();
    if (!jsonString) {
      return false;
    }

    if (jsonString === '[DONE]') {
      return true;
    }

    let eventPayload: any;
    try {
      eventPayload = JSON.parse(jsonString);
    } catch {
      throw new StreamError('malformed_stream', 'Received malformed JSON event in stream.');
    }

    if (eventPayload?.type === 'error') {
      const msg = eventPayload?.error?.message || 'Upstream provider reported a stream error.';
      throw new StreamError('provider_error', msg);
    }

    if (eventPayload?.type === 'message_stop') {
      return true;
    }

    if (
      eventPayload?.type === 'content_block_delta' &&
      eventPayload?.delta?.type === 'text_delta' &&
      typeof eventPayload?.delta?.text === 'string'
    ) {
      onDelta(eventPayload.delta.text);
    }

    return false;
  }
}
