/**
 * VideoSceneRenderer — Flick / Latted-Style AI Educational Video Player
 *
 * Replaces the legacy stick/box drawing system on the Blackboard canvas with
 * real generative/stock video clips, Ken Burns animated real photography,
 * and kinetic educational caption/formula overlays synchronized to Neural TTS.
 */

import { BlackboardStep } from '../types';
import { StreamClient } from './StreamClient';

interface CachedSceneMedia {
  status: 'loading' | 'ready' | 'none';
  mediaType: 'video' | 'image' | 'none';
  videoEl?: HTMLVideoElement;
  imageEl?: HTMLImageElement;
}

export class VideoSceneRenderer {
  private cache = new Map<string, CachedSceneMedia>();

  public preloadSteps(steps: BlackboardStep[], onReady?: () => void): void {
    for (const step of steps) {
      const key = this.getKey(step);
      if (this.cache.has(key)) continue;

      if (step.mediaUrl && (step.mediaType === 'video' || step.mediaType === 'image')) {
        this.loadMediaUrl(key, step.mediaType, step.mediaUrl, onReady);
        continue;
      }

      const query = (step.videoQuery || step.title || '').trim();
      if (!query) {
        this.cache.set(key, { status: 'none', mediaType: 'none' });
        continue;
      }

      this.cache.set(key, { status: 'loading', mediaType: 'none' });
      void StreamClient.getInstance()
        .generateSceneMedia(query, step.visualPrompt)
        .then((res) => {
          if (res.mediaType === 'video' || res.mediaType === 'image') {
            step.mediaType = res.mediaType;
            step.mediaUrl = res.url;
            this.loadMediaUrl(key, res.mediaType, res.url, onReady);
          } else {
            this.cache.set(key, { status: 'none', mediaType: 'none' });
            onReady?.();
          }
        })
        .catch(() => {
          this.cache.set(key, { status: 'none', mediaType: 'none' });
        });
    }
  }

  private getKey(step: BlackboardStep): string {
    return `${step.step}::${step.videoQuery || step.title || ''}`;
  }

  private loadMediaUrl(
    key: string,
    mediaType: 'video' | 'image',
    url: string,
    onReady?: () => void
  ): void {
    if (typeof document === 'undefined') return;

    if (mediaType === 'video') {
      const video = document.createElement('video');
      video.crossOrigin = 'anonymous';
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.autoplay = true;
      video.src = url;
      const entry: CachedSceneMedia = { status: 'loading', mediaType: 'video', videoEl: video };
      this.cache.set(key, entry);
      video.onloadeddata = () => {
        entry.status = 'ready';
        void video.play().catch(() => {});
        onReady?.();
      };
      video.onerror = () => {
        this.cache.set(key, { status: 'none', mediaType: 'none' });
      };
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    const entry: CachedSceneMedia = { status: 'loading', mediaType: 'image', imageEl: img };
    this.cache.set(key, entry);
    img.onload = () => {
      entry.status = 'ready';
      onReady?.();
    };
    img.onerror = () => {
      this.cache.set(key, { status: 'none', mediaType: 'none' });
    };
  }

  public renderFrame(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    step: BlackboardStep,
    stepIndex: number,
    totalSteps: number,
    elapsedSeconds: number
  ): void {
    ctx.save();
    ctx.clearRect(0, 0, width, height);

    const key = this.getKey(step);
    const media = this.cache.get(key);

    // 1. Background: Real Video Clip -> Ken Burns Photo -> Animated Gradient Backdrop
    if (media?.status === 'ready' && media.videoEl && media.videoEl.readyState >= 2) {
      if (media.videoEl.paused) {
        void media.videoEl.play().catch(() => {});
      }
      this.drawCoverMedia(ctx, media.videoEl, media.videoEl.videoWidth, media.videoEl.videoHeight, width, height, 1.0, 0, 0);
    } else if (media?.status === 'ready' && media.imageEl && media.imageEl.naturalWidth > 0) {
      // Smooth 60fps Ken Burns slow zoom + subtle drift
      const zoom = 1.02 + 0.08 * Math.sin(elapsedSeconds * 0.35) ** 2;
      const panX = Math.sin(elapsedSeconds * 0.25) * 14;
      const panY = Math.cos(elapsedSeconds * 0.2) * 8;
      this.drawCoverMedia(
        ctx,
        media.imageEl,
        media.imageEl.naturalWidth,
        media.imageEl.naturalHeight,
        width,
        height,
        zoom,
        panX,
        panY
      );
    } else {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#182221');
      grad.addColorStop(0.55, '#1f2b38');
      grad.addColorStop(1, '#271e38');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    // 2. Cinematic gradient scrim for crisp readable overlays
    const scrim = ctx.createLinearGradient(0, 0, 0, height);
    scrim.addColorStop(0, 'rgba(12, 14, 18, 0.55)');
    scrim.addColorStop(0.45, 'rgba(12, 14, 18, 0.22)');
    scrim.addColorStop(1, 'rgba(12, 14, 18, 0.78)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);

    // 3. Top Scene Pill ("Scene 1 of 4")
    const pillText = `Scene ${stepIndex + 1} of ${Math.max(1, totalSteps)}`;
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    const pillW = ctx.measureText(pillText).width + 26;
    ctx.fillStyle = 'rgba(234, 227, 247, 0.92)';
    this.roundRect(ctx, 28, 24, pillW, 30, 15);
    ctx.fill();
    ctx.fillStyle = '#3b2667';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, 41, 39);

    // 4. Lower-Third Title & Kinetic Highlight Card (Flick / Latted style)
    const cardTitle = step.title || `Scene ${stepIndex + 1}`;
    const highlight = step.captionHighlight?.trim();

    const bottomY = height - 42;
    if (highlight) {
      ctx.font = '700 22px Inter, system-ui, sans-serif';
      const hlW = Math.min(width - 64, ctx.measureText(highlight).width + 36);
      ctx.fillStyle = 'rgba(221, 239, 231, 0.95)';
      this.roundRect(ctx, 28, bottomY - 46, hlW, 40, 12);
      ctx.fill();
      ctx.fillStyle = '#14533c';
      ctx.fillText(highlight, 46, bottomY - 26, width - 100);
    }

    ctx.font = '700 28px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 10;
    const titleY = highlight ? bottomY - 72 : bottomY - 20;
    ctx.fillText(cardTitle, 28, titleY, width - 56);
    ctx.shadowBlur = 0;

    ctx.restore();
  }

  private drawCoverMedia(
    ctx: CanvasRenderingContext2D,
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    dstW: number,
    dstH: number,
    zoom: number,
    panX: number,
    panY: number
  ): void {
    if (!srcW || !srcH) return;
    const scale = Math.max(dstW / srcW, dstH / srcH) * zoom;
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const x = (dstW - drawW) / 2 + panX;
    const y = (dstH - drawH) / 2 + panY;
    ctx.drawImage(source, x, y, drawW, drawH);
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  public clear(): void {
    for (const entry of this.cache.values()) {
      if (entry.videoEl) {
        entry.videoEl.pause();
        entry.videoEl.src = '';
      }
    }
    this.cache.clear();
  }
}
