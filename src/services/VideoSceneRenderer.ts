/**
 * VideoSceneRenderer — 3Blue1Brown-Style Animated Scene & Video Player
 *
 * Plays AI-generated / stock video clips when available, and otherwise renders
 * a crisp 60fps 3Blue1Brown-inspired animated stage driven by `visualProps`
 * (animated emoji object groups like 3 apples + 2 apples, sliced fraction
 * pizzas/pies, glowing geometric shapes, operators, and kinetic captions).
 */

import { BlackboardStep, VisualProp } from '../types';
import { StreamClient } from './StreamClient';

interface CachedSceneMedia {
  status: 'loading' | 'ready' | 'none';
  mediaType: 'video' | 'none';
  videoEl?: HTMLVideoElement;
}

const SHAPE_COLORS = ['#58c4dd', '#83c167', '#9a72ac', '#fc6255', '#f0ac5f'];

export class VideoSceneRenderer {
  private cache = new Map<string, CachedSceneMedia>();

  public preloadSteps(steps: BlackboardStep[], onReady?: () => void): void {
    for (const step of steps) {
      const key = this.getKey(step);
      if (this.cache.has(key)) continue;

      if (step.mediaUrl && step.mediaType === 'video') {
        this.loadVideoUrl(key, step.mediaUrl, onReady);
        continue;
      }

      const query = (step.videoQuery || '').trim();
      if (!query) {
        this.cache.set(key, { status: 'none', mediaType: 'none' });
        continue;
      }

      this.cache.set(key, { status: 'loading', mediaType: 'none' });
      void StreamClient.getInstance()
        .generateSceneMedia(query, step.visualPrompt)
        .then((res) => {
          if (res.mediaType === 'video' && res.url) {
            step.mediaType = 'video';
            step.mediaUrl = res.url;
            this.loadVideoUrl(key, res.url, onReady);
          } else {
            this.cache.set(key, { status: 'none', mediaType: 'none' });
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

  private loadVideoUrl(key: string, url: string, onReady?: () => void): void {
    if (typeof document === 'undefined') return;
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

    if (media?.status === 'ready' && media.videoEl && media.videoEl.readyState >= 2) {
      if (media.videoEl.paused) void media.videoEl.play().catch(() => {});
      this.drawCoverMedia(ctx, media.videoEl, media.videoEl.videoWidth, media.videoEl.videoHeight, width, height);
    } else {
      // 3Blue1Brown-inspired dark slate stage with subtle coordinate grid
      const grad = ctx.createRadialGradient(width * 0.5, height * 0.45, 40, width * 0.5, height * 0.5, width * 0.75);
      grad.addColorStop(0, '#16202a');
      grad.addColorStop(1, '#0d1218');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      this.drawSubtleGrid(ctx, width, height);

      // Render animated visualProps across the center stage
      const props =
        step.visualProps && step.visualProps.length > 0
          ? step.visualProps
          : this.inferPropsFromText(step);

      if (props.length > 0) {
        this.renderVisualProps(ctx, width, height, props, elapsedSeconds);
      }
    }

    // Subtle bottom scrim for kinetic title & formula card
    const scrim = ctx.createLinearGradient(0, height * 0.62, 0, height);
    scrim.addColorStop(0, 'rgba(13, 18, 24, 0)');
    scrim.addColorStop(1, 'rgba(13, 18, 24, 0.86)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, height * 0.62, width, height * 0.38);

    // Top Scene Pill ("Scene 1 of 4")
    const pillText = `Scene ${stepIndex + 1} of ${Math.max(1, totalSteps)}`;
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    const pillW = ctx.measureText(pillText).width + 26;
    ctx.fillStyle = 'rgba(234, 227, 247, 0.94)';
    this.roundRect(ctx, 28, 22, pillW, 30, 15);
    ctx.fill();
    ctx.fillStyle = '#3b2667';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(pillText, 41, 37);

    // Lower-Third Title & Kinetic Highlight Badge
    const cardTitle = step.title || `Scene ${stepIndex + 1}`;
    const highlight = step.captionHighlight?.trim();
    const bottomY = height - 34;

    if (highlight) {
      ctx.font = '700 20px Inter, system-ui, sans-serif';
      const hlW = Math.min(width - 64, ctx.measureText(highlight).width + 34);
      ctx.fillStyle = 'rgba(221, 239, 231, 0.96)';
      this.roundRect(ctx, 28, bottomY - 42, hlW, 38, 12);
      ctx.fill();
      ctx.fillStyle = '#14533c';
      ctx.fillText(highlight, 45, bottomY - 23, width - 96);
    }

    ctx.font = '700 26px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 8;
    const titleY = highlight ? bottomY - 66 : bottomY - 18;
    ctx.fillText(cardTitle, 28, titleY, width - 56);
    ctx.shadowBlur = 0;

    ctx.restore();
  }

  private drawSubtleGrid(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(88, 196, 221, 0.06)';
    ctx.lineWidth = 1;
    const step = 48;
    for (let x = step; x < width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = step; y < height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private renderVisualProps(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    props: VisualProp[],
    elapsedSeconds: number
  ): void {
    const centerY = height * 0.44;
    const count = props.length;
    const usableW = Math.min(width - 80, count * 175);
    const startX = (width - usableW) / 2;
    const slotW = usableW / count;

    props.forEach((prop, idx) => {
      const cx = startX + slotW * (idx + 0.5);
      const localT = Math.max(0, Math.min(1, (elapsedSeconds - idx * 0.25) / 0.45));
      const scale = this.easeOutBack(localT);
      const floatY = Math.sin(elapsedSeconds * 1.8 + idx * 0.9) * 5;

      ctx.save();
      ctx.translate(cx, centerY + floatY);
      ctx.scale(scale, scale);
      ctx.globalAlpha = Math.min(1, localT * 1.5);

      if (prop.kind === 'emoji') {
        this.drawEmojiGroup(ctx, prop.icon, Math.min(12, Math.max(1, prop.count ?? 1)), prop.label);
      } else if (prop.kind === 'fraction') {
        this.drawFractionPie(ctx, prop.numerator, prop.denominator, prop.label, SHAPE_COLORS[idx % SHAPE_COLORS.length]);
      } else if (prop.kind === 'shape') {
        this.drawAnimatedShape(
          ctx,
          prop.shape,
          prop.label,
          prop.color || SHAPE_COLORS[idx % SHAPE_COLORS.length],
          elapsedSeconds
        );
      } else if (prop.kind === 'operator') {
        ctx.font = '700 44px Inter, system-ui, sans-serif';
        ctx.fillStyle = '#f0ac5f';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(prop.symbol, 0, 0);
      } else if (prop.kind === 'badge') {
        ctx.font = '600 18px Inter, system-ui, sans-serif';
        const bw = Math.min(200, ctx.measureText(prop.text).width + 32);
        ctx.fillStyle = prop.color || 'rgba(88, 196, 221, 0.18)';
        ctx.strokeStyle = '#58c4dd';
        ctx.lineWidth = 2;
        this.roundRect(ctx, -bw / 2, -24, bw, 48, 14);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(prop.text, 0, 0, bw - 16);
      }

      ctx.restore();
    });
  }

  private drawEmojiGroup(ctx: CanvasRenderingContext2D, icon: string, count: number, label?: string): void {
    const cols = count <= 2 ? count : count <= 4 ? 2 : 3;
    const rows = Math.ceil(count / cols);
    const cell = count === 1 ? 68 : 42;
    ctx.font = `${count === 1 ? 64 : 36}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const x = (c - (cols - 1) / 2) * cell;
      const y = (r - (rows - 1) / 2) * cell - (label ? 12 : 0);
      ctx.fillText(icon, x, y);
    }

    if (label) {
      ctx.font = '600 15px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(label, 0, (rows * cell) / 2 + 12);
    }
  }

  private drawFractionPie(
    ctx: CanvasRenderingContext2D,
    num: number,
    den: number,
    label: string | undefined,
    color: string
  ): void {
    const safeDen = Math.max(1, Math.min(16, Math.round(den || 1)));
    const safeNum = Math.max(0, Math.min(safeDen, Math.round(num || 0)));
    const r = 56;

    for (let i = 0; i < safeDen; i++) {
      const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / safeDen;
      const a1 = -Math.PI / 2 + ((i + 1) * 2 * Math.PI) / safeDen;
      const isFilled = i < safeNum;

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, a0, a1);
      ctx.closePath();
      ctx.fillStyle = isFilled ? color : 'rgba(255, 255, 255, 0.08)';
      ctx.fill();
      ctx.strokeStyle = '#0d1218';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    const text = label || `${safeNum}/${safeDen}`;
    ctx.font = '700 17px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, r + 26);
  }

  private drawAnimatedShape(
    ctx: CanvasRenderingContext2D,
    shape: 'circle' | 'square' | 'rectangle' | 'triangle' | 'pentagon',
    label: string | undefined,
    color: string,
    elapsedSeconds: number
  ): void {
    const r = 50;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = `${color}28`;
    ctx.lineWidth = 3.5;

    if (shape === 'circle') {
      const pulse = 1 + 0.04 * Math.sin(elapsedSeconds * 2.5);
      ctx.beginPath();
      ctx.arc(0, -10, r * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (shape === 'square') {
      ctx.beginPath();
      ctx.rect(-46, -56, 92, 92);
      ctx.fill();
      ctx.stroke();
    } else if (shape === 'rectangle') {
      ctx.beginPath();
      ctx.rect(-62, -44, 124, 72);
      ctx.fill();
      ctx.stroke();
    } else if (shape === 'triangle') {
      ctx.beginPath();
      ctx.moveTo(0, -60);
      ctx.lineTo(54, 34);
      ctx.lineTo(-54, 34);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r - 10;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    if (label) {
      ctx.font = '600 16px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 0, 62);
    }
  }

  private inferPropsFromText(step: BlackboardStep): VisualProp[] {
    const text = `${step.title || ''} ${step.explanation || ''} ${step.captionHighlight || ''}`.toLowerCase();
    const inferred: VisualProp[] = [];

    if (/\bapple/.test(text)) inferred.push({ kind: 'emoji', icon: '🍎', count: 3, label: 'Apples' });
    if (/\bpizza/.test(text)) inferred.push({ kind: 'fraction', numerator: 1, denominator: 2, label: '1/2 Pizza' });
    if (/\bcircle\b/.test(text)) inferred.push({ kind: 'shape', shape: 'circle', label: 'Circle' });
    if (/\bsquare\b/.test(text)) inferred.push({ kind: 'shape', shape: 'square', label: 'Square' });
    if (/\brectangle\b/.test(text)) inferred.push({ kind: 'shape', shape: 'rectangle', label: 'Rectangle' });
    if (/\btriangle\b/.test(text)) inferred.push({ kind: 'shape', shape: 'triangle', label: 'Triangle' });
    if (/\bstar|planet|solar|sun\b/.test(text)) inferred.push({ kind: 'emoji', icon: '🪐', count: 1, label: 'Space' });

    const fracMatch = text.match(/\b(\d+)\s*\/\s*(\d+)\b/);
    if (fracMatch && !inferred.some((p) => p.kind === 'fraction')) {
      inferred.push({
        kind: 'fraction',
        numerator: Number(fracMatch[1]),
        denominator: Number(fracMatch[2]),
      });
    }

    return inferred.slice(0, 5);
  }

  private easeOutBack(t: number): number {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  private drawCoverMedia(
    ctx: CanvasRenderingContext2D,
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    dstW: number,
    dstH: number
  ): void {
    if (!srcW || !srcH) return;
    const scale = Math.max(dstW / srcW, dstH / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    ctx.drawImage(source, (dstW - drawW) / 2, (dstH - drawH) / 2, drawW, drawH);
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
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
