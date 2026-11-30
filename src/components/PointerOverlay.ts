/**
 * PointerOverlay — Clicky-style Bézier Arc Visual Pointer for Web & Blackboard
 *
 * Quadratic Bézier flight arc, tangent-aligned cursor rotation, scale pulse,
 * and scale-bounce speech bubble adapted from Clicky's OverlayWindow.swift
 * (MIT License, Copyright (c) 2026 Farza).
 */

export interface PointerTarget {
  x: number;
  y: number;
  label?: string;
}

const DEFAULT_POINTER_PHRASES = [
  'right here!',
  'this one!',
  'over here!',
  'look here!',
  'found it!',
];

export class PointerOverlay {
  private container: HTMLElement | null = null;
  private layerEl: HTMLElement | null = null;
  private cursorEl: HTMLElement | null = null;
  private ringEl: HTMLElement | null = null;
  private bubbleEl: HTMLElement | null = null;

  private currentPos: { x: number; y: number } = { x: 80, y: 80 };
  private animFrameId: number | null = null;
  private streamTimerId: ReturnType<typeof setTimeout> | null = null;
  private holdTimerId: ReturnType<typeof setTimeout> | null = null;
  private fadeTimerId: ReturnType<typeof setTimeout> | null = null;

  constructor(container?: HTMLElement | null) {
    if (container) {
      this.mount(container);
    }
  }

  public mount(container: HTMLElement): void {
    if (this.container === container && this.layerEl) return;
    this.unmount();
    this.container = container;

    const layer = document.createElement('div');
    layer.className = 'unfold-pointer-layer';
    layer.setAttribute('aria-hidden', 'true');
    layer.innerHTML = `
      <div class="unfold-pointer-ring"></div>
      <div class="unfold-pointer-cursor">
        <svg viewBox="0 0 24 24" width="20" height="20" class="unfold-pointer-triangle">
          <polygon points="12,2 21,20 3,20" />
        </svg>
      </div>
      <div class="unfold-pointer-bubble"></div>
    `;

    container.appendChild(layer);
    this.layerEl = layer;
    this.cursorEl = layer.querySelector('.unfold-pointer-cursor');
    this.ringEl = layer.querySelector('.unfold-pointer-ring');
    this.bubbleEl = layer.querySelector('.unfold-pointer-bubble');

    const rect = container.getBoundingClientRect();
    this.currentPos = {
      x: Math.max(40, (rect.width || 600) * 0.5),
      y: Math.max(40, (rect.height || 400) * 0.5),
    };
  }

  public unmount(): void {
    this.clear();
    if (this.layerEl && this.layerEl.parentElement) {
      this.layerEl.parentElement.removeChild(this.layerEl);
    }
    this.layerEl = null;
    this.cursorEl = null;
    this.ringEl = null;
    this.bubbleEl = null;
    this.container = null;
  }

  public clear(): void {
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
    if (this.streamTimerId !== null) {
      clearTimeout(this.streamTimerId);
      this.streamTimerId = null;
    }
    if (this.holdTimerId !== null) {
      clearTimeout(this.holdTimerId);
      this.holdTimerId = null;
    }
    if (this.fadeTimerId !== null) {
      clearTimeout(this.fadeTimerId);
      this.fadeTimerId = null;
    }
    if (this.layerEl) {
      this.layerEl.classList.remove('active');
    }
    if (this.ringEl) {
      this.ringEl.classList.remove('visible');
    }
    if (this.bubbleEl) {
      this.bubbleEl.classList.remove('visible');
      this.bubbleEl.textContent = '';
    }
  }

  /**
   * Maps image/canvas coordinates to container-local CSS pixels, accounting for
   * object-fit: contain letterboxing on a <video> element if provided.
   */
  public static mapImagePointToContainer(
    imageX: number,
    imageY: number,
    imageWidth: number,
    imageHeight: number,
    containerEl: HTMLElement,
    videoEl?: HTMLVideoElement | null
  ): { x: number; y: number } {
    const containerRect = containerEl.getBoundingClientRect();
    const cw = containerRect.width || containerEl.clientWidth || 800;
    const ch = containerRect.height || containerEl.clientHeight || 600;

    if (!imageWidth || !imageHeight) {
      return { x: cw / 2, y: ch / 2 };
    }

    let renderW = cw;
    let renderH = ch;
    let offsetX = 0;
    let offsetY = 0;

    if (videoEl) {
      const videoRect = videoEl.getBoundingClientRect();
      const vw = videoRect.width || cw;
      const vh = videoRect.height || ch;
      const vLeft = videoRect.left - containerRect.left;
      const vTop = videoRect.top - containerRect.top;

      const videoAspect = imageWidth / imageHeight;
      const boxAspect = vw / vh;

      if (boxAspect > videoAspect) {
        renderH = vh;
        renderW = vh * videoAspect;
        offsetX = vLeft + (vw - renderW) / 2;
        offsetY = vTop;
      } else {
        renderW = vw;
        renderH = vw / videoAspect;
        offsetX = vLeft;
        offsetY = vTop + (vh - renderH) / 2;
      }
    }

    const clampedX = Math.max(0, Math.min(imageX, imageWidth));
    const clampedY = Math.max(0, Math.min(imageY, imageHeight));

    return {
      x: offsetX + (clampedX / imageWidth) * renderW,
      y: offsetY + (clampedY / imageHeight) * renderH,
    };
  }

  /**
   * Animates the glowing cursor along a quadratic Bézier arc to (x, y),
   * rotates along the curve tangent, pulses scale at the apex, then displays
   * a spotlight ring and character-streamed callout bubble.
   */
  public pointTo(target: PointerTarget, holdMs: number = 3500): void {
    if (!this.layerEl || !this.cursorEl) return;
    this.clear();

    const cw = this.container?.clientWidth || 800;
    const ch = this.container?.clientHeight || 600;

    const clampedTarget = {
      x: Math.max(20, Math.min(target.x, cw - 20)),
      y: Math.max(20, Math.min(target.y, ch - 20)),
    };

    // Offset resting cursor slightly beside the target (Clicky's +8px, +12px)
    const destination = {
      x: Math.max(20, Math.min(clampedTarget.x + 8, cw - 24)),
      y: Math.max(20, Math.min(clampedTarget.y + 12, ch - 24)),
    };

    const start = { ...this.currentPos };
    const dx = destination.x - start.x;
    const dy = destination.y - start.y;
    const distance = Math.hypot(dx, dy);

    // Clamped 0.45s - 1.1s flight duration
    const durationMs = Math.min(Math.max((distance / 800) * 1000, 450), 1100);
    const arcHeight = Math.min(distance * 0.2, 80);
    const control = {
      x: (start.x + destination.x) / 2,
      y: (start.y + destination.y) / 2 - arcHeight,
    };

    this.layerEl.classList.add('active');
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const linearProgress = Math.min(1, elapsed / durationMs);

      if (linearProgress >= 1) {
        this.currentPos = { ...destination };
        this.applyCursorTransform(destination.x, destination.y, -35, 1.0);
        this.animFrameId = null;
        this.onArrived(clampedTarget, destination, target.label, holdMs);
        return;
      }

      // Hermite smoothstep: 3p² - 2p³
      const t = linearProgress * linearProgress * (3 - 2 * linearProgress);
      const oneMinusT = 1 - t;

      const bx =
        oneMinusT * oneMinusT * start.x +
        2 * oneMinusT * t * control.x +
        t * t * destination.x;
      const by =
        oneMinusT * oneMinusT * start.y +
        2 * oneMinusT * t * control.y +
        t * t * destination.y;

      const tx = 2 * oneMinusT * (control.x - start.x) + 2 * t * (destination.x - control.x);
      const ty = 2 * oneMinusT * (control.y - start.y) + 2 * t * (destination.y - control.y);
      const rotationDeg = Math.atan2(ty, tx) * (180 / Math.PI) + 90;
      const scale = 1.0 + Math.sin(linearProgress * Math.PI) * 0.3;

      this.currentPos = { x: bx, y: by };
      this.applyCursorTransform(bx, by, rotationDeg, scale);
      this.animFrameId = requestAnimationFrame(step);
    };

    this.animFrameId = requestAnimationFrame(step);
  }

  private applyCursorTransform(x: number, y: number, rotationDeg: number, scale: number): void {
    if (!this.cursorEl) return;
    this.cursorEl.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${rotationDeg}deg) scale(${scale})`;
  }

  private onArrived(
    ringPos: { x: number; y: number },
    cursorPos: { x: number; y: number },
    label: string | undefined,
    holdMs: number
  ): void {
    if (this.ringEl) {
      this.ringEl.style.transform = `translate(${ringPos.x}px, ${ringPos.y}px) translate(-50%, -50%)`;
      this.ringEl.classList.add('visible');
    }

    const phrase =
      label?.trim() ||
      DEFAULT_POINTER_PHRASES[Math.floor(Math.random() * DEFAULT_POINTER_PHRASES.length)];

    if (this.bubbleEl) {
      const cw = this.container?.clientWidth || 800;
      const bubbleX = Math.min(cursorPos.x + 14, Math.max(16, cw - 180));
      const bubbleY = cursorPos.y + 16;
      this.bubbleEl.style.transform = `translate(${bubbleX}px, ${bubbleY}px)`;
      this.bubbleEl.textContent = '';
      this.bubbleEl.classList.add('visible');

      let idx = 0;
      const streamNext = () => {
        if (!this.bubbleEl || idx >= phrase.length) {
          this.streamTimerId = null;
          this.scheduleFadeOut(holdMs);
          return;
        }
        this.bubbleEl.textContent += phrase[idx++];
        const delay = 25 + Math.random() * 25;
        this.streamTimerId = setTimeout(streamNext, delay);
      };
      streamNext();
    } else {
      this.scheduleFadeOut(holdMs);
    }
  }

  private scheduleFadeOut(holdMs: number): void {
    this.holdTimerId = setTimeout(() => {
      this.bubbleEl?.classList.remove('visible');
      this.ringEl?.classList.remove('visible');
      this.fadeTimerId = setTimeout(() => {
        this.layerEl?.classList.remove('active');
      }, 450);
    }, holdMs);
  }
}
