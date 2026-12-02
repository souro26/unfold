/**
 * CallManager — Hands-Free Continuous Voice Call State Machine
 *
 * Combines Jasondaou1/AI-Tutor (`core/call_manager.py`) continuous call loop,
 * voice hang-up detection, and barge-in buffering with farzaa/clicky's
 * CompanionManager interruptibility and audio state transitions.
 */

import { SpeechService } from './speech';
import { VoiceInputService } from './VoiceInputService';

export type CallState = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface CallManagerCallbacks {
  onStateChange?: (state: CallState) => void;
  onPartialTranscript?: (text: string) => void;
  onUserSaid?: (text: string) => void;
  onAiResponse?: (text: string) => void;
  onError?: (message: string) => void;
  onCallEndedByVoice?: () => void;
  /**
   * Called when the user finishes an utterance during a live call.
   * Should return the AI's concise spoken reply.
   */
  onAskQuestion: (question: string, signal: AbortSignal) => Promise<string>;
}

const END_CALL_RE =
  /^(?:end(?:\s+the)?\s+call|stop(?:\s+talking)?|goodbye|bye(?:\s+bye)?|hang\s+up|that'?s\s+all|quit|cancel(?:\s+the)?\s+call|stop\s+listening|i'?m\s+done|we'?re\s+done)\s*[.!?]*$/i;

export function isEndCallCommand(text: string): boolean {
  return END_CALL_RE.test(text.trim());
}

export class CallManager {
  private active = false;
  private state: CallState = 'idle';
  private pendingSpeech: string | null = null;
  private abortController: AbortController | null = null;
  private readonly callbacks: CallManagerCallbacks;
  private readonly voiceInput: VoiceInputService;

  constructor(callbacks: CallManagerCallbacks, voiceInput?: VoiceInputService) {
    this.callbacks = callbacks;
    this.voiceInput =
      voiceInput ??
      new VoiceInputService({
        onPartialTranscript: (text) => this.callbacks.onPartialTranscript?.(text),
        onTurnComplete: (transcript) => {
          void this.handleAutoTurn(transcript);
        },
        onError: (msg) => {
          this.callbacks.onError?.(msg);
          if (this.active && !this.voiceInput.isActive()) {
            this.endCall();
          }
        },
      });
  }

  public isActive(): boolean {
    return this.active;
  }

  public getState(): CallState {
    return this.state;
  }

  public async startCall(): Promise<void> {
    if (this.active) return;
    this.active = true;
    this.pendingSpeech = null;
    SpeechService.stop();
    await this.listenNextTurn();
  }

  public endCall(): void {
    this.active = false;
    this.pendingSpeech = null;
    this.abortController?.abort();
    this.abortController = null;
    if (this.voiceInput.isActive()) {
      void this.voiceInput.stopAndGetTranscript().catch(() => {});
    }
    SpeechService.stop();
    this.setState('idle');
  }

  /**
   * Cuts AI speech mid-sentence and immediately returns to listening (Clicky/AI-Tutor barge-in).
   */
  public async interruptSpeech(): Promise<void> {
    if (!this.active) return;
    this.abortController?.abort();
    this.abortController = null;
    SpeechService.stop();
    this.pendingSpeech = null;
    await this.listenNextTurn();
  }

  /**
   * Submits a typed or externally transcribed message during an active call.
   */
  public async sendText(text: string): Promise<void> {
    const clean = text.trim();
    if (!clean) return;
    if (isEndCallCommand(clean)) {
      this.endCall();
      this.callbacks.onCallEndedByVoice?.();
      return;
    }

    if (this.state === 'speaking') {
      this.pendingSpeech = clean;
      await this.interruptSpeech();
      return;
    }

    if (this.state === 'thinking') {
      this.pendingSpeech = clean;
      return;
    }

    if (this.voiceInput.isActive()) {
      await this.voiceInput.stopAndGetTranscript().catch(() => {});
    }

    await this.handleUserInput(clean);
  }

  /**
   * Flushes the current voice utterance immediately (Done speaking button).
   */
  public async flushUserSpeech(): Promise<void> {
    if (!this.active || this.state !== 'listening') return;
    const transcript = (await this.voiceInput.stopAndGetTranscript().catch(() => '')).trim();
    if (!this.active) return;
    if (!transcript) {
      await this.listenNextTurn();
      return;
    }
    if (isEndCallCommand(transcript)) {
      this.endCall();
      this.callbacks.onCallEndedByVoice?.();
      return;
    }
    await this.handleUserInput(transcript);
  }

  private async handleAutoTurn(transcript: string): Promise<void> {
    const clean = transcript.trim();
    if (!this.active || this.state !== 'listening' || !clean) return;
    if (this.voiceInput.isActive()) {
      await this.voiceInput.stopAndGetTranscript().catch(() => {});
    }
    if (!this.active) return;
    if (isEndCallCommand(clean)) {
      this.endCall();
      this.callbacks.onCallEndedByVoice?.();
      return;
    }
    await this.handleUserInput(clean);
  }

  private async listenNextTurn(): Promise<void> {
    if (!this.active) return;
    this.setState('listening');
    try {
      await this.voiceInput.start();
    } catch (err: any) {
      if (!this.active) return;
      this.callbacks.onError?.(err?.message || 'Microphone unavailable for Voice Call.');
      this.endCall();
    }
  }

  private async handleUserInput(text: string): Promise<void> {
    if (!this.active) return;
    this.callbacks.onUserSaid?.(text);
    this.setState('thinking');

    this.abortController?.abort();
    const controller = new AbortController();
    this.abortController = controller;

    let reply = '';
    try {
      reply = await this.callbacks.onAskQuestion(text, controller.signal);
    } catch (err: any) {
      if (controller.signal.aborted || !this.active) return;
      this.callbacks.onError?.(err?.message || 'Failed to get tutor response.');
      await this.listenNextTurn();
      return;
    }

    if (!this.active || controller.signal.aborted) return;
    const cleanReply = reply.trim();
    if (!cleanReply) {
      await this.listenNextTurn();
      return;
    }

    this.callbacks.onAiResponse?.(cleanReply);
    this.setState('speaking');

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      void SpeechService.speak(cleanReply, {
        onEnd: done,
        onError: done,
      }).catch(done);
    });

    if (!this.active) return;
    if (this.pendingSpeech) {
      const next = this.pendingSpeech;
      this.pendingSpeech = null;
      await this.handleUserInput(next);
      return;
    }

    await this.listenNextTurn();
  }

  private setState(next: CallState): void {
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }
}
