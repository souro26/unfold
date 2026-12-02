/**
 * VoiceInputService — Push-to-Talk & Streaming Speech-to-Text
 *
 * AssemblyAI v3 WebSocket streaming protocol, turn assembly, and ForceEndpoint
 * grace-period logic adapted from Clicky's AssemblyAIStreamingTranscriptionProvider.swift
 * and BuddyDictationManager.swift (MIT License, Copyright (c) 2026 Farza).
 *
 * Falls back automatically to browser SpeechRecognition / webkitSpeechRecognition
 * when AssemblyAI is not configured on the server.
 */

import { StreamClient } from './StreamClient';

export type VoiceInputState = 'idle' | 'connecting' | 'listening' | 'finalizing';

export interface VoiceInputCallbacks {
  onStateChange?: (state: VoiceInputState) => void;
  onPartialTranscript?: (text: string) => void;
  onTurnComplete?: (transcript: string) => void;
  onAudioLevel?: (level: number) => void;
  onError?: (message: string) => void;
}

interface StoredTurn {
  text: string;
  isFormatted: boolean;
}

const TARGET_SAMPLE_RATE = 16_000;
const EXPLICIT_FINAL_GRACE_MS = 1400;

export function float32ToPcm16(input: Float32Array, inputSampleRate: number): Int16Array {
  if (inputSampleRate === TARGET_SAMPLE_RATE || inputSampleRate <= 0) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const srcIdx = Math.min(input.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, input[srcIdx]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export class VoiceInputService {
  private state: VoiceInputState = 'idle';
  private callbacks: VoiceInputCallbacks;
  private streamClient: StreamClient;

  // AssemblyAI WS + Web Audio state
  private ws: WebSocket | null = null;
  private mediaStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private abortController: AbortController | null = null;

  // Turn assembly state (ported from Clicky)
  private storedTurns: Map<number, StoredTurn> = new Map();
  private activeTurnOrder: number | null = null;
  private activeTurnText: string = '';
  private latestTranscript: string = '';
  private activeKeyterms: string[] = [];
  private finalResolve: ((text: string) => void) | null = null;
  private finalTimer: ReturnType<typeof setTimeout> | null = null;

  // Web Speech fallback state
  private recognition: any = null;
  private usingSpeechRecognitionFallback: boolean = false;
  private speechEndpointTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: VoiceInputCallbacks = {}, streamClient?: StreamClient) {
    this.callbacks = callbacks;
    this.streamClient = streamClient ?? StreamClient.getInstance();
  }

  public getState(): VoiceInputState {
    return this.state;
  }

  public isActive(): boolean {
    return this.state !== 'idle';
  }

  private setState(next: VoiceInputState): void {
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }

  public async start(options?: { keyterms?: string[] }): Promise<void> {
    if (this.state !== 'idle') return;
    this.resetTurnState();
    this.activeKeyterms = (options?.keyterms || [])
      .map((t) => t.trim())
      .filter((t) => t.length >= 2 && t.length <= 48)
      .slice(0, 25);
    this.setState('connecting');
    this.abortController = new AbortController();

    try {
      const token = await this.streamClient.fetchTranscribeToken(this.abortController.signal);
      if (this.abortController.signal.aborted) return;
      await this.startAssemblyAISession(token);
      this.usingSpeechRecognitionFallback = false;
      this.setState('listening');
    } catch (err: any) {
      if (this.abortController?.signal.aborted || err?.code === 'aborted') {
        this.cleanup();
        this.setState('idle');
        return;
      }

      // Fall back to browser SpeechRecognition if AssemblyAI is unconfigured or unavailable
      const startedFallback = this.startWebSpeechFallback();
      if (startedFallback) {
        this.usingSpeechRecognitionFallback = true;
        this.setState('listening');
      } else {
        this.cleanup();
        this.setState('idle');
        const msg = err?.message || 'Voice input is not available in this browser.';
        this.callbacks.onError?.(msg);
        throw new Error(msg);
      }
    }
  }

  public async stopAndGetTranscript(): Promise<string> {
    if (this.state === 'idle') return '';
    this.setState('finalizing');

    if (this.usingSpeechRecognitionFallback) {
      return await new Promise<string>((resolve) => {
        const text = this.latestTranscript.trim();
        try {
          this.recognition?.stop();
        } catch {}
        setTimeout(() => {
          const final = this.latestTranscript.trim() || text;
          this.cleanup();
          this.setState('idle');
          resolve(final);
        }, 250);
      });
    }

    // AssemblyAI ForceEndpoint + 1.4s grace period (Clicky pattern)
    return await new Promise<string>((resolve) => {
      this.finalResolve = resolve;

      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ type: 'ForceEndpoint' }));
        } catch {}
      }

      this.finalTimer = setTimeout(() => {
        this.finishFinalizing(this.composeFullTranscript());
      }, EXPLICIT_FINAL_GRACE_MS);
    });
  }

  public cancel(): void {
    this.abortController?.abort();
    if (this.finalResolve) {
      this.finalResolve('');
      this.finalResolve = null;
    }
    this.cleanup();
    this.setState('idle');
  }

  private finishFinalizing(text: string): void {
    if (this.finalTimer) {
      clearTimeout(this.finalTimer);
      this.finalTimer = null;
    }
    if (this.speechEndpointTimer) {
      clearTimeout(this.speechEndpointTimer);
      this.speechEndpointTimer = null;
    }
    const resolve = this.finalResolve;
    this.finalResolve = null;
    const cleaned = text.trim();
    this.cleanup();
    this.setState('idle');
    resolve?.(cleaned);
  }

  private async startAssemblyAISession(token: string): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not supported in this environment.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
      },
    });
    this.mediaStream = stream;

    const params = new URLSearchParams({
      sample_rate: String(TARGET_SAMPLE_RATE),
      format_turns: 'true',
      token,
    });
    if (this.activeKeyterms.length > 0) {
      params.set('keyterms_prompt', JSON.stringify(this.activeKeyterms));
    }
    const wsUrl = `wss://streaming.assemblyai.com/v3/ws?${params.toString()}`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('AssemblyAI connection timed out.')), 8000);
      ws.onopen = () => {
        clearTimeout(timeout);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('AssemblyAI WebSocket connection failed.'));
      };
    });

    ws.onmessage = (event) => {
      this.handleAssemblyAIMessage(String(event.data || ''));
    };
    ws.onclose = () => {
      if (this.finalResolve) {
        this.finishFinalizing(this.composeFullTranscript());
      }
    };

    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    const audioCtx = new AudioCtx();
    this.audioContext = audioCtx;

    const source = audioCtx.createMediaStreamSource(stream);
    this.sourceNode = source;
    const processor = audioCtx.createScriptProcessor(4096, 1, 1);
    this.processorNode = processor;

    processor.onaudioprocess = (e) => {
      if (this.state !== 'listening' || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const input = e.inputBuffer.getChannelData(0);

      // Compute RMS power level for UI waveform feedback
      let sum = 0;
      for (let i = 0; i < input.length; i++) {
        sum += input[i] * input[i];
      }
      const rms = Math.sqrt(sum / Math.max(1, input.length));
      this.callbacks.onAudioLevel?.(Math.min(1, rms * 4));

      const pcm16 = float32ToPcm16(input, audioCtx.sampleRate);
      this.ws.send(pcm16.buffer);
    };

    source.connect(processor);
    processor.connect(audioCtx.destination);
  }

  public handleAssemblyAIMessage(raw: string): void {
    let payload: any;
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }

    const type = String(payload?.type || '').toLowerCase();
    if (type === 'turn') {
      const transcriptText = typeof payload.transcript === 'string' ? payload.transcript.trim() : '';
      const turnOrder =
        typeof payload.turn_order === 'number'
          ? payload.turn_order
          : this.activeTurnOrder ?? this.getNextTurnOrder();

      if (payload.end_of_turn === true || payload.turn_is_formatted === true) {
        this.activeTurnOrder = null;
        this.activeTurnText = '';
        if (transcriptText) {
          const existing = this.storedTurns.get(turnOrder);
          if (!(existing?.isFormatted && !payload.turn_is_formatted)) {
            this.storedTurns.set(turnOrder, {
              text: transcriptText,
              isFormatted: payload.turn_is_formatted === true,
            });
          }
        }
      } else {
        this.activeTurnOrder = turnOrder;
        this.activeTurnText = transcriptText;
      }

      const full = this.composeFullTranscript();
      this.latestTranscript = full;
      if (full) {
        this.callbacks.onPartialTranscript?.(full);
      }

      if (this.finalResolve && (payload.end_of_turn === true || payload.turn_is_formatted === true)) {
        this.finishFinalizing(full);
      } else if (!this.finalResolve && payload.end_of_turn === true && full && this.callbacks.onTurnComplete) {
        const completed = full;
        this.resetTurnState();
        this.callbacks.onTurnComplete(completed);
      }
    } else if (type === 'termination') {
      if (this.finalResolve) {
        this.finishFinalizing(this.composeFullTranscript());
      }
    } else if (type === 'error') {
      const msg = payload.error || payload.message || 'Transcription error.';
      this.callbacks.onError?.(msg);
      if (this.finalResolve) {
        this.finishFinalizing(this.composeFullTranscript());
      }
    }
  }

  private getNextTurnOrder(): number {
    let max = -1;
    for (const k of this.storedTurns.keys()) {
      if (k > max) max = k;
    }
    return max + 1;
  }

  private composeFullTranscript(): string {
    const committed = Array.from(this.storedTurns.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => v.text)
      .filter(Boolean);

    const active = this.activeTurnText.trim();
    if (active) committed.push(active);
    return committed.join(' ').trim() || this.latestTranscript.trim();
  }

  private scheduleWebSpeechEndpoint(delayMs: number): void {
    if (!this.callbacks.onTurnComplete) return;
    if (this.speechEndpointTimer) {
      clearTimeout(this.speechEndpointTimer);
    }
    this.speechEndpointTimer = setTimeout(() => {
      this.speechEndpointTimer = null;
      if (this.state !== 'listening') return;
      const text = this.latestTranscript.trim();
      if (!text) return;
      this.resetTurnState();
      this.callbacks.onTurnComplete?.(text);
    }, delayMs);
  }

  private startWebSpeechFallback(): boolean {
    if (typeof window === 'undefined') return false;
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return false;

    try {
      const rec = new SR();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';
      rec.onresult = (event: any) => {
        let combined = '';
        let hasFinal = false;
        for (let i = 0; i < event.results.length; i++) {
          combined += event.results[i][0].transcript;
          if (event.results[i].isFinal) hasFinal = true;
        }
        this.latestTranscript = combined.trim();
        if (this.latestTranscript) {
          this.callbacks.onPartialTranscript?.(this.latestTranscript);
          this.scheduleWebSpeechEndpoint(hasFinal ? 950 : 1800);
        }
      };
      rec.onerror = (event: any) => {
        const errCode = String(event?.error || '');
        if (errCode === 'aborted' || errCode === 'no-speech') return;
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed' || errCode === 'audio-capture') {
          this.cleanup();
          this.setState('idle');
          this.callbacks.onError?.(
            errCode === 'audio-capture'
              ? 'No microphone detected.'
              : 'Microphone permission denied. Please allow mic access in your browser.'
          );
          return;
        }
        this.callbacks.onError?.(`Speech recognition error: ${errCode}`);
      };
      rec.onend = () => {
        if (this.state !== 'listening' || this.recognition !== rec) return;
        const pending = this.latestTranscript.trim();
        if (pending && this.callbacks.onTurnComplete) {
          if (this.speechEndpointTimer) {
            clearTimeout(this.speechEndpointTimer);
            this.speechEndpointTimer = null;
          }
          this.resetTurnState();
          this.callbacks.onTurnComplete(pending);
          return;
        }
        // Chrome SpeechRecognition stops after ~10s of silence; restart seamlessly in continuous call mode
        if (this.callbacks.onTurnComplete) {
          try {
            rec.start();
          } catch {}
        }
      };
      rec.start();
      this.recognition = rec;
      return true;
    } catch {
      return false;
    }
  }

  private resetTurnState(): void {
    this.storedTurns.clear();
    this.activeTurnOrder = null;
    this.activeTurnText = '';
    this.latestTranscript = '';
  }

  private cleanup(): void {
    if (this.finalTimer) {
      clearTimeout(this.finalTimer);
      this.finalTimer = null;
    }
    if (this.speechEndpointTimer) {
      clearTimeout(this.speechEndpointTimer);
      this.speechEndpointTimer = null;
    }
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'Terminate' }));
        }
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    if (this.processorNode) {
      try {
        this.processorNode.disconnect();
      } catch {}
      this.processorNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {}
      this.sourceNode = null;
    }
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.recognition) {
      try {
        this.recognition.abort();
      } catch {}
      this.recognition = null;
    }
  }
}
