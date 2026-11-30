/**
 * CompanionController — Frontend Request Lifecycle & Cancellation State Machine
 *
 * Adapted from Clicky's CompanionManager.swift state/cancellation pattern
 * (MIT License, Copyright (c) 2026 Farza).
 */

export type CompanionState = 'idle' | 'processing' | 'streaming' | 'cancelling' | 'error';

export interface CompanionSnapshot {
  state: CompanionState;
  activeRequestId: number | null;
  errorMessage: string | null;
}

export interface CompanionRequestContext {
  requestId: number;
  signal: AbortSignal;
  isCurrent: () => boolean;
  markStreaming: () => void;
}

export class CompanionController {
  private state: CompanionState = 'idle';
  private activeAbortController: AbortController | null = null;
  private activeRequestId: number | null = null;
  private nextRequestId: number = 1;
  private errorMessage: string | null = null;
  private listeners: Set<(snapshot: CompanionSnapshot) => void> = new Set();

  public getState(): CompanionState {
    return this.state;
  }

  public getSnapshot(): CompanionSnapshot {
    return {
      state: this.state,
      activeRequestId: this.activeRequestId,
      errorMessage: this.errorMessage,
    };
  }

  public isBusy(): boolean {
    return this.state === 'processing' || this.state === 'streaming' || this.state === 'cancelling';
  }

  public subscribe(listener: (snapshot: CompanionSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public cancel(): void {
    if (!this.activeAbortController) {
      if (this.state !== 'idle') {
        this.transition('idle', null);
      }
      return;
    }

    const controller = this.activeAbortController;
    this.activeAbortController = null;
    this.activeRequestId = null;
    this.transition('cancelling', null);
    controller.abort();
    this.transition('idle', null);
  }

  public async runRequest<T>(
    executor: (ctx: CompanionRequestContext) => Promise<T>
  ): Promise<{ status: 'completed'; result: T } | { status: 'cancelled' }> {
    // Cleanly cancel any in-flight request before starting a new one
    if (this.activeAbortController) {
      this.cancel();
    }

    const requestId = this.nextRequestId++;
    const controller = new AbortController();
    this.activeAbortController = controller;
    this.activeRequestId = requestId;
    this.transition('processing', null);

    const isCurrent = () =>
      this.activeRequestId === requestId && !controller.signal.aborted;

    const ctx: CompanionRequestContext = {
      requestId,
      signal: controller.signal,
      isCurrent,
      markStreaming: () => {
        if (isCurrent() && this.state !== 'streaming') {
          this.transition('streaming', null);
        }
      },
    };

    try {
      const result = await executor(ctx);
      if (this.activeRequestId === requestId) {
        this.activeAbortController = null;
        this.activeRequestId = null;
        this.transition('idle', null);
      }
      return { status: 'completed', result };
    } catch (err: any) {
      const isAbort =
        controller.signal.aborted ||
        err?.code === 'aborted' ||
        err?.name === 'AbortError';

      if (isAbort) {
        if (this.activeRequestId === requestId) {
          this.activeAbortController = null;
          this.activeRequestId = null;
          this.transition('idle', null);
        }
        return { status: 'cancelled' };
      }

      if (this.activeRequestId === requestId) {
        this.activeAbortController = null;
        this.activeRequestId = null;
        const message = err?.message || 'Request failed.';
        this.transition('error', message);
      }
      throw err;
    }
  }

  public resetError(): void {
    if (this.state === 'error') {
      this.transition('idle', null);
    }
  }

  private transition(nextState: CompanionState, errorMessage: string | null): void {
    this.state = nextState;
    this.errorMessage = errorMessage;
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }
}
