import { BlackboardStep, Point, DrawingElement } from '../types';
import { SpeechService } from '../services/speech';
import { SkiaRenderer } from '../renderer-skia';
import { RoughRenderer } from '../renderer-rough';
import { MotionVectorRenderer } from '../renderer-motion';
import { ExportService } from '../services/export';
import { PluginManager } from '../services/PluginManager';
import { StylusService, StylusCurveProfile } from '../services/stylus';
import { PointerOverlay } from '../components/PointerOverlay';

export interface BlackboardViewCallbacks {
  onBack?: () => void;
  onToggleAgent?: () => void;
  onSelectTopic?: (topic: string) => void;
}

export class BlackboardView {
  private callbacks?: BlackboardViewCallbacks;
  private overlayEl: HTMLElement;
  private canvasEl: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null = null;
  private backBtn: HTMLButtonElement | null = null;
  private agentToggleBtn: HTMLButtonElement | null = null;
  private closeBtn: HTMLButtonElement;
  private fullscreenBtn: HTMLButtonElement;
  private presentationBtn: HTMLButtonElement;
  private stepPrevBtn: HTMLButtonElement;
  private stepNextBtn: HTMLButtonElement;
  private stepPlayBtn: HTMLButtonElement;
  private stepVoiceBtn: HTMLButtonElement;
  private stepIndicator: HTMLElement;
  private titleEl: HTMLElement;
  private descEl: HTMLElement;

  // Render Engine (MotionVectorRenderer primary, Rough.js chalkboard & Skia secondary)
  private motionRenderer: MotionVectorRenderer;
  private roughRenderer: RoughRenderer;
  private renderModeBtn: HTMLButtonElement | null = null;
  private renderModeLabel: HTMLElement | null = null;
  private renderEngine: 'motion' | 'rough' | 'skia' = 'motion';

  // Video Stream Player Elements
  private videoStreamBar: HTMLElement | null = null;
  private videoSubtitles: HTMLElement | null = null;
  private videoSubtitlesText: HTMLElement | null = null;
  private videoCurrentTimeEl: HTMLElement | null = null;
  private videoTotalTimeEl: HTMLElement | null = null;
  private videoScrubber: HTMLInputElement | null = null;
  private videoProgressFill: HTMLElement | null = null;
  private videoPlayPauseBtn: HTMLButtonElement | null = null;
  private videoPlayLabel: HTMLElement | null = null;
  private videoPlayIcon: SVGElement | null = null;
  private videoDownloadBtn: HTMLButtonElement | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private videoSpeedBtn: HTMLButtonElement | null = null;
  private videoMuteBtn: HTMLButtonElement | null = null;
  private videoVolumeSlider: HTMLInputElement | null = null;
  private youtubeBezelEl: HTMLElement | null = null;

  // Video Streaming State
  private isVideoPlaying: boolean = false;
  private videoCurrentTime: number = 0;
  private videoTotalDuration: number = 40;
  private playbackSpeed: number = 1.0;
  private isMuted: boolean = false;
  private volumePercent: number = 100;
  private lastNonZeroVolume: number = 100;
  private subtitlesEnabled: boolean = true;
  private bezelTimer: ReturnType<typeof setTimeout> | null = null;
  private canvasClickOrigin: { x: number; y: number } | null = null;
  private videoAnimFrameId: number | null = null;
  private lastFrameTimestamp: number = 0;
  private sceneTimeRanges: { start: number; end: number; duration: number; step: BlackboardStep }[] = [];

  // Export elements
  private exportBtn: HTMLButtonElement | null;
  private exportMenu: HTMLElement | null;
  private exportMermaidBtn: HTMLElement | null;
  private exportExcalidrawBtn: HTMLElement | null;
  private exportPlantUMLBtn: HTMLElement | null;
  private exportManimBtn: HTMLElement | null;

  // Presentation HUD elements
  private hudPrevBtn: HTMLButtonElement;
  private hudNextBtn: HTMLButtonElement;
  private hudPlayBtn: HTMLButtonElement;
  private hudExitBtn: HTMLButtonElement;
  private hudStepBadge: HTMLElement;
  private hudInspectBtn: HTMLButtonElement | null = null;

  // Inspector elements
  private inspectBtn: HTMLButtonElement | null = null;
  private inspectDrawer: HTMLElement | null = null;
  private inspectCloseBtn: HTMLButtonElement | null = null;
  private inspectTabReasoningBtn: HTMLButtonElement | null = null;
  private inspectTabElementsBtn: HTMLButtonElement | null = null;
  private inspectTabRawBtn: HTMLButtonElement | null = null;
  private inspectPaneReasoning: HTMLElement | null = null;
  private inspectPaneElements: HTMLElement | null = null;
  private inspectPaneRaw: HTMLElement | null = null;
  private inspectReasoningPedagogy: HTMLElement | null = null;
  private inspectReasoningSpatial: HTMLElement | null = null;
  private inspectElemCount: HTMLElement | null = null;
  private inspectCurrentStepTitle: HTMLElement | null = null;
  private inspectElementsList: HTMLElement | null = null;
  private inspectRawJsonText: HTMLElement | null = null;
  private inspectCopyJsonBtn: HTMLButtonElement | null = null;

  // Reasoning & raw blueprint cache
  private currentReasoning?: any;
  private currentRawJson?: string;

  private currentSteps: BlackboardStep[] = [];
  private currentStepIndex: number = 0;
  private isPresentation: boolean = false;
  private playTimer: ReturnType<typeof setTimeout> | null = null;
  private skiaRenderer: SkiaRenderer;
  private pointerOverlay: PointerOverlay = new PointerOverlay();
  private emptyStateEl: HTMLElement | null = null;

  // Stylus pen drawing & pressure calibration state
  private stylusService: StylusService = new StylusService();
  private activeStroke: Point[] | null = null;
  private isDrawing: boolean = false;

  // Advanced gesture recognition state
  private viewport = {
    zoom: 1.0,
    rotation: 0,
    panX: 0,
    panY: 0,
  };
  private touchGesture = {
    initialDistance: 0,
    initialAngle: 0,
    initialZoom: 1.0,
    initialRotation: 0,
    lastPanX: 0,
    lastPanY: 0,
  };

  constructor(callbacks?: BlackboardViewCallbacks) {
    this.callbacks = callbacks;
    this.overlayEl = document.getElementById('vizOverlay') as HTMLElement;
    this.canvasEl = document.getElementById('vizCanvas') as HTMLCanvasElement;
    this.emptyStateEl = document.getElementById('vizEmptyState');
    this.backBtn = document.getElementById('vizBackBtn') as HTMLButtonElement | null;
    this.agentToggleBtn = document.getElementById('vizAgentToggleBtn') as HTMLButtonElement | null;
    this.closeBtn = document.getElementById('vizClose') as HTMLButtonElement;
    this.fullscreenBtn = document.getElementById('vizFullscreen') as HTMLButtonElement;
    this.presentationBtn = document.getElementById('vizPresentation') as HTMLButtonElement;
    this.stepPrevBtn = document.getElementById('stepPrev') as HTMLButtonElement;
    this.stepNextBtn = document.getElementById('stepNext') as HTMLButtonElement;
    this.stepPlayBtn = document.getElementById('stepPlay') as HTMLButtonElement;
    this.stepVoiceBtn = document.getElementById('stepVoice') as HTMLButtonElement;
    this.stepIndicator = document.getElementById('stepIndicator') as HTMLElement;
    this.titleEl = document.getElementById('vizTitle') as HTMLElement;
    this.descEl = document.getElementById('vizDescription') as HTMLElement;

    // Video Stream Player Elements
    this.videoStreamBar = document.getElementById('videoStreamBar');
    this.videoSubtitles = document.getElementById('videoSubtitles');
    this.videoSubtitlesText = document.getElementById('videoSubtitlesText');
    this.videoCurrentTimeEl = document.getElementById('videoCurrentTime');
    this.videoTotalTimeEl = document.getElementById('videoTotalTime');
    this.videoScrubber = document.getElementById('videoScrubber') as HTMLInputElement | null;
    this.videoProgressFill = document.getElementById('videoProgressFill');
    this.videoPlayPauseBtn = document.getElementById('videoPlayPauseBtn') as HTMLButtonElement | null;
    this.videoPlayLabel = document.getElementById('videoPlayLabel');
    this.videoPlayIcon = document.getElementById('videoPlayIcon') as unknown as SVGElement | null;
    this.videoDownloadBtn = document.getElementById('videoDownloadBtn') as HTMLButtonElement | null;
    this.videoSpeedBtn = document.getElementById('videoSpeedBtn') as HTMLButtonElement | null;
    this.videoMuteBtn = document.getElementById('videoMuteBtn') as HTMLButtonElement | null;
    this.videoVolumeSlider = document.getElementById('videoVolumeSlider') as HTMLInputElement | null;
    this.youtubeBezelEl = document.getElementById('vizYoutubeBezel');

    // Export elements
    this.exportBtn = document.getElementById('vizExportBtn') as HTMLButtonElement | null;
    this.exportMenu = document.getElementById('exportMenu') as HTMLElement | null;
    this.exportMermaidBtn = document.getElementById('exportMermaid');
    this.exportExcalidrawBtn = document.getElementById('exportExcalidraw');
    this.exportPlantUMLBtn = document.getElementById('exportPlantUML');
    this.exportManimBtn = document.getElementById('exportManim');

    // Presentation HUD
    this.hudPrevBtn = document.getElementById('hudPrev') as HTMLButtonElement;
    this.hudNextBtn = document.getElementById('hudNext') as HTMLButtonElement;
    this.hudPlayBtn = document.getElementById('hudPlay') as HTMLButtonElement;
    this.hudExitBtn = document.getElementById('hudExit') as HTMLButtonElement;
    this.hudStepBadge = document.getElementById('hudStepBadge') as HTMLElement;
    this.hudInspectBtn = document.getElementById('hudInspect') as HTMLButtonElement | null;

    // Inspector elements
    this.inspectBtn = document.getElementById('vizInspectBtn') as HTMLButtonElement | null;
    this.inspectDrawer = document.getElementById('vizInspectDrawer');
    this.inspectCloseBtn = document.getElementById('vizInspectCloseBtn') as HTMLButtonElement | null;
    this.inspectTabReasoningBtn = document.getElementById('inspectTabReasoningBtn') as HTMLButtonElement | null;
    this.inspectTabElementsBtn = document.getElementById('inspectTabElementsBtn') as HTMLButtonElement | null;
    this.inspectTabRawBtn = document.getElementById('inspectTabRawBtn') as HTMLButtonElement | null;
    this.inspectPaneReasoning = document.getElementById('inspectPaneReasoning');
    this.inspectPaneElements = document.getElementById('inspectPaneElements');
    this.inspectPaneRaw = document.getElementById('inspectPaneRaw');
    this.inspectReasoningPedagogy = document.getElementById('inspectReasoningPedagogy');
    this.inspectReasoningSpatial = document.getElementById('inspectReasoningSpatial');
    this.inspectElemCount = document.getElementById('inspectElemCount');
    this.inspectCurrentStepTitle = document.getElementById('inspectCurrentStepTitle');
    this.inspectElementsList = document.getElementById('inspectElementsList');
    this.inspectRawJsonText = document.getElementById('inspectRawJsonText');
    this.inspectCopyJsonBtn = document.getElementById('inspectCopyJsonBtn') as HTMLButtonElement | null;

    // Render mode toggle button
    this.renderModeBtn = document.getElementById('vizRenderModeBtn') as HTMLButtonElement | null;
    this.renderModeLabel = document.getElementById('vizRenderModeLabel');

    if (this.canvasEl) {
      this.ctx = this.canvasEl.getContext('2d');
    }

    // Initialize MotionVectorRenderer as Primary educational video motion engine
    this.motionRenderer = new MotionVectorRenderer();
    if (this.canvasEl) {
      this.motionRenderer.attach(this.canvasEl);
    }
    this.motionRenderer.onRenderError = () => {
      console.warn('MotionVectorRenderer failed, falling back to 2D');
      this.drawCanvas2D();
    };

    // Initialize RoughRenderer as secondary chalk engine
    this.roughRenderer = new RoughRenderer();
    if (this.canvasEl) {
      this.roughRenderer.attach(this.canvasEl);
    }
    this.roughRenderer.onRenderError = () => {
      console.warn('RoughRenderer failed, falling back to Skia / 2D');
      this.drawCanvas();
    };

    // Skia WASM fallback renderer
    this.skiaRenderer = new SkiaRenderer();
    this.skiaRenderer.onRenderError = () => {
      this.drawCanvas2D();
    };
    if (this.canvasEl?.parentElement) {
      this.pointerOverlay.mount(this.canvasEl.parentElement);
    }
    this.bindEvents();
    this.setupGestureListeners();
    this.setupStylusListeners();
  }

  private bindEvents(): void {
    this.renderModeBtn?.addEventListener('click', () => this.toggleRenderEngine());
    this.emptyStateEl?.querySelectorAll<HTMLButtonElement>('.viz-topic-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const topic = chip.dataset.topic;
        if (topic) this.callbacks?.onSelectTopic?.(topic);
      });
    });
    this.backBtn?.addEventListener('click', () => {
      this.close();
      if (this.callbacks?.onBack) {
        this.callbacks.onBack();
      }
    });
    this.agentToggleBtn?.addEventListener('click', () => {
      if (this.callbacks?.onToggleAgent) {
        this.callbacks.onToggleAgent();
      }
    });
    this.closeBtn?.addEventListener('click', () => {
      this.close();
      if (this.callbacks?.onBack) {
        this.callbacks.onBack();
      }
    });
    this.fullscreenBtn?.addEventListener('click', () => this.toggleFullscreen());
    this.presentationBtn?.addEventListener('click', () => this.togglePresentationMode());
    this.stepPrevBtn?.addEventListener('click', () => this.prevStep());
    this.stepNextBtn?.addEventListener('click', () => this.nextStep());
    this.stepPlayBtn?.addEventListener('click', () => this.toggleAutoplay());
    this.stepVoiceBtn?.addEventListener('click', () => this.narrateCurrentStep());

    // Video Stream Player events
    this.videoPlayPauseBtn?.addEventListener('click', () => this.toggleVideoPlayback());
    this.videoDownloadBtn?.addEventListener('click', () => this.toggleVideoRecording());
    this.videoScrubber?.addEventListener('input', (e) => this.onScrubberSeek(e));
    this.videoSpeedBtn?.addEventListener('click', () => this.cyclePlaybackSpeed());
    this.videoMuteBtn?.addEventListener('click', () => this.toggleMute());
    this.videoVolumeSlider?.addEventListener('input', (e) => {
      const val = Number((e.target as HTMLInputElement).value);
      this.setVolumePercent(val);
    });

    // Click anywhere on canvas (without dragging) to play/pause like YouTube
    this.canvasEl?.addEventListener('pointerdown', (e) => {
      this.canvasClickOrigin = { x: e.clientX, y: e.clientY };
    });
    this.canvasEl?.addEventListener('pointerup', (e) => {
      if (!this.canvasClickOrigin || this.currentSteps.length === 0) return;
      const dist = Math.hypot(e.clientX - this.canvasClickOrigin.x, e.clientY - this.canvasClickOrigin.y);
      this.canvasClickOrigin = null;
      if (dist < 5 && e.button === 0) {
        this.toggleVideoPlayback();
        this.flashBezel(this.isVideoPlaying ? '▶ Play' : '⏸ Pause');
      }
    });

    // Export dropdown events
    this.exportBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.exportMenu?.classList.toggle('hidden');
    });

    document.addEventListener('click', (e) => {
      if (this.exportMenu && !this.exportMenu.contains(e.target as Node)) {
        this.exportMenu.classList.add('hidden');
      }
    });

    this.exportMermaidBtn?.addEventListener('click', () => this.exportDiagram('mermaid'));
    this.exportExcalidrawBtn?.addEventListener('click', () => this.exportDiagram('excalidraw'));
    this.exportPlantUMLBtn?.addEventListener('click', () => this.exportDiagram('plantuml'));
    this.exportManimBtn?.addEventListener('click', () => this.exportDiagram('manim'));

    // Presentation HUD events
    this.hudPrevBtn?.addEventListener('click', () => this.prevStep());
    this.hudNextBtn?.addEventListener('click', () => this.nextStep());
    this.hudPlayBtn?.addEventListener('click', () => this.toggleAutoplay());
    this.hudInspectBtn?.addEventListener('click', () => this.toggleInspectDrawer());
    this.hudExitBtn?.addEventListener('click', () => this.exitPresentationMode());

    // Blueprint & Reasoning Inspector events
    this.inspectBtn?.addEventListener('click', () => this.toggleInspectDrawer());
    this.inspectCloseBtn?.addEventListener('click', () => this.closeInspectDrawer());
    this.inspectTabReasoningBtn?.addEventListener('click', () => this.switchInspectTab('reasoning'));
    this.inspectTabElementsBtn?.addEventListener('click', () => this.switchInspectTab('elements'));
    this.inspectTabRawBtn?.addEventListener('click', () => this.switchInspectTab('raw'));
    this.inspectCopyJsonBtn?.addEventListener('click', () => {
      const code = this.inspectRawJsonText?.textContent || '';
      if (code) {
        navigator.clipboard.writeText(code);
        if (this.inspectCopyJsonBtn) {
          this.inspectCopyJsonBtn.textContent = 'Copied!';
          setTimeout(() => {
            if (this.inspectCopyJsonBtn) this.inspectCopyJsonBtn.textContent = 'Copy JSON';
          }, 2000);
        }
      }
    });

    window.addEventListener('resize', () => {
      if (this.isOpen()) this.resizeCanvas();
    });

    // Keyboard navigation in blackboard / presentation mode
    document.addEventListener('keydown', (e) => {
      if (!this.isOpen()) return;

      const targetTag = (e.target as HTMLElement)?.tagName;
      const isTyping =
        targetTag === 'INPUT' ||
        targetTag === 'TEXTAREA' ||
        targetTag === 'SELECT' ||
        (e.target as HTMLElement)?.isContentEditable;
      // Allow volume slider to still receive arrow keys natively unless not focused on range
      if (isTyping) {
        if (e.key === 'Escape' && this.isPresentation) {
          e.preventDefault();
          this.exitPresentationMode();
        }
        return;
      }

      if (e.key === 'F5' || ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        if (e.key === 'F5') {
          this.togglePresentationMode();
        } else {
          this.toggleFullscreen();
        }
        return;
      }

      if (e.key === 'Escape' && this.isPresentation) {
        e.preventDefault();
        this.exitPresentationMode();
        return;
      }

      // 'i' or 'I' toggles the inspector drawer
      if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        this.toggleInspectDrawer();
        return;
      }

      // Space or 'k' toggles video playback (YouTube)
      if (e.key === ' ' || e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        if (this.isPresentation) {
          this.nextStep();
        } else {
          this.toggleVideoPlayback();
          this.flashBezel(this.isVideoPlaying ? '▶ Play' : '⏸ Pause');
        }
        return;
      }

      // 'm' toggles mute/unmute
      if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        this.toggleMute();
        this.flashBezel(this.isMuted ? '🔇 Muted' : `🔊 ${this.volumePercent}%`);
        return;
      }

      // 'c' toggles subtitles
      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        this.toggleSubtitles();
        return;
      }

      // 'j' (-10s), 'l' (+10s), ArrowLeft (-5s), ArrowRight (+5s)
      if (e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        this.seekToTime(Math.max(0, this.videoCurrentTime - 10));
        this.flashBezel('⏪ -10s');
        return;
      }
      if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        this.seekToTime(Math.min(this.videoTotalDuration, this.videoCurrentTime + 10));
        this.flashBezel('⏩ +10s');
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (this.isPresentation) {
          this.nextStep();
        } else {
          this.seekToTime(Math.min(this.videoTotalDuration, this.videoCurrentTime + 5));
          this.flashBezel('⏩ +5s');
        }
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (this.isPresentation) {
          this.prevStep();
        } else {
          this.seekToTime(Math.max(0, this.videoCurrentTime - 5));
          this.flashBezel('⏪ -5s');
        }
        return;
      }

      // ArrowUp / ArrowDown adjust volume +/-10%
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.setVolumePercent(this.volumePercent + 10);
        this.flashBezel(`🔊 ${this.volumePercent}%`);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.setVolumePercent(this.volumePercent - 10);
        this.flashBezel(this.isMuted ? '🔇 Muted' : `🔊 ${this.volumePercent}%`);
        return;
      }

      // '<' / '>' adjust playback speed
      if (e.key === '<' || (e.shiftKey && e.key === ',')) {
        e.preventDefault();
        this.stepPlaybackSpeed(-1);
        return;
      }
      if (e.key === '>' || (e.shiftKey && e.key === '.')) {
        e.preventDefault();
        this.stepPlaybackSpeed(1);
        return;
      }

      // '0'–'9' jump to 0%–90% of video duration (YouTube)
      if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const pct = Number(e.key) / 10;
        this.seekToTime(this.videoTotalDuration * pct);
        this.flashBezel(`${Number(e.key) * 10}%`);
        return;
      }

      if (e.key === 'Home') {
        e.preventDefault();
        this.seekToTime(0);
        this.flashBezel('⏮ Start');
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        this.seekToTime(this.videoTotalDuration);
        return;
      }

      // Reset zoom and rotation with 'r'
      if (e.key === 'r' || e.key === 'R') {
        this.resetViewport();
      }
    });
  }

  private setupGestureListeners(): void {
    if (!this.canvasEl) return;

    // Trackpad / Mouse wheel pinch-to-zoom and pan
    this.canvasEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey) {
        // Pinch-zoom
        const zoomDelta = e.deltaY < 0 ? 1.08 : 0.92;
        this.handlePinchZoom(zoomDelta);
      } else {
        // Pan
        this.handlePan(-e.deltaX, -e.deltaY);
      }
    }, { passive: false });

    // Multi-touch pinch-to-zoom and rotation gestures
    this.canvasEl.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        this.touchGesture.initialDistance = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        this.touchGesture.initialAngle = Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX);
        this.touchGesture.initialZoom = this.viewport.zoom;
        this.touchGesture.initialRotation = this.viewport.rotation;
        this.touchGesture.lastPanX = (t1.clientX + t2.clientX) / 2;
        this.touchGesture.lastPanY = (t1.clientY + t2.clientY) / 2;
      }
    }, { passive: false });

    this.canvasEl.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const currentDistance = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        const currentAngle = Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX);

        // Calculate pinch scale
        if (this.touchGesture.initialDistance > 0) {
          const scale = currentDistance / this.touchGesture.initialDistance;
          this.viewport.zoom = Math.max(0.2, Math.min(5.0, this.touchGesture.initialZoom * scale));
        }

        // Calculate rotation
        const angleDiff = currentAngle - this.touchGesture.initialAngle;
        this.viewport.rotation = this.touchGesture.initialRotation + angleDiff;

        // Calculate pan midpoint shift
        const midX = (t1.clientX + t2.clientX) / 2;
        const midY = (t1.clientY + t2.clientY) / 2;
        this.viewport.panX += midX - this.touchGesture.lastPanX;
        this.viewport.panY += midY - this.touchGesture.lastPanY;
        this.touchGesture.lastPanX = midX;
        this.touchGesture.lastPanY = midY;

        this.drawCanvas();
      }
    }, { passive: false });

    this.canvasEl.addEventListener('dblclick', () => {
      this.resetViewport();
    });
  }

  private setupStylusListeners(): void {
    if (!this.canvasEl) return;
    // User freehand drawing is disabled by design. The canvas is strictly an automated whiteboard animation player.
    this.canvasEl.style.touchAction = 'pan-x pan-y';
    this.isDrawing = false;
    this.activeStroke = null;
  }

  public screenToCanvas(screenX: number, screenY: number, cx: number, cy: number): { x: number; y: number } {
    let x = screenX - (cx + this.viewport.panX);
    let y = screenY - (cy + this.viewport.panY);

    if (this.viewport.rotation !== 0) {
      const cos = Math.cos(-this.viewport.rotation);
      const sin = Math.sin(-this.viewport.rotation);
      const rx = x * cos - y * sin;
      const ry = x * sin + y * cos;
      x = rx;
      y = ry;
    }

    x = x / this.viewport.zoom + cx;
    y = y / this.viewport.zoom + cy;

    // Invert auto-fit scaling and translation when step elements exist
    if (this.currentSteps.length > 0 && this.canvasEl) {
      const step = this.getAccumulatedStep(this.currentStepIndex);
      const fit = this.roughRenderer.calculateAutoFit(step, this.canvasEl.width, this.canvasEl.height);
      x = (x - fit.transX) / fit.scale;
      y = (y - fit.transY) / fit.scale;
    }

    return { x, y };
  }

  public getStylusService(): StylusService {
    return this.stylusService;
  }

  public setStylusProfile(profile: StylusCurveProfile): void {
    this.stylusService.setProfile(profile);
  }

  public isDrawingActive(): boolean {
    return this.isDrawing;
  }

  public getActiveStroke(): Point[] | null {
    return this.activeStroke ? [...this.activeStroke] : null;
  }

  public getViewport(): { zoom: number; rotation: number; panX: number; panY: number } {
    return { ...this.viewport };
  }

  public resetViewport(): void {
    this.viewport = {
      zoom: 1.0,
      rotation: 0,
      panX: 0,
      panY: 0,
    };
    this.drawCanvas();
  }

  public handlePinchZoom(scaleMultiplier: number): void {
    this.viewport.zoom = Math.max(0.2, Math.min(5.0, this.viewport.zoom * scaleMultiplier));
    this.drawCanvas();
  }

  public handleRotate(radiansDelta: number): void {
    this.viewport.rotation += radiansDelta;
    this.drawCanvas();
  }

  public handlePan(dx: number, dy: number): void {
    this.viewport.panX += dx;
    this.viewport.panY += dy;
    this.drawCanvas();
  }

  public toggleRenderEngine(): void {
    if (this.renderEngine === 'motion') {
      this.setRenderEngine('rough');
    } else if (this.renderEngine === 'rough') {
      this.setRenderEngine('skia');
    } else {
      this.setRenderEngine('motion');
    }
  }

  public setRenderEngine(engine: 'motion' | 'rough' | 'skia'): void {
    this.renderEngine = engine;
    if (this.renderModeLabel) {
      if (engine === 'motion') {
        this.renderModeLabel.textContent = '🎬 Motion Video';
      } else if (engine === 'rough') {
        this.renderModeLabel.textContent = '🎨 Chalkboard';
      } else {
        this.renderModeLabel.textContent = '📐 Precision';
      }
    }
    this.drawCanvas();
  }

  public getRenderEngine(): 'motion' | 'rough' | 'skia' {
    return this.renderEngine;
  }

  public async open(steps: BlackboardStep[], reasoning?: any, rawJson?: string): Promise<void> {
    this.currentSteps = steps;
    this.currentStepIndex = 0;
    this.videoCurrentTime = 0;
    this.currentReasoning = reasoning;
    this.currentRawJson = rawJson;
    this.calculateVideoTimeline();

    // 1. Reveal overlay in DOM first
    this.overlayEl?.classList.add('visible');

    // 2. Immediately resize canvas to real container/window dimensions BEFORE rendering
    this.resizeCanvas();

    // 3. Attach RoughRenderer as Primary chalk engine
    if (this.canvasEl) {
      this.roughRenderer.attach(this.canvasEl);
    }

    // 4. Render current step with accurate screen dimensions (auto-fit scales to full window)
    this.renderCurrentStep();

    // 5. Asynchronously initialize Skia WASM fallback without blocking initial render
    this.skiaRenderer.init().then((loaded) => {
      if (loaded && this.canvasEl) {
        this.skiaRenderer.attach(this.canvasEl);
      }
    });

    this.emptyStateEl?.classList.toggle('hidden', steps.length > 0);
    this.videoStreamBar?.classList.toggle('hidden', steps.length === 0);

    // 6. Automatically begin video playback with speech narration
    if (steps.length > 0) {
      this.startVideoPlayback();
    }
  }

  public close(): void {
    this.pauseVideoPlayback();
    this.stopVideoClock();
    SpeechService.stop();
    this.videoStreamBar?.classList.add('hidden');
    this.exitPresentationMode();
    this.closeInspectDrawer();
    this.motionRenderer.stopAnimation();
    this.roughRenderer.stopAnimation();
    this.skiaRenderer.destroy();
    this.overlayEl?.classList.remove('visible');
  }

  public isOpen(): boolean {
    return this.overlayEl?.classList.contains('visible') || false;
  }

  public isPresentationMode(): boolean {
    return this.isPresentation;
  }

  public togglePresentationMode(): void {
    if (this.isPresentation) {
      this.exitPresentationMode();
    } else {
      this.enterPresentationMode();
    }
  }

  public enterPresentationMode(): void {
    this.isPresentation = true;
    this.overlayEl?.classList.add('presentation-mode');
    this.presentationBtn?.classList.add('active');
    this.resizeCanvas();
    this.renderCurrentStep();
  }

  public exitPresentationMode(): void {
    this.isPresentation = false;
    this.overlayEl?.classList.remove('presentation-mode');
    this.presentationBtn?.classList.remove('active');
    if (this.isOpen()) {
      this.resizeCanvas();
      this.renderCurrentStep();
    }
  }

  public resizeCanvas(): void {
    if (!this.canvasEl) return;
    const rect = this.canvasEl.parentElement?.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect?.width || window.innerWidth));
    const h = Math.max(240, Math.floor(rect?.height || (window.innerHeight - 60)));
    if (this.canvasEl.width !== w || this.canvasEl.height !== h) {
      this.canvasEl.width = w;
      this.canvasEl.height = h;
      this.roughRenderer.resize();
      this.skiaRenderer.resize();
      this.drawCanvas();
    }
  }

  public getAccumulatedStep(targetIndex: number): BlackboardStep {
    if (this.currentSteps.length === 0) {
      return { step: 1, title: '', explanation: '', elements: [] };
    }
    const safeIndex = Math.max(0, Math.min(this.currentSteps.length - 1, targetIndex));
    const currentStep = this.currentSteps[safeIndex];

    // If the current step already specifies 2 or more visual elements, it is a complete scene specification!
    // Never stack elements from previous scenes 1, 2, 3 into step 4!
    if (currentStep && currentStep.elements && currentStep.elements.length >= 2) {
      const resolvedElements = this.resolveElementOverlaps(currentStep.elements);
      return {
        step: safeIndex + 1,
        title: currentStep.title || '',
        explanation: currentStep.explanation || '',
        elements: resolvedElements,
      };
    }

    // Fallback accumulation for incremental plans with 0-1 elements per step
    const elementMap = new Map<string, DrawingElement>();
    for (let i = 0; i <= safeIndex; i++) {
      const stepElements = this.currentSteps[i]?.elements;
      if (stepElements && Array.isArray(stepElements)) {
        for (const el of stepElements) {
          const key = el.id || `${el.type}_${el.text || ''}_${el.start?.x || 0}_${el.start?.y || 0}`;
          elementMap.set(key, el);
        }
      }
    }

    const accumulatedElements = Array.from(elementMap.values());
    const resolvedElements = this.resolveElementOverlaps(accumulatedElements);

    return {
      step: safeIndex + 1,
      title: currentStep?.title || '',
      explanation: currentStep?.explanation || '',
      elements: resolvedElements,
    };
  }

  public resolveElementOverlaps(elements: DrawingElement[]): DrawingElement[] {
    if (!elements || elements.length <= 1) return elements || [];

    // Clone elements to avoid in-place mutation of immutable plan steps
    const resolved: DrawingElement[] = elements.map((e) => ({
      ...e,
      start: e.start ? { ...e.start } : undefined,
      end: e.end ? { ...e.end } : undefined,
    }));

    // Bounding box calculation helper
    const getBBox = (el: DrawingElement) => {
      const x = el.start?.x ?? 0;
      const y = el.start?.y ?? 0;
      if (el.type === 'circle') {
        const r = el.radius ?? 50;
        return { minX: x - r, maxX: x + r, minY: y - r, maxY: y + r, cx: x, cy: y, w: r * 2, h: r * 2 };
      }
      if (el.type === 'rect') {
        const w = el.width ?? (el.end ? Math.abs(el.end.x - x) : 160);
        const h = el.height ?? (el.end ? Math.abs(el.end.y - y) : 80);
        return { minX: x, maxX: x + w, minY: y, maxY: y + h, cx: x + w / 2, cy: y + h / 2, w, h };
      }
      if (el.type === 'line' || el.type === 'arrow') {
        const x2 = el.end?.x ?? x;
        const y2 = el.end?.y ?? y;
        return { minX: Math.min(x, x2), maxX: Math.max(x, x2), minY: Math.min(y, y2), maxY: Math.max(y, y2), cx: (x + x2) / 2, cy: (y + y2) / 2, w: Math.abs(x2 - x), h: Math.abs(y2 - y) };
      }
      return { minX: x - 60, maxX: x + 60, minY: y - 15, maxY: y + 15, cx: x, cy: y, w: 120, h: 30 };
    };

    // 1. Separate into strict visual zones: Top Zone (y: 65..120), Focal Zone (y: 150..390), Footer Zone (y: 415..480)
    for (const el of resolved) {
      if (el.type === 'rect' && el.start) {
        const isHeaderBadge = /(badge|title|setup|header|foundation)/i.test(el.id) || (el.text && /(setup|foundation|overview|step\s*1)/i.test(el.text));
        const isFooterCard = /(card|summary|formula|takeaway|invariant|rule|result|sla)/i.test(el.id) || (el.text && /(takeaway|invariant|formula|rule|guarantee|p99|key\s*principle)/i.test(el.text));

        // Pull header badges out of the focal area up to the Top Zone
        if (isHeaderBadge && el.start.y > 120 && el.start.y < 350) {
          el.start.y = 70;
        }

        // Push summary/takeaway cards down into the Footer Zone
        if (isFooterCard && el.start.y < 410) {
          el.start.y = 415;
          if (el.end && el.start) {
            const h = el.height || 60;
            el.end.y = el.start.y + h;
          }
        }
      }
    }

    // 2. Deduplicate near-identical elements or severe overlaps (>50% area overlap or same position)
    const filtered: DrawingElement[] = [];
    for (let i = 0; i < resolved.length; i++) {
      const a = resolved[i];
      let isDuplicate = false;
      const b1 = getBBox(a);

      for (let j = 0; j < filtered.length; j++) {
        const b = filtered[j];
        if (a.id.includes('frame') || b.id.includes('frame')) continue;

        const b2 = getBBox(b);
        const overlapX = Math.max(0, Math.min(b1.maxX, b2.maxX) - Math.max(b1.minX, b2.minX));
        const overlapY = Math.max(0, Math.min(b1.maxY, b2.maxY) - Math.max(b1.minY, b2.minY));
        const overlapArea = overlapX * overlapY;
        const minArea = Math.min(b1.w * b1.h, b2.w * b2.h);

        // If two elements share same type, have similar bounding sizes, and heavy overlap:
        const sizeSimilar = Math.abs(b1.w - b2.w) < 40 && Math.abs(b1.h - b2.h) < 40;
        if (a.type === b.type && sizeSimilar && minArea > 0 && overlapArea / minArea > 0.6) {
          // Keep the newer one or the one with richer text
          if ((a.text?.length || 0) >= (b.text?.length || 0)) {
            filtered[j] = a; // Replace with the richer element
          }
          isDuplicate = true;
          break;
        }
      }

      if (!isDuplicate) {
        filtered.push(a);
      }
    }

    // 3. Prevent remaining cards from sitting on top of each other
    for (let i = 0; i < filtered.length; i++) {
      for (let j = i + 1; j < filtered.length; j++) {
        const a = filtered[i];
        const b = filtered[j];
        if (!a.start || !b.start) continue;

        if (a.id.includes('frame') || b.id.includes('frame') || a.id.includes('envelope') || b.id.includes('envelope')) continue;

        const b1 = getBBox(a);
        const b2 = getBBox(b);

        const overlapX = Math.min(b1.maxX, b2.maxX) - Math.max(b1.minX, b2.minX);
        const overlapY = Math.min(b1.maxY, b2.maxY) - Math.max(b1.minY, b2.minY);

        if (overlapX > 30 && overlapY > 20) {
          // If both are cards in the footer zone (y >= 390), shift b horizontally so they sit side by side
          if (b1.minY >= 390 && b2.minY >= 390) {
            if (b.start.x <= a.start.x + 100) {
              b.start.x = Math.min(720, (a.start.x || 200) + (b1.w || 250) + 20);
            }
          } else if (Math.abs(b1.cx - b2.cx) < 50 && Math.abs(b1.cy - b2.cy) < 50) {
            b.start.x += 180;
            if (b.end) b.end.x += 180;
          }
        }
      }
    }

    return filtered;
  }

  public renderCurrentStep(): void {
    if (this.currentSteps.length === 0) {
      if (this.titleEl) this.titleEl.textContent = 'Blackboard';
      if (this.descEl) this.descEl.textContent = 'Ask what you want to learn in the AI Agent panel, or sketch ideas on the canvas.';
      if (this.stepIndicator) this.stepIndicator.textContent = 'Blank Canvas';
      if (this.hudStepBadge) this.hudStepBadge.textContent = 'Blackboard: Blank Canvas';
      if (this.stepPrevBtn) this.stepPrevBtn.disabled = true;
      if (this.stepNextBtn) this.stepNextBtn.disabled = true;
      if (this.hudPrevBtn) this.hudPrevBtn.disabled = true;
      if (this.hudNextBtn) this.hudNextBtn.disabled = true;
      if (this.videoSubtitles) this.videoSubtitles.classList.add('hidden');
      this.drawCanvas();
      return;
    }
    const step = this.currentSteps[this.currentStepIndex];

    const stepLabel = `Step ${this.currentStepIndex + 1} of ${this.currentSteps.length}`;
    if (this.titleEl) this.titleEl.textContent = step.title;
    if (this.descEl) this.descEl.textContent = step.explanation;
    if (this.stepIndicator) this.stepIndicator.textContent = stepLabel;
    if (this.hudStepBadge) this.hudStepBadge.textContent = `${stepLabel}: ${step.title}`;
    this.updateSubtitles();
    this.updateVideoTimelineUI();

    const isFirst = this.currentStepIndex === 0;
    const isLast = this.currentStepIndex === this.currentSteps.length - 1;

    if (this.stepPrevBtn) this.stepPrevBtn.disabled = isFirst;
    if (this.stepNextBtn) this.stepNextBtn.disabled = isLast;
    if (this.hudPrevBtn) this.hudPrevBtn.disabled = isFirst;
    if (this.hudNextBtn) this.hudNextBtn.disabled = isLast;

    PluginManager.getInstance().notifyStepRender(step);
    this.updateInspectDrawer();

    const accumulatedStep = this.getAccumulatedStep(this.currentStepIndex);

    // Primary: Motion Vector Animation Engine (YouTube Explainer style)
    if (this.renderEngine === 'motion') {
      this.motionRenderer.animateStep(accumulatedStep, 600, this.viewport);
      return;
    }

    // Secondary: Rough.js organic chalk sketching animation
    if (this.renderEngine === 'rough') {
      this.roughRenderer.animateStep(accumulatedStep, 450, this.viewport);
      return;
    }

    // Secondary 2: Skia GPU
    if (this.skiaRenderer.hasSurface()) {
      try {
        this.skiaRenderer.animateStep(accumulatedStep, 450);
        return;
      } catch (err) {
        console.warn('Skia animation failed, falling back to 2D:', err);
      }
    }

    // Fallback: Canvas 2D
    this.drawCanvas();
  }

  private drawCanvas(): void {
    if (this.currentSteps.length === 0) {
      this.drawCanvas2D();
      return;
    }

    const step = this.getAccumulatedStep(this.currentStepIndex);

    // Primary: Motion Vector Engine
    if (this.renderEngine === 'motion') {
      try {
        const rendered = this.motionRenderer.renderStep(step, this.viewport);
        if (rendered) return;
      } catch (err) {
        console.warn('MotionVectorRenderer renderStep failed, falling back:', err);
      }
    }

    // Secondary: Rough.js Chalkboard engine
    if (this.renderEngine === 'rough') {
      try {
        const rendered = this.roughRenderer.renderStep(step, this.viewport);
        if (rendered) {
          return;
        }
      } catch (err) {
        console.warn('RoughRenderer renderStep failed, falling back:', err);
      }
    }

    // Fallback 1: Skia GPU
    if (this.skiaRenderer.hasSurface()) {
      try {
        this.skiaRenderer.animateStep(step, 500);
        return;
      } catch (err) {
        console.warn('Skia animation failed, falling back to 2D:', err);
      }
    }

    // Fallback 2: HTML5 2D Canvas
    this.drawCanvas2D();
  }

  public drawCanvas2D(): void {
    if (!this.ctx || !this.canvasEl) return;
    this.ctx.clearRect(0, 0, this.canvasEl.width, this.canvasEl.height);

    const width = this.canvasEl.width;
    const height = this.canvasEl.height;

    this.ctx.save();

    if (this.currentSteps.length > 0) {
      const step = this.getAccumulatedStep(this.currentStepIndex);
      const fit = this.roughRenderer.calculateAutoFit(step, width, height);

      // Viewport user transformations around screen center
      this.ctx.translate(width / 2 + this.viewport.panX, height / 2 + this.viewport.panY);
      if (this.viewport.rotation !== 0) this.ctx.rotate((this.viewport.rotation * Math.PI) / 180);
      if (this.viewport.zoom !== 1) this.ctx.scale(this.viewport.zoom, this.viewport.zoom);
      this.ctx.translate(-width / 2, -height / 2);

      // Auto-fit centering and scale
      this.ctx.translate(fit.transX, fit.transY);
      this.ctx.scale(fit.scale, fit.scale);

      this.drawGrid();

      if (step && step.elements) {
        step.elements.forEach((el) => {
          if (!this.ctx) return;
          this.ctx.strokeStyle = el.color || '#00d4aa';
          this.ctx.lineWidth = el.strokeWidth || 2;
          this.ctx.lineCap = 'round';
          this.ctx.lineJoin = 'round';

          if (el.type === 'rect' && el.start) {
            const w = el.width ?? (el.end ? Math.abs(el.end.x - el.start.x) : 160);
            const h = el.height ?? (el.end ? Math.abs(el.end.y - el.start.y) : 80);
            this.ctx.strokeRect(el.start.x, el.start.y, w, h);
            if (el.text) {
              this.ctx.save();
              this.ctx.fillStyle = el.color || '#ffffff';
              this.ctx.font = '13px Inter, sans-serif';
              this.ctx.textAlign = 'center';
              this.ctx.textBaseline = 'middle';
              this.ctx.fillText(el.text, el.start.x + w / 2, el.start.y + h / 2);
              this.ctx.restore();
            }
          } else if (el.type === 'circle' && el.start) {
            const radius = el.radius || (el.width ? el.width / 2 : 60);
            this.ctx.beginPath();
            this.ctx.arc(el.start.x, el.start.y, radius, 0, Math.PI * 2);
            this.ctx.stroke();
            if (el.text) {
              this.ctx.save();
              this.ctx.fillStyle = el.color || '#ffffff';
              this.ctx.font = '14px Inter, sans-serif';
              this.ctx.textAlign = 'center';
              this.ctx.textBaseline = 'middle';
              this.ctx.fillText(el.text, el.start.x, el.start.y);
              this.ctx.restore();
            }
          } else if (el.type === 'line' && el.start && el.end) {
          this.ctx.beginPath();
          this.ctx.moveTo(el.start.x, el.start.y);
          this.ctx.lineTo(el.end.x, el.end.y);
          this.ctx.stroke();
        } else if (el.type === 'arrow' && el.start && el.end) {
          this.ctx.beginPath();
          this.ctx.moveTo(el.start.x, el.start.y);
          this.ctx.lineTo(el.end.x, el.end.y);
          this.ctx.stroke();
          const angle = Math.atan2(el.end.y - el.start.y, el.end.x - el.start.x);
          const headLen = 12;
          this.ctx.beginPath();
          this.ctx.moveTo(el.end.x, el.end.y);
          this.ctx.lineTo(el.end.x - headLen * Math.cos(angle - Math.PI / 6), el.end.y - headLen * Math.sin(angle - Math.PI / 6));
          this.ctx.moveTo(el.end.x, el.end.y);
          this.ctx.lineTo(el.end.x - headLen * Math.cos(angle + Math.PI / 6), el.end.y - headLen * Math.sin(angle + Math.PI / 6));
          this.ctx.stroke();
        } else if (el.type === 'text' && el.start && el.text) {
          this.ctx.save();
          this.ctx.fillStyle = el.color || '#ffffff';
          this.ctx.font = '15px Inter, sans-serif';
          this.ctx.textAlign = 'center';
          this.ctx.fillText(el.text, el.start.x, el.start.y);
          this.ctx.restore();
        } else if (el.type === 'pen' && el.points && el.points.length > 1) {
          for (let i = 0; i < el.points.length - 1; i++) {
            const p1 = el.points[i];
            const p2 = el.points[i + 1];
            const metrics = this.stylusService.calculateStrokeMetrics(p1, el.strokeWidth || 3);
            this.ctx.save();
            this.ctx.beginPath();
            this.ctx.lineWidth = metrics.width;
            this.ctx.globalAlpha = metrics.opacity;
            this.ctx.strokeStyle = el.color || '#00f0ff';
            this.ctx.moveTo(p1.x, p1.y);
            this.ctx.lineTo(p2.x, p2.y);
            this.ctx.stroke();
            this.ctx.restore();
          }
        } else {
          PluginManager.getInstance().renderCustomElement(this.ctx, el);
        }
      });
      }
    }

    // Render active in-progress stylus stroke
    if (this.ctx && this.activeStroke && this.activeStroke.length > 1) {
      for (let i = 0; i < this.activeStroke.length - 1; i++) {
        const p1 = this.activeStroke[i];
        const p2 = this.activeStroke[i + 1];
        const metrics = this.stylusService.calculateStrokeMetrics(p1, 3);
        this.ctx.save();
        this.ctx.beginPath();
        this.ctx.lineWidth = metrics.width;
        this.ctx.globalAlpha = metrics.opacity;
        this.ctx.strokeStyle = '#00f0ff';
        this.ctx.moveTo(p1.x, p1.y);
        this.ctx.lineTo(p2.x, p2.y);
        this.ctx.stroke();
        this.ctx.restore();
      }
    }

    this.ctx.restore();
  }

  private drawGrid(): void {
    if (!this.ctx || !this.canvasEl) return;
    this.ctx.save();
    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    this.ctx.lineWidth = 1;
    const step = 40;
    for (let x = 0; x < this.canvasEl.width; x += step) {
      this.ctx.beginPath();
      this.ctx.moveTo(x, 0);
      this.ctx.lineTo(x, this.canvasEl.height);
      this.ctx.stroke();
    }
    for (let y = 0; y < this.canvasEl.height; y += step) {
      this.ctx.beginPath();
      this.ctx.moveTo(0, y);
      this.ctx.lineTo(this.canvasEl.width, y);
      this.ctx.stroke();
    }
    this.ctx.restore();
  }

  // ── Video Stream Timeline & Playback Engine ───────────────────
  public calculateVideoTimeline(): void {
    if (this.currentSteps.length === 0) {
      this.videoTotalDuration = 0;
      this.sceneTimeRanges = [];
      this.updateVideoTimelineUI();
      return;
    }

    let runningTime = 0;
    this.sceneTimeRanges = this.currentSteps.map((step) => {
      const words = `${step.title} ${step.explanation}`.trim().split(/\s+/).length;
      // Speech rate: ~2.2 words per second.
      // Short test labels (<= 4 words) use 3.5s. Full sentences use word count / 2.2 (e.g. 10-18s)
      const duration = words <= 4 ? 3.5 : Math.max(6, Math.ceil(words / 2.2));
      const start = runningTime;
      const end = runningTime + duration;
      runningTime = end;
      return { start, end, duration, step };
    });

    this.videoTotalDuration = runningTime;
    if (this.videoScrubber) {
      this.videoScrubber.min = '0';
      this.videoScrubber.max = this.videoTotalDuration.toString();
      this.videoScrubber.step = '0.1';
    }
    this.updateVideoTimelineUI();
  }

  public updateVideoTimelineUI(): void {
    if (this.videoCurrentTimeEl) {
      this.videoCurrentTimeEl.textContent = this.formatVideoTime(this.videoCurrentTime);
    }
    if (this.videoTotalTimeEl) {
      this.videoTotalTimeEl.textContent = this.formatVideoTime(this.videoTotalDuration);
    }
    if (this.videoScrubber) {
      this.videoScrubber.value = this.videoCurrentTime.toFixed(1);
    }
    if (this.videoProgressFill) {
      const pct = this.videoTotalDuration > 0 ? (this.videoCurrentTime / this.videoTotalDuration) * 100 : 0;
      this.videoProgressFill.style.width = `${pct}%`;
    }
  }

  public formatVideoTime(seconds: number): string {
    const s = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }

  public toggleVideoPlayback(): void {
    if (this.isVideoPlaying) {
      this.pauseVideoPlayback();
    } else {
      this.startVideoPlayback();
    }
  }

  public startVideoPlayback(): void {
    if (this.currentSteps.length === 0) return;
    if (this.videoCurrentTime >= this.videoTotalDuration) {
      this.videoCurrentTime = 0;
      this.currentStepIndex = 0;
      this.renderCurrentStep();
    }
    this.isVideoPlaying = true;
    this.updateVideoPlayPauseUI(true);
    this.lastFrameTimestamp = performance.now();
    this.startVideoClock();
    this.syncSpeechToCurrentScene();
  }

  public pauseVideoPlayback(): void {
    this.isVideoPlaying = false;
    this.updateVideoPlayPauseUI(false);
    this.stopVideoClock();
    if (this.playTimer) {
      clearTimeout(this.playTimer);
      this.playTimer = null;
    }
    SpeechService.pause();
  }

  public restartVideo(): void {
    this.videoCurrentTime = 0;
    this.currentStepIndex = 0;
    this.renderCurrentStep();
    this.updateVideoTimelineUI();
    this.startVideoPlayback();
  }

  private updateVideoPlayPauseUI(playing: boolean): void {
    if (this.videoPlayLabel) {
      this.videoPlayLabel.textContent = playing ? 'Pause' : 'Play';
    }
    if (this.videoPlayIcon) {
      if (playing) {
        this.videoPlayIcon.innerHTML = '<rect x="6" y="4" width="4" height="16" fill="currentColor"/><rect x="14" y="4" width="4" height="16" fill="currentColor"/>';
      } else {
        this.videoPlayIcon.innerHTML = '<polygon points="5 3 19 12 5 21 5 3" fill="currentColor"/>';
      }
    }
    if (this.stepPlayBtn) {
      this.stepPlayBtn.textContent = playing ? 'Pause' : 'Autoplay';
    }
    this.updateHudPlayIcon(playing);
  }

  private startVideoClock(): void {
    this.stopVideoClock();
    const tick = (now: number) => {
      if (!this.isVideoPlaying) return;
      const deltaSec = (now - this.lastFrameTimestamp) / 1000;
      this.lastFrameTimestamp = now;

      this.videoCurrentTime += deltaSec * this.playbackSpeed;

      if (this.videoCurrentTime >= this.videoTotalDuration) {
        this.videoCurrentTime = this.videoTotalDuration;
        this.updateVideoTimelineUI();
        this.pauseVideoPlayback();
        return;
      }

      this.updateVideoTimelineUI();

      // If speech is currently speaking, do not force-jump scenes with the timer clock
      if (!this.isMuted && SpeechService.isSpeaking()) {
        const currentRange = this.sceneTimeRanges[this.currentStepIndex];
        if (currentRange) {
          // Clamp videoCurrentTime so it advances gracefully to near the end of the scene while speech narrates
          this.videoCurrentTime = Math.min(this.videoCurrentTime, currentRange.end - 0.05);
        }
      } else {
        // When muted or speech has completed, track active scene by time
        const activeRangeIndex = this.sceneTimeRanges.findIndex(
          (r) => this.videoCurrentTime >= r.start && this.videoCurrentTime < r.end
        );

        const targetIndex = activeRangeIndex >= 0 ? activeRangeIndex : (this.currentSteps.length - 1);
        if (targetIndex !== this.currentStepIndex) {
          this.currentStepIndex = targetIndex;
          this.renderCurrentStep();
          this.syncSpeechToCurrentScene();
        }
      }

      if (this.renderEngine === 'motion' && this.motionRenderer.isAvailable()) {
        const accumulated = this.getAccumulatedStep(this.currentStepIndex);
        if (accumulated.elements?.some((el) => !!el.animate)) {
          this.motionRenderer.renderFrameAtTime(accumulated, this.videoCurrentTime, this.viewport, 1.0);
        }
      }

      this.videoAnimFrameId = requestAnimationFrame(tick);
    };

    this.videoAnimFrameId = requestAnimationFrame(tick);
  }

  private stopVideoClock(): void {
    if (this.videoAnimFrameId !== null) {
      cancelAnimationFrame(this.videoAnimFrameId);
      this.videoAnimFrameId = null;
    }
  }

  public seekToTime(time: number): void {
    this.videoCurrentTime = Math.max(0, Math.min(this.videoTotalDuration, time));
    this.updateVideoTimelineUI();

    const activeRangeIndex = this.sceneTimeRanges.findIndex(
      (r) => this.videoCurrentTime >= r.start && this.videoCurrentTime <= r.end
    );
    const targetIndex = activeRangeIndex >= 0 ? activeRangeIndex : (this.currentSteps.length - 1);
    if (targetIndex !== this.currentStepIndex) {
      this.currentStepIndex = targetIndex;
    }
    this.renderCurrentStep();
    if (this.isVideoPlaying) {
      this.syncSpeechToCurrentScene();
    } else {
      SpeechService.stop();
      this.updateSubtitles();
    }
  }

  public toggleVideoRecording(): void {
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.stop();
      if (this.videoDownloadBtn) this.videoDownloadBtn.textContent = '⬇ Video';
      return;
    }

    if (!this.canvasEl || typeof this.canvasEl.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      this.flashBezel('Video export unsupported');
      return;
    }

    try {
      const stream = this.canvasEl.captureStream(60);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      this.recordedChunks = [];
      this.mediaRecorder = new MediaRecorder(stream, { mimeType });
      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.recordedChunks.push(e.data);
      };
      this.mediaRecorder.onstop = () => {
        const blob = new Blob(this.recordedChunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `unfold-lesson-${Date.now()}.webm`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.flashBezel('Video Saved');
      };

      this.mediaRecorder.start(250);
      if (this.videoDownloadBtn) this.videoDownloadBtn.textContent = '⏹ Save';
      if (!this.isVideoPlaying) {
        this.restartVideo();
      }
      this.flashBezel('Recording Video…');
    } catch (err) {
      console.warn('Video recording failed:', err);
      this.flashBezel('Recording failed');
    }
  }

  public onScrubberSeek(e: Event): void {
    const val = parseFloat((e.target as HTMLInputElement).value);
    this.seekToTime(val);
  }

  public cyclePlaybackSpeed(): void {
    const speeds = [1.0, 1.25, 1.5, 2.0];
    const currentIndex = speeds.indexOf(this.playbackSpeed);
    const nextIndex = (currentIndex + 1) % speeds.length;
    this.playbackSpeed = speeds[nextIndex];
    if (this.videoSpeedBtn) {
      this.videoSpeedBtn.textContent = `${this.playbackSpeed}x`;
    }
    this.flashBezel(`${this.playbackSpeed}x`);
    if (this.isVideoPlaying) {
      this.syncSpeechToCurrentScene();
    }
  }

  public stepPlaybackSpeed(delta: number, wrap: boolean = false): void {
    const speeds = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
    let currentIndex = speeds.indexOf(this.playbackSpeed);
    if (currentIndex === -1) currentIndex = 2;
    let nextIndex = currentIndex + delta;
    if (wrap) {
      nextIndex = (nextIndex + speeds.length) % speeds.length;
    } else {
      nextIndex = Math.max(0, Math.min(speeds.length - 1, nextIndex));
    }
    this.playbackSpeed = speeds[nextIndex];
    if (this.videoSpeedBtn) {
      this.videoSpeedBtn.textContent = `${this.playbackSpeed}x`;
    }
    this.flashBezel(`${this.playbackSpeed}x`);
    if (this.isVideoPlaying) {
      this.syncSpeechToCurrentScene();
    }
  }

  public setVolumePercent(percent: number): void {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    this.volumePercent = clamped;
    if (clamped > 0) {
      this.lastNonZeroVolume = clamped;
    }
    if (this.videoVolumeSlider) {
      this.videoVolumeSlider.value = String(clamped);
    }
    SpeechService.setVolume(clamped / 100);

    const wasMuted = this.isMuted;
    this.isMuted = clamped === 0;
    this.updateMuteButtonUI();

    if (this.isMuted) {
      SpeechService.stop();
    } else if (wasMuted && this.isVideoPlaying) {
      this.syncSpeechToCurrentScene();
    }
  }

  public toggleMute(): void {
    if (this.isMuted) {
      const restore = this.lastNonZeroVolume > 0 ? this.lastNonZeroVolume : 100;
      this.setVolumePercent(restore);
    } else {
      if (this.volumePercent > 0) {
        this.lastNonZeroVolume = this.volumePercent;
      }
      this.setVolumePercent(0);
    }
  }

  private updateMuteButtonUI(): void {
    if (!this.videoMuteBtn) return;
    this.videoMuteBtn.classList.toggle('active', this.isMuted);
    this.videoMuteBtn.title = this.isMuted ? 'Unmute (m)' : 'Mute (m)';
    this.videoMuteBtn.innerHTML = this.isMuted
      ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><line x1="23" y1="9" x2="17" y2="15" /><line x1="17" y1="9" x2="23" y2="15" /></svg>`
      : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" /></svg>`;
  }

  public toggleSubtitles(): void {
    this.subtitlesEnabled = !this.subtitlesEnabled;
    if (!this.subtitlesEnabled) {
      this.videoSubtitles?.classList.add('hidden');
      this.flashBezel('Captions Off');
    } else {
      this.updateSubtitles();
      this.flashBezel('Captions On');
    }
  }

  public flashBezel(text: string): void {
    if (!this.youtubeBezelEl) return;
    this.youtubeBezelEl.textContent = text;
    this.youtubeBezelEl.classList.add('show');
    if (this.bezelTimer) {
      clearTimeout(this.bezelTimer);
    }
    this.bezelTimer = setTimeout(() => {
      this.youtubeBezelEl?.classList.remove('show');
      this.bezelTimer = null;
    }, 650);
  }

  private updateSubtitles(): void {
    if (!this.subtitlesEnabled) {
      this.videoSubtitles?.classList.add('hidden');
      return;
    }
    const step = this.currentSteps[this.currentStepIndex];
    if (!step) {
      if (this.videoSubtitles) this.videoSubtitles.classList.add('hidden');
      return;
    }
    if (this.videoSubtitles) this.videoSubtitles.classList.remove('hidden');
    if (this.videoSubtitlesText) {
      this.videoSubtitlesText.textContent = step.explanation;
    }
  }

  private syncSpeechToCurrentScene(): void {
    const step = this.currentSteps[this.currentStepIndex];
    if (!step) return;

    this.updateSubtitles();

    if (this.playTimer) {
      clearTimeout(this.playTimer);
      this.playTimer = null;
    }

    const isSpeechAvailable = !this.isMuted && SpeechService.isSupported();

    if (!isSpeechAvailable) {
      SpeechService.stop();
      // When muted or speech is unsupported, advance automatically using the calculated duration
      const currentRange = this.sceneTimeRanges[this.currentStepIndex];
      const durationMs = ((currentRange?.duration || 3.5) * 1000) / this.playbackSpeed;

      this.playTimer = setTimeout(() => {
        if (!this.isVideoPlaying) return;
        if (this.currentStepIndex < this.currentSteps.length - 1) {
          this.nextStep();
        } else {
          this.pauseVideoPlayback();
        }
      }, durationMs);
      return;
    }

    // When NOT muted: Speech is the single master driver of scene transitions!
    const textToSpeak = `${step.title}. ${step.explanation}`;
    SpeechService.speak(textToSpeak, {
      rate: this.playbackSpeed,
      onStart: () => {
        if (this.stepVoiceBtn) this.stepVoiceBtn.textContent = 'Speaking...';
      },
      onChunkStart: (chunkText) => {
        // Real-time subtitle sync with the exact sentence chunk being spoken
        if (this.videoSubtitlesText) {
          this.videoSubtitlesText.textContent = chunkText;
        }
      },
      onEnd: () => {
        if (this.stepVoiceBtn) this.stepVoiceBtn.textContent = 'Narrate';
        if (this.videoSubtitlesText) {
          this.videoSubtitlesText.textContent = step.explanation;
        }
        if (this.isVideoPlaying) {
          if (this.playTimer) clearTimeout(this.playTimer);
          // Natural 700ms pedagogical breath before advancing to the next scene
          this.playTimer = setTimeout(() => {
            if (!this.isVideoPlaying) return;
            if (this.currentStepIndex < this.currentSteps.length - 1) {
              this.nextStep();
            } else {
              this.pauseVideoPlayback();
            }
          }, 700 / this.playbackSpeed);
        }
      },
      onError: () => {
        if (this.stepVoiceBtn) this.stepVoiceBtn.textContent = 'Narrate';
      },
    });
  }

  public playCurrentStepWithNarration(): void {
    this.syncSpeechToCurrentScene();
  }

  public nextStep(): void {
    if (this.currentStepIndex < this.currentSteps.length - 1) {
      this.currentStepIndex++;
      const range = this.sceneTimeRanges[this.currentStepIndex];
      if (range) {
        this.videoCurrentTime = range.start;
      }
      this.renderCurrentStep();
      if (this.isVideoPlaying) {
        this.syncSpeechToCurrentScene();
      }
    } else {
      this.pauseVideoPlayback();
    }
  }

  public prevStep(): void {
    if (this.currentStepIndex > 0) {
      this.currentStepIndex--;
      const range = this.sceneTimeRanges[this.currentStepIndex];
      if (range) {
        this.videoCurrentTime = range.start;
      }
      this.renderCurrentStep();
      if (this.isVideoPlaying) {
        this.syncSpeechToCurrentScene();
      }
    }
  }

  public toggleAutoplay(): void {
    this.toggleVideoPlayback();
  }

  public startAutoplay(): void {
    this.startVideoPlayback();
  }

  public stopAutoplay(): void {
    this.pauseVideoPlayback();
  }

  public narrateCurrentStep(): void {
    this.toggleVideoPlayback();
  }

  private updateHudPlayIcon(isPlaying: boolean): void {
    const icon = document.getElementById('hudPlayIcon');
    if (icon) {
      if (isPlaying) {
        icon.innerHTML = '<rect x="6" y="4" width="4" height="16" fill="currentColor"/><rect x="14" y="4" width="4" height="16" fill="currentColor"/>';
      } else {
        icon.innerHTML = '<polygon points="5 3 19 12 5 21 5 3" fill="currentColor"/>';
      }
    }
  }

  public getPlaybackSpeed(): number {
    return this.playbackSpeed;
  }

  public getVideoCurrentTime(): number {
    return this.videoCurrentTime;
  }

  public getVideoTotalDuration(): number {
    return this.videoTotalDuration;
  }

  public isVideoPlayingActive(): boolean {
    return this.isVideoPlaying;
  }

  public exportDiagram(format: 'mermaid' | 'excalidraw' | 'plantuml' | 'manim' | string): void {
    this.exportMenu?.classList.add('hidden');
    if (this.currentSteps.length === 0) return;

    if (format === 'mermaid') {
      const code = ExportService.toMermaid(this.currentSteps);
      ExportService.downloadFile('diagram.mmd', code, 'text/vnd.mermaid');
    } else if (format === 'excalidraw') {
      const json = ExportService.toExcalidraw(this.currentSteps);
      ExportService.downloadFile('diagram.excalidraw', JSON.stringify(json, null, 2), 'application/json');
    } else if (format === 'plantuml') {
      const puml = ExportService.toPlantUML(this.currentSteps);
      ExportService.downloadFile('diagram.puml', puml, 'text/plain');
    } else if (format === 'manim') {
      const code = ExportService.toManim(this.currentSteps);
      ExportService.downloadFile('scene.py', code, 'text/x-python');
    } else {
      const pluginExport = PluginManager.getInstance().executeExport(format, this.currentSteps);
      if (pluginExport) {
        ExportService.downloadFile(pluginExport.filename, pluginExport.content, pluginExport.mimeType);
      }
    }
  }

  public toggleFullscreen(): void {
    if (!document.fullscreenElement) {
      this.overlayEl?.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }

  // ── Blueprint & Reasoning Inspector Methods ───────────────────
  public toggleInspectDrawer(): void {
    if (this.inspectDrawer?.classList.contains('hidden')) {
      this.openInspectDrawer();
    } else {
      this.closeInspectDrawer();
    }
  }

  public openInspectDrawer(): void {
    this.inspectDrawer?.classList.remove('hidden');
    this.inspectBtn?.classList.add('active');
    this.updateInspectDrawer();
  }

  public closeInspectDrawer(): void {
    this.inspectDrawer?.classList.add('hidden');
    this.inspectBtn?.classList.remove('active');
  }

  public switchInspectTab(tab: 'reasoning' | 'elements' | 'raw'): void {
    this.inspectTabReasoningBtn?.classList.toggle('active', tab === 'reasoning');
    this.inspectTabElementsBtn?.classList.toggle('active', tab === 'elements');
    this.inspectTabRawBtn?.classList.toggle('active', tab === 'raw');

    this.inspectPaneReasoning?.classList.toggle('active', tab === 'reasoning');
    this.inspectPaneElements?.classList.toggle('active', tab === 'elements');
    this.inspectPaneRaw?.classList.toggle('active', tab === 'raw');
  }

  public updateInspectDrawer(): void {
    if (!this.inspectDrawer || this.inspectDrawer.classList.contains('hidden')) return;

    const currentStep = this.currentSteps[this.currentStepIndex];

    // 1. Update Reasoning Pane
    let pedagogyText = '';
    let spatialText = '';

    if (this.currentReasoning) {
      if (typeof this.currentReasoning === 'object') {
        pedagogyText = this.currentReasoning.pedagogicalStrategy || this.currentReasoning.pedagogy || this.currentReasoning.mentalModel || '';
        spatialText = this.currentReasoning.spatialArchitecture || this.currentReasoning.spatial_layout || '';
      } else if (typeof this.currentReasoning === 'string') {
        pedagogyText = this.currentReasoning;
      }
    }

    if (!pedagogyText && currentStep) {
      pedagogyText = `Target Concept: ${currentStep.title}\n\n• Core Mental Model: Visualizing the step-by-step evolution of ${currentStep.title} with explicit semantic primitives.\n• Pedagogical Strategy: Step ${this.currentStepIndex + 1} of ${this.currentSteps.length} isolates key interactions before introducing secondary properties.\n• Spoken Explanation Script: "${currentStep.explanation}"`;
    }

    if (!spatialText && currentStep) {
      spatialText = `• Coordinate Frame: Canvas viewport scaled to fit 850x520 bounding area.\n• Visual Primitives: ${currentStep.elements?.length || 0} distinct vector elements on current slide.\n• Focus Center: Balanced geometry centered around (480, 260) with high-contrast color highlights.`;
    }

    if (this.inspectReasoningPedagogy) {
      this.inspectReasoningPedagogy.textContent = pedagogyText || 'No pedagogical metadata available.';
    }
    if (this.inspectReasoningSpatial) {
      this.inspectReasoningSpatial.textContent = spatialText || 'No spatial layout metadata available.';
    }

    // 2. Update Elements Pane
    const elements = currentStep?.elements || [];
    if (this.inspectElemCount) {
      this.inspectElemCount.textContent = `${elements.length}`;
    }
    if (this.inspectCurrentStepTitle) {
      this.inspectCurrentStepTitle.textContent = currentStep ? `Step ${this.currentStepIndex + 1}: ${currentStep.title}` : 'No active step';
    }

    if (this.inspectElementsList) {
      if (elements.length === 0) {
        this.inspectElementsList.innerHTML = `<div style="font-size:12px;color:#888;padding:12px 0;">No visual elements on this step.</div>`;
      } else {
        this.inspectElementsList.innerHTML = elements.map((el, i) => {
          let coords = '';
          if (el.start) coords += `start: (${Math.round(el.start.x)}, ${Math.round(el.start.y)})`;
          if (el.end) coords += ` → end: (${Math.round(el.end.x)}, ${Math.round(el.end.y)})`;
          if (el.radius) coords += ` | r: ${Math.round(el.radius)}px`;
          if (el.width && el.height) coords += ` | ${Math.round(el.width)}×${Math.round(el.height)}px`;
          if (el.text) coords += ` | text: "${el.text}"`;

          return `
            <div class="inspect-element-card">
              <div class="inspect-element-top">
                <span class="inspect-element-type">${i + 1}. ${el.type}</span>
                <span class="inspect-element-color">
                  <span class="inspect-color-swatch" style="background:${el.color};"></span>
                  ${el.color}
                </span>
              </div>
              <div class="inspect-element-coords">${coords}</div>
            </div>
          `;
        }).join('');
      }
    }

    // 3. Update Raw JSON Pane
    if (this.inspectRawJsonText) {
      if (this.currentRawJson) {
        this.inspectRawJsonText.textContent = this.currentRawJson;
      } else {
        const payload = {
          reasoning: this.currentReasoning || {
            pedagogicalStrategy: pedagogyText,
            spatialArchitecture: spatialText,
          },
          steps: this.currentSteps,
        };
        this.inspectRawJsonText.textContent = JSON.stringify(payload, null, 2);
      }
    }
  }

  public focusElement(elementId: string, label?: string): boolean {
    const step = this.currentSteps[this.currentStepIndex];
    if (!step?.elements || !this.canvasEl) return false;

    const target = step.elements.find((el) => el.id === elementId);
    if (!target || !target.start) return false;

    let worldX = target.start.x;
    let worldY = target.start.y;
    if (target.width && target.height) {
      worldX += target.width / 2;
      worldY += target.height / 2;
    } else if (target.end) {
      worldX = (target.start.x + target.end.x) / 2;
      worldY = (target.start.y + target.end.y) / 2;
    }

    const w = this.canvasEl.clientWidth || this.canvasEl.width || 900;
    const h = this.canvasEl.clientHeight || this.canvasEl.height || 560;
    const fit = this.motionRenderer.calculateAutoFit(step, w, h);

    const screenX = (worldX * fit.scale + fit.transX) * this.viewport.zoom + this.viewport.panX;
    const screenY = (worldY * fit.scale + fit.transY) * this.viewport.zoom + this.viewport.panY;

    this.pointerOverlay.pointTo({ x: screenX, y: screenY, label: label || target.text });
    return true;
  }

  public clearPointer(): void {
    this.pointerOverlay.clear();
  }
}
