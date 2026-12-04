import { PointerOverlay } from '../components/PointerOverlay';
import { ScreenChangeDetector, RepetitionFilter, ChangeLevel } from '../services/ScreenChangeDetector';
import { CallState } from '../services/CallManager';
import { latexToReadable } from '../utils/mathFormat';

export interface ScreenTeachViewCallbacks {
  onExit: () => void;
  onToggleAgent?: () => void;
  onAutoExplain?: (frame: CapturedFrameData, changeLevel: ChangeLevel) => void;
  onManualExplain?: (frame?: CapturedFrameData) => void;
  onInlineAsk?: (question: string) => void;
  onToggleCall?: () => void;
  onFinishCallSpeech?: () => void;
}

export interface CapturedFrameData {
  base64: string;
  width: number;
  height: number;
}

export class ScreenTeachView {
  private active: boolean = false;
  private callbacks: ScreenTeachViewCallbacks;
  private backBtn: HTMLButtonElement | null = null;
  private agentToggleBtn: HTMLButtonElement | null = null;

  // Screen observation DOM elements
  private container: HTMLElement | null = null;
  private video: HTMLVideoElement | null = null;
  private promptCard: HTMLElement | null = null;
  private grantBtn: HTMLButtonElement | null = null;
  private statusPill: HTMLElement | null = null;
  private statusDot: HTMLElement | null = null;
  private statusText: HTMLElement | null = null;
  private changeBtn: HTMLButtonElement | null = null;
  private autoBtn: HTMLButtonElement | null = null;
  private explainBtn: HTMLButtonElement | null = null;
  private callBtn: HTMLButtonElement | null = null;
  private callDoneBtn: HTMLButtonElement | null = null;
  private bannerBody: HTMLElement | null = null;
  private bannerCollapseBtn: HTMLButtonElement | null = null;
  private askInput: HTMLInputElement | null = null;
  private bannerDrag: HTMLElement | null = null;

  // Active media stream for live screen feed
  private mediaStream: MediaStream | null = null;
  private pointerOverlay: PointerOverlay = new PointerOverlay();
  private lastCaptureDimensions: { width: number; height: number } | null = null;

  // Auto-watch pipeline (adapted from Jasondaou1/AI-Tutor)
  private autoMode = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private pollBusy = false;
  private analyzing = false;
  private lastAutoExplainAt = 0;
  private readonly changeDetector = new ScreenChangeDetector();
  private readonly repetitionFilter = new RepetitionFilter();

  constructor(callbacks: ScreenTeachViewCallbacks) {
    this.callbacks = callbacks;
    this.backBtn = document.getElementById('screenTeachBackBtn') as HTMLButtonElement | null;
    this.agentToggleBtn = document.getElementById('screenAgentToggleBtn') as HTMLButtonElement | null;
    this.container = document.getElementById('screenTeachContainer');
    this.video = document.getElementById('screenTeachVideo') as HTMLVideoElement | null;
    this.promptCard = document.getElementById('screenTeachPromptCard');
    this.grantBtn = document.getElementById('screenTeachGrantBtn') as HTMLButtonElement | null;
    this.statusPill = document.getElementById('screenTeachStatusPill');
    this.statusDot = document.getElementById('screenTeachStatusDot');
    this.statusText = document.getElementById('screenTeachStatusText');
    this.changeBtn = document.getElementById('screenTeachChangeBtn') as HTMLButtonElement | null;
    this.autoBtn = document.getElementById('screenTeachAutoBtn') as HTMLButtonElement | null;
    this.explainBtn = document.getElementById('screenTeachExplainBtn') as HTMLButtonElement | null;
    this.callBtn = document.getElementById('screenTeachCallBtn') as HTMLButtonElement | null;
    this.callDoneBtn = document.getElementById('screenTeachCallDoneBtn') as HTMLButtonElement | null;
    this.bannerBody = document.getElementById('screenTeachBannerBody');
    this.bannerCollapseBtn = document.getElementById('screenTeachBannerCollapseBtn') as HTMLButtonElement | null;
    this.askInput = document.getElementById('screenTeachAskInput') as HTMLInputElement | null;
    this.bannerDrag = document.getElementById('screenTeachBannerDrag');

    if (this.container) {
      this.pointerOverlay.mount(this.container);
    }

    this.bindEvents();
  }

  private bindEvents(): void {
    this.backBtn?.addEventListener('click', () => {
      this.exit();
    });

    this.agentToggleBtn?.addEventListener('click', () => {
      this.callbacks.onToggleAgent?.();
    });

    this.grantBtn?.addEventListener('click', () => {
      this.requestScreenShare();
    });

    this.changeBtn?.addEventListener('click', () => {
      this.requestScreenShare();
    });

    this.autoBtn?.addEventListener('click', () => {
      this.setAutoMode(!this.autoMode);
    });

    this.explainBtn?.addEventListener('click', async () => {
      const frame = await this.captureCurrentFrameWithMetadata();
      this.callbacks.onManualExplain?.(frame);
    });

    this.callBtn?.addEventListener('click', () => {
      this.callbacks.onToggleCall?.();
    });

    this.callDoneBtn?.addEventListener('click', () => {
      this.callbacks.onFinishCallSpeech?.();
    });

    this.bannerCollapseBtn?.addEventListener('click', () => {
      this.bannerBody?.classList.add('hidden');
      this.bannerCollapseBtn?.classList.add('hidden');
    });

    this.askInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const q = this.askInput?.value.trim() || '';
        if (q) {
          if (this.askInput) this.askInput.value = '';
          this.callbacks.onInlineAsk?.(q);
        }
      }
    });

    window.addEventListener('focus', () => {
      if (this.active && this.autoMode) {
        void this.pollScreenChange();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (this.active && this.autoMode && !document.hidden) {
        void this.pollScreenChange();
      }
    });

    this.bindBannerDrag();
  }

  private bindBannerDrag(): void {
    if (!this.bannerDrag || !this.statusPill) return;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    this.bannerDrag.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement)?.closest('button')) return;
      dragging = true;
      const rect = this.statusPill!.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      this.statusPill!.style.transform = 'none';
      this.statusPill!.style.left = `${origLeft}px`;
      this.statusPill!.style.top = `${origTop}px`;
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging || !this.statusPill) return;
      const maxLeft = Math.max(8, (window.innerWidth || 1280) - 140);
      const maxTop = Math.max(8, (window.innerHeight || 720) - 80);
      const nextLeft = Math.max(8, Math.min(maxLeft, origLeft + (e.clientX - startX)));
      const nextTop = Math.max(8, Math.min(maxTop, origTop + (e.clientY - startY)));
      this.statusPill.style.left = `${nextLeft}px`;
      this.statusPill.style.top = `${nextTop}px`;
    });

    window.addEventListener('mouseup', () => {
      dragging = false;
    });
  }

  public isAutoMode(): boolean {
    return this.autoMode;
  }

  public setAutoMode(enabled: boolean): void {
    this.autoMode = enabled;
    if (this.autoBtn) {
      this.autoBtn.textContent = enabled ? '⚡ Auto' : '🤫 Manual';
      this.autoBtn.classList.toggle('auto-on', enabled);
      this.autoBtn.title = enabled
        ? 'Auto: Teaching immediately when screen changes (click for Manual)'
        : 'Manual: Waiting for your prompt or Explain click (click for Auto)';
    }
    if (this.statusText && !this.analyzing) {
      this.statusText.textContent = enabled ? 'Auto-Watching (Live)' : 'Manual (Wait for Prompt)';
    }
    if (enabled && this.active) {
      this.changeDetector.forceReset();
      this.repetitionFilter.reset();
      this.lastAutoExplainAt = 0;
      this.startAutoPolling();
      void this.pollScreenChange();
    } else {
      this.stopAutoPolling();
    }
  }

  public setCallState(state: CallState, isActive: boolean): void {
    if (this.callBtn) {
      this.callBtn.textContent = isActive ? '📵 End Call' : '📞 Call';
      this.callBtn.classList.toggle('call-active', isActive);
    }
    if (this.callDoneBtn) {
      this.callDoneBtn.classList.toggle('hidden', !isActive || state !== 'listening');
    }
    if (this.statusDot) {
      this.statusDot.classList.remove('listening', 'thinking', 'speaking', 'analyzing');
      if (isActive && state !== 'idle') {
        this.statusDot.classList.add(state);
      }
    }
    if (this.statusText && isActive) {
      const labels: Record<CallState, string> = {
        idle: 'Observing Screen',
        listening: 'Listening…',
        thinking: 'Thinking…',
        speaking: 'Speaking…',
      };
      this.statusText.textContent = labels[state];
    } else if (this.statusText && !isActive) {
      this.statusText.textContent = this.autoMode ? 'Auto-Watching Screen' : 'Observing Screen';
    }
  }

  public setBannerText(text: string): void {
    if (!this.bannerBody) return;
    const readable = latexToReadable(text).trim();
    if (!readable) {
      this.bannerBody.classList.add('hidden');
      this.bannerCollapseBtn?.classList.add('hidden');
      return;
    }
    this.bannerBody.textContent = readable;
    this.bannerBody.classList.remove('hidden');
    this.bannerCollapseBtn?.classList.remove('hidden');
    this.bannerBody.scrollTop = this.bannerBody.scrollHeight;
  }

  public setAnalyzingStatus(analyzing: boolean): void {
    this.analyzing = analyzing;
    if (!analyzing) {
      this.lastAutoExplainAt = Date.now();
    }
    if (this.statusDot) {
      this.statusDot.classList.toggle('analyzing', analyzing);
    }
    if (this.statusText) {
      this.statusText.textContent = analyzing
        ? 'Analyzing Screen…'
        : this.autoMode
          ? 'Auto-Watching (Live)'
          : 'Manual (Wait for Prompt)';
    }
  }

  private startAutoPolling(): void {
    this.stopAutoPolling();
    this.pollTimer = setInterval(() => {
      void this.pollScreenChange();
    }, 1000);
  }

  private stopAutoPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public async pollScreenChange(): Promise<void> {
    if (!this.active || !this.autoMode || this.pollBusy || this.analyzing) return;
    if (this.lastAutoExplainAt > 0 && Date.now() - this.lastAutoExplainAt < 1500) return;

    this.pollBusy = true;
    try {
      const probeW = 160;
      const probeH = 90;
      const canvas = document.createElement('canvas');
      canvas.width = probeW;
      canvas.height = probeH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      let capturedFrame: CapturedFrameData | undefined;

      if (this.video && this.video.videoWidth > 0 && this.video.videoHeight > 0) {
        ctx.drawImage(this.video, 0, 0, probeW, probeH);
      } else if (this.isTauri()) {
        capturedFrame = await this.captureCurrentFrameWithMetadata();
        if (!capturedFrame?.base64) return;
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = `data:image/jpeg;base64,${capturedFrame!.base64}`;
        });
        ctx.drawImage(img, 0, 0, probeW, probeH);
      } else {
        return;
      }

      const imgData = ctx.getImageData(0, 0, probeW, probeH);
      const result = this.changeDetector.evaluateRgba(imgData.data, probeW, probeH);

      const decision = this.repetitionFilter.shouldExplain({
        contentText: `${result.level}:${Math.round(result.diffRatio * 100)}:${result.hammingDistance}`,
        changeLevel: result.level,
        skipDedup: result.level === 'minor',
      });

      if (decision.shouldExplain) {
        const frame = capturedFrame ?? (await this.captureCurrentFrameWithMetadata());
        if (frame) {
          this.callbacks.onAutoExplain?.(frame, result.level);
        }
      }
    } catch {
      // Ignore transient frame-read errors
    } finally {
      this.pollBusy = false;
    }
  }

  public async enter(): Promise<void> {
    this.active = true;
    document.body.classList.add('screen-overlay-mode');
    document.querySelector('.app')?.classList.add('screen-overlay-mode');

    // In web browser mode (or whenever native transparency is not active), request live screen feed
    if (!this.isTauri()) {
      if (this.mediaStream && this.mediaStream.active) {
        this.showStreamUI();
      } else {
        await this.requestScreenShare();
      }
    } else {
      this.showStreamUI();
    }
  }

  public exit(): void {
    if (!this.active) return;
    this.active = false;
    this.setAutoMode(false);
    this.setCallState('idle', false);
    this.setBannerText('');
    this.stopAutoPolling();
    this.pointerOverlay.clear();
    this.stopScreenShare();
    document.body.classList.remove('screen-overlay-mode');
    document.querySelector('.app')?.classList.remove('screen-overlay-mode');
    this.callbacks.onExit();
  }

  public pointAtImageCoordinate(imageX: number, imageY: number, label?: string): void {
    if (!this.container || !this.lastCaptureDimensions) return;
    const mapped = PointerOverlay.mapImagePointToContainer(
      imageX,
      imageY,
      this.lastCaptureDimensions.width,
      this.lastCaptureDimensions.height,
      this.container,
      this.video
    );
    this.pointerOverlay.pointTo({ x: mapped.x, y: mapped.y, label });
  }

  public clearPointer(): void {
    this.pointerOverlay.clear();
  }

  public getLastCaptureDimensions(): { width: number; height: number } | null {
    return this.lastCaptureDimensions;
  }

  public isActive(): boolean {
    return this.active;
  }

  public async requestScreenShare(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      this.showPromptCard('Screen observation is not supported in this browser environment.');
      return false;
    }

    try {
      this.stopScreenShare();

      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          cursor: 'always',
          displaySurface: 'monitor',
        } as any,
        audio: false,
      });

      this.mediaStream = stream;

      if (this.video) {
        this.video.srcObject = stream;
        this.video.classList.add('has-stream');
        await new Promise<void>((resolve) => {
          if (!this.video || this.video.videoWidth > 0) {
            resolve();
            return;
          }
          const timer = setTimeout(resolve, 1500);
          this.video.onloadedmetadata = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        await this.video.play().catch((e) => console.warn('Screen video playback error:', e));
      }

      this.showStreamUI();

      // Handle user stopping screen share via browser's bottom control bar
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          this.handleStreamEnded();
        };
      }

      // Immediately explain the shared screen once the first frame is ready
      void this.captureCurrentFrameWithMetadata().then((initialFrame) => {
        if (initialFrame && this.active) {
          this.callbacks.onManualExplain?.(initialFrame);
        }
      });

      return true;
    } catch (err: any) {
      console.warn('Screen share request dismissed or failed:', err);
      if (this.active) {
        this.showPromptCard();
      }
      return false;
    }
  }

  public async captureCurrentFrame(): Promise<string | undefined> {
    const data = await this.captureCurrentFrameWithMetadata();
    return data?.base64;
  }

  public async captureCurrentFrameWithMetadata(): Promise<CapturedFrameData | undefined> {
    if (this.video && this.mediaStream?.active && this.video.videoWidth === 0) {
      await new Promise((r) => setTimeout(r, 150));
    }

    // 1. If we have an active video stream in the web viewport, downscale to max 1440px for crisp text/code
    if (this.video && this.video.videoWidth > 0 && this.video.videoHeight > 0) {
      try {
        const srcW = this.video.videoWidth;
        const srcH = this.video.videoHeight;
        const maxDim = 1440;
        let targetW = srcW;
        let targetH = srcH;
        if (srcW > maxDim || srcH > maxDim) {
          const ratio = srcW / srcH;
          if (srcW >= srcH) {
            targetW = maxDim;
            targetH = Math.max(1, Math.round(maxDim / ratio));
          } else {
            targetH = maxDim;
            targetW = Math.max(1, Math.round(maxDim * ratio));
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(this.video, 0, 0, targetW, targetH);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
          const base64 = dataUrl.split(',')[1];
          this.lastCaptureDimensions = { width: targetW, height: targetH };
          return { base64, width: targetW, height: targetH };
        }
      } catch (err) {
        console.warn('Failed to snapshot frame from live video:', err);
      }
    }

    // 2. In native desktop mode, invoke platform screen capture
    if (this.isTauri()) {
      try {
        const { captureScreen } = await import('../services/ipc');
        const capture = await captureScreen();
        if (capture?.image_base64) {
          this.lastCaptureDimensions = {
            width: capture.width || 1280,
            height: capture.height || 720,
          };
          return {
            base64: capture.image_base64,
            width: this.lastCaptureDimensions.width,
            height: this.lastCaptureDimensions.height,
          };
        }
      } catch (err) {
        console.warn('Native screen capture failed:', err);
      }
    }

    return undefined;
  }

  private showStreamUI(): void {
    if (this.container) {
      this.container.classList.add('observing');
    }
    if (this.promptCard) {
      this.promptCard.classList.add('hidden');
    }
    if (this.video) {
      this.video.classList.add('has-stream');
    }
    if (this.statusPill) {
      this.statusPill.classList.add('active');
    }
    if (this.statusText) {
      this.statusText.textContent = this.autoMode ? 'Auto-Watching (Live)' : 'Manual (Wait for Prompt)';
    }
    if (this.autoMode && this.active) {
      this.changeDetector.forceReset();
      this.repetitionFilter.reset();
      this.startAutoPolling();
      void this.pollScreenChange();
    }
  }

  private showPromptCard(customMsg?: string): void {
    if (this.container) {
      this.container.classList.remove('observing');
    }
    if (this.statusPill) {
      this.statusPill.classList.remove('active');
    }
    if (this.video) {
      this.video.classList.remove('has-stream');
    }
    if (this.promptCard) {
      this.promptCard.classList.remove('hidden');
      if (customMsg) {
        const p = this.promptCard.querySelector('p');
        if (p) p.textContent = customMsg;
      }
    }
  }

  private handleStreamEnded(): void {
    this.mediaStream = null;
    if (this.video) {
      this.video.srcObject = null;
      this.video.classList.remove('has-stream');
    }
    if (this.statusPill) {
      this.statusPill.classList.remove('active');
    }
    this.showPromptCard('Screen observation paused. Click below to share your screen or window again.');
  }

  private stopScreenShare(): void {
    if (this.mediaStream) {
      try {
        this.mediaStream.getTracks().forEach((track) => track.stop());
      } catch {}
      this.mediaStream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video.classList.remove('has-stream');
    }
    if (this.statusPill) {
      this.statusPill.classList.remove('active');
    }
  }

  private isTauri(): boolean {
    return typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__;
  }
}
