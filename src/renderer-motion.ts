// src/renderer-motion.ts - Clean, high-production Vector Motion Animation Engine (YouTube Explainer / 3Blue1Brown style)
import { BlackboardStep, DrawingElement } from './types';
import { PluginManager } from './services/PluginManager';
import { latexToReadable } from './utils/mathFormat';

/**
 * CSP-safe recursive-descent math expression evaluator (supports +, -, *, /, ^,
 * parentheses, x, t, pi, e, sin, cos, tan, sqrt, abs, exp, ln, log).
 */
export function safeEvalMathExpr(expr: string, xValue: number): number {
  const s = expr.replace(/\s+/g, '');
  let pos = 0;

  const parseExpr = (): number => {
    let left = parseTerm();
    while (pos < s.length && (s[pos] === '+' || s[pos] === '-')) {
      const op = s[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (pos < s.length && (s[pos] === '*' || s[pos] === '/')) {
      const op = s[pos++];
      const right = parsePower();
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (pos < s.length && s[pos] === '^') {
      pos++;
      return Math.pow(base, parsePower());
    }
    return base;
  };

  const parseUnary = (): number => {
    if (s[pos] === '-') {
      pos++;
      return -parseUnary();
    }
    if (s[pos] === '+') {
      pos++;
      return parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    if (s[pos] === '(') {
      pos++;
      const val = parseExpr();
      if (s[pos] === ')') pos++;
      return val;
    }

    const numMatch = s.slice(pos).match(/^(?:\d+\.?\d*|\.\d+)/);
    if (numMatch) {
      pos += numMatch[0].length;
      return parseFloat(numMatch[0]);
    }

    const idMatch = s.slice(pos).match(/^[a-zA-Z_]+/);
    if (idMatch) {
      const name = idMatch[0].toLowerCase();
      pos += name.length;
      if (name === 'x' || name === 't') return xValue;
      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;
      if (s[pos] === '(') {
        pos++;
        const arg = parseExpr();
        if (s[pos] === ')') pos++;
        switch (name) {
          case 'sin': return Math.sin(arg);
          case 'cos': return Math.cos(arg);
          case 'tan': return Math.tan(arg);
          case 'sqrt': return Math.sqrt(arg);
          case 'abs': return Math.abs(arg);
          case 'exp': return Math.exp(arg);
          case 'ln':
          case 'log': return Math.log(arg);
          default: return NaN;
        }
      }
    }

    return NaN;
  };

  const res = parseExpr();
  return pos === s.length ? res : NaN;
}

export interface MotionRendererOptions {
  showGrid?: boolean;
  glowEffects?: boolean;
}

export class MotionVectorRenderer {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private animationId: number | null = null;
  private showGrid: boolean = true;
  private glowEffects: boolean = true;
  public onRenderError: ((err: any) => void) | null = null;

  constructor(options?: MotionRendererOptions) {
    if (options?.showGrid !== undefined) this.showGrid = options.showGrid;
    if (options?.glowEffects !== undefined) this.glowEffects = options.glowEffects;
  }

  public isAvailable(): boolean {
    return !!(this.canvas && this.ctx);
  }

  public attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    if (canvas && typeof canvas.getContext === 'function') {
      try {
        this.ctx = canvas.getContext('2d');
      } catch (err) {
        console.warn('MotionVectorRenderer: Failed to get 2d context:', err);
      }
    }
  }

  public resize(): void {
    // Canvas dimensions updated by parent view
  }

  public stopAnimation(): void {
    if (this.animationId !== null) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  public calculateAutoFit(
    step: BlackboardStep,
    width: number,
    height: number
  ): { scale: number; transX: number; transY: number } {
    const elements = step.elements || [];
    if (elements.length === 0) {
      return { scale: 1.0, transX: 0, transY: 0 };
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const el of elements) {
      if (el.start) {
        const r = el.radius || (el.width ? el.width / 2 : 0);
        const w = el.width || (el.end ? Math.abs(el.end.x - el.start.x) : 0);
        const h = el.height || (el.end ? Math.abs(el.end.y - el.start.y) : 0);
        minX = Math.min(minX, el.start.x - r);
        maxX = Math.max(maxX, el.start.x + r + w);
        minY = Math.min(minY, el.start.y - r);
        maxY = Math.max(maxY, el.start.y + r + h);
      }
      if (el.end) {
        minX = Math.min(minX, el.end.x);
        maxX = Math.max(maxX, el.end.x);
        minY = Math.min(minY, el.end.y);
        maxY = Math.max(maxY, el.end.y);
      }
    }

    if (!isFinite(minX) || !isFinite(maxX) || minX >= maxX) {
      minX = 80;
      maxX = 820;
    }
    if (!isFinite(minY) || !isFinite(maxY) || minY >= maxY) {
      minY = 50;
      maxY = 510;
    }

    const boundsW = Math.max(320, maxX - minX);
    const boundsH = Math.max(220, maxY - minY);
    const boundsCenterX = (minX + maxX) / 2;
    const boundsCenterY = (minY + maxY) / 2;

    const paddingX = 80;
    const paddingTop = 75;
    const paddingBottom = 85;
    const availW = Math.max(200, width - paddingX * 2);
    const availH = Math.max(200, height - (paddingTop + paddingBottom));

    let scale = Math.min(availW / boundsW, availH / boundsH);
    scale = Math.max(0.75, Math.min(2.6, scale));

    const targetCenterX = width / 2;
    const targetCenterY = paddingTop + availH / 2;

    const transX = targetCenterX - boundsCenterX * scale;
    const transY = targetCenterY - boundsCenterY * scale;

    return { scale, transX, transY };
  }

  public renderStep(
    step: BlackboardStep,
    viewport?: { zoom: number; rotation: number; panX: number; panY: number },
    precomputedFit?: { scale: number; transX: number; transY: number },
    animationProgress: number = 1.0,
    elapsedSec: number = 0
  ): boolean {
    if (!this.canvas || !this.ctx) return false;
    const ctx = this.ctx;
    const width = this.canvas.width;
    const height = this.canvas.height;

    try {
      ctx.save();
      ctx.clearRect(0, 0, width, height);

      // 1. YouTube Studio Slate Background with radial depth vignette
      this.drawStudioBackground(ctx, width, height);

      // 2. Subtle Coordinate Grid
      if (this.showGrid) {
        this.drawStudioGrid(ctx, width, height);
      }

      // 3. Auto-fit centering and scale
      const fit = precomputedFit || this.calculateAutoFit(step, width, height);

      // Viewport transformations (zoom, pan, rotation) + Manim Camera keyframe
      if (viewport) {
        ctx.translate(width / 2 + viewport.panX, height / 2 + viewport.panY);
        if (viewport.rotation !== 0) ctx.rotate((viewport.rotation * Math.PI) / 180);
        if (viewport.zoom !== 1) ctx.scale(viewport.zoom, viewport.zoom);
        ctx.translate(-width / 2, -height / 2);
      }

      if (step.camera && (step.camera.zoom || step.camera.focus)) {
        const camZoom = 1 + ((step.camera.zoom ?? 1) - 1) * animationProgress;
        const fx = (step.camera.focus?.x ?? 450) * fit.scale + fit.transX;
        const fy = (step.camera.focus?.y ?? 280) * fit.scale + fit.transY;
        ctx.translate(width / 2, height / 2);
        ctx.scale(camZoom, camZoom);
        ctx.translate(-fx, -fy);
      } else {
        ctx.translate(fit.transX, fit.transY);
        ctx.scale(fit.scale, fit.scale);
      }

      if (step.camera && (step.camera.zoom || step.camera.focus)) {
        ctx.translate(fit.transX, fit.transY);
        ctx.scale(fit.scale, fit.scale);
      }

      // 4. Render elements with animated motion progress + continuous 60fps keyframes
      const elements = step.elements || [];
      const totalElements = elements.length;

      for (let i = 0; i < totalElements; i++) {
        const baseEl = elements[i];
        const el = elapsedSec > 0 ? this.applyTimeAnimation(baseEl, elapsedSec) : baseEl;
        // Stagger element animation so base elements draw first, then arrows, then labels
        const elemStartProgress = totalElements > 1 ? (i / totalElements) * 0.45 : 0;
        const elemDurationFraction = totalElements > 1 ? (1.0 - elemStartProgress) : 1.0;
        const rawElemProgress = Math.max(0, Math.min(1.0, (animationProgress - elemStartProgress) / elemDurationFraction));
        // Smooth cubic-out easing
        const elemProgress = 1 - Math.pow(1 - rawElemProgress, 3);

        if (elemProgress > 0) {
          this.drawMotionElement(ctx, el, elemProgress, elapsedSec);
        }
      }

      ctx.restore();
      return true;
    } catch (err) {
      console.warn('MotionVectorRenderer: Render failed:', err);
      try { ctx.restore(); } catch {}
      return false;
    }
  }

  public renderFrameAtTime(
    step: BlackboardStep,
    elapsedSec: number,
    viewport?: { zoom: number; rotation: number; panX: number; panY: number },
    drawProgress: number = 1.0
  ): boolean {
    return this.renderStep(step, viewport, undefined, drawProgress, elapsedSec);
  }

  public applyTimeAnimation(el: DrawingElement, elapsedSec: number): DrawingElement {
    const anim = el.animate;
    if (!anim) return el;
    const speed = anim.speed ?? 1.2;
    const t = elapsedSec * speed;

    if (anim.motion === 'pulse' || anim.motion === 'scalePulse') {
      const factor = 1 + 0.14 * Math.sin(t * 2.2);
      return {
        ...el,
        strokeWidth: (el.strokeWidth || 2) * (1 + 0.25 * Math.sin(t * 2.2)),
        radius: el.radius ? el.radius * factor : el.radius,
      };
    }

    if (anim.motion === 'float') {
      const dy = 6 * Math.sin(t * 1.6);
      return {
        ...el,
        start: el.start ? { ...el.start, y: el.start.y + dy } : el.start,
        end: el.end ? { ...el.end, y: el.end.y + dy } : el.end,
      };
    }

    if (anim.motion === 'slide') {
      const wave = 0.5 * (1 - Math.cos(t * 1.4));
      const ox = (anim.dx ?? 0) * wave;
      const oy = (anim.dy ?? 0) * wave;
      return {
        ...el,
        start: el.start ? { ...el.start, x: el.start.x + ox, y: el.start.y + oy } : el.start,
        end: el.end ? { ...el.end, x: el.end.x + ox, y: el.end.y + oy } : el.end,
      };
    }

    if (anim.motion === 'orbit' && el.start) {
      const cx = anim.orbitCenter?.x ?? 450;
      const cy = anim.orbitCenter?.y ?? 280;
      const r = anim.orbitRadius ?? Math.hypot(el.start.x - cx, el.start.y - cy);
      const baseAngle = Math.atan2(el.start.y - cy, el.start.x - cx);
      const nextAngle = baseAngle + t * 0.85;
      const nx = cx + r * Math.cos(nextAngle);
      const ny = cy + r * Math.sin(nextAngle);
      const dx = nx - el.start.x;
      const dy = ny - el.start.y;
      return {
        ...el,
        start: { ...el.start, x: nx, y: ny },
        end: el.end ? { ...el.end, x: el.end.x + dx, y: el.end.y + dy } : el.end,
      };
    }

    if (anim.motion === 'rotate' && el.start && el.end) {
      const maxRad = ((anim.angleDeg ?? 35) * Math.PI) / 180;
      const delta = maxRad * Math.sin(t * 1.1);
      const vx = el.end.x - el.start.x;
      const vy = el.end.y - el.start.y;
      const cos = Math.cos(delta);
      const sin = Math.sin(delta);
      return {
        ...el,
        end: {
          ...el.end,
          x: el.start.x + vx * cos - vy * sin,
          y: el.start.y + vx * sin + vy * cos,
        },
      };
    }

    return el;
  }

  public animateStep(
    step: BlackboardStep,
    durationMs: number = 650,
    viewport?: { zoom: number; rotation: number; panX: number; panY: number }
  ): void {
    this.stopAnimation();

    if (!this.canvas || !this.ctx) return;
    const elements = step.elements || [];
    if (elements.length === 0) {
      this.renderStep(step, viewport);
      return;
    }

    const fit = this.calculateAutoFit(step, this.canvas.width, this.canvas.height);
    const startTime = performance.now();

    const frame = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1.0, elapsed / durationMs);

      this.renderStep(step, viewport, fit, progress);

      if (progress < 1.0) {
        this.animationId = requestAnimationFrame(frame);
      } else {
        this.animationId = null;
      }
    };

    this.animationId = requestAnimationFrame(frame);
  }

  private drawMotionElement(
    ctx: CanvasRenderingContext2D,
    el: DrawingElement,
    progress: number,
    elapsedSec: number = 0
  ): void {
    ctx.save();
    ctx.globalAlpha = Math.min(1.0, progress * 1.25);

    const color = el.color || '#00f0ff';
    const strokeWidth = el.strokeWidth || 2.5;

    // Optional glow effect for active/accented figures
    if (this.glowEffects && !color.startsWith('rgba(255,255,255,0.')) {
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
    } else {
      ctx.shadowBlur = 0;
    }

    ctx.strokeStyle = color;
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    switch (el.type) {
      case 'rect': {
        const x = el.start?.x ?? 100;
        const y = el.start?.y ?? 100;
        const w = el.width ?? (el.end ? Math.abs(el.end.x - x) : 180);
        const h = el.height ?? (el.end ? Math.abs(el.end.y - y) : 80);
        const radius = 10;

        // Card scale pop-in
        const scale = 0.92 + 0.08 * progress;
        const cx = x + w / 2;
        const cy = y + h / 2;

        ctx.translate(cx, cy);
        ctx.scale(scale, scale);
        ctx.translate(-cx, -cy);

        // Glassmorphic translucent background fill
        ctx.fillStyle = el.fill || 'rgba(15, 23, 42, 0.75)';
        this.drawRoundedRectPath(ctx, x, y, w, h, radius);
        ctx.fill();

        // Stroke border with subtle gradient/glow
        ctx.strokeStyle = color;
        ctx.stroke();

        if (el.text) {
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#ffffff';
          ctx.font = '600 14px "Inter", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const maxTextWidth = Math.max(40, w - 24);
          const words = el.text.split(/\s+/);
          const lines: string[] = [];
          let currentLine = '';
          for (const word of words) {
            const testLine = currentLine ? `${currentLine} ${word}` : word;
            if (ctx.measureText(testLine).width <= maxTextWidth) {
              currentLine = testLine;
            } else {
              if (currentLine) lines.push(currentLine);
              currentLine = word;
            }
          }
          if (currentLine) lines.push(currentLine);

          const lineHeight = 18;
          const startY = cy - ((lines.length - 1) * lineHeight) / 2;
          lines.forEach((line, i) => {
            ctx.fillText(line, cx, startY + i * lineHeight, maxTextWidth);
          });
        }
        break;
      }

      case 'circle': {
        const x = el.start?.x ?? 200;
        const y = el.start?.y ?? 200;
        const radius = el.radius ?? 50;

        // Animated circular sweep: angle from -PI/2 up to -PI/2 + 2*PI*progress
        const startAngle = -Math.PI / 2;
        const endAngle = startAngle + Math.PI * 2 * progress;

        if (el.fill || progress >= 0.7) {
          ctx.save();
          ctx.shadowBlur = 0;
          ctx.fillStyle = el.fill || 'rgba(0, 240, 255, 0.08)';
          ctx.globalAlpha = Math.min(1.0, progress * 0.7);
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        ctx.beginPath();
        ctx.arc(x, y, radius, startAngle, endAngle);
        ctx.stroke();

        if (el.text && progress >= 0.5) {
          ctx.save();
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#f8fafc';
          ctx.font = '600 14px "Inter", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(el.text, x, y);
          ctx.restore();
        }
        break;
      }

      case 'line': {
        if (!el.start || !el.end) break;
        const currentEndX = el.start.x + (el.end.x - el.start.x) * progress;
        const currentEndY = el.start.y + (el.end.y - el.start.y) * progress;

        ctx.beginPath();
        ctx.moveTo(el.start.x, el.start.y);
        ctx.lineTo(currentEndX, currentEndY);
        ctx.stroke();

        if (el.text && progress >= 0.6) {
          ctx.save();
          ctx.shadowBlur = 0;
          ctx.fillStyle = color;
          ctx.font = '500 13px "Inter", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          const midX = (el.start.x + el.end.x) / 2;
          const midY = (el.start.y + el.end.y) / 2 - 6;
          ctx.fillText(el.text, midX, midY);
          ctx.restore();
        }
        break;
      }

      case 'arrow': {
        if (!el.start || !el.end) break;
        const currentEndX = el.start.x + (el.end.x - el.start.x) * progress;
        const currentEndY = el.start.y + (el.end.y - el.start.y) * progress;

        ctx.beginPath();
        ctx.moveTo(el.start.x, el.start.y);
        ctx.lineTo(currentEndX, currentEndY);
        ctx.stroke();

        // Arrowhead emerges as the line reaches destination
        if (progress > 0.85) {
          const arrowProgress = (progress - 0.85) / 0.15;
          const angle = Math.atan2(el.end.y - el.start.y, el.end.x - el.start.x);
          const headLen = 14 * arrowProgress;
          ctx.beginPath();
          ctx.moveTo(currentEndX, currentEndY);
          ctx.lineTo(
            currentEndX - headLen * Math.cos(angle - Math.PI / 6),
            currentEndY - headLen * Math.sin(angle - Math.PI / 6)
          );
          ctx.moveTo(currentEndX, currentEndY);
          ctx.lineTo(
            currentEndX - headLen * Math.cos(angle + Math.PI / 6),
            currentEndY - headLen * Math.sin(angle + Math.PI / 6)
          );
          ctx.stroke();
        }

        if (el.text && progress >= 0.65) {
          ctx.save();
          ctx.shadowBlur = 0;
          ctx.fillStyle = color;
          ctx.font = '600 13px "Inter", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          const midX = (el.start.x + el.end.x) / 2;
          const midY = (el.start.y + el.end.y) / 2 - 8;
          ctx.fillText(el.text, midX, midY);
          ctx.restore();
        }
        break;
      }

      case 'path': {
        const pathData = el.d || (el as any).path;
        if (!pathData) break;
        try {
          const p2d = new Path2D(pathData);
          if (el.fill) {
            ctx.save();
            ctx.fillStyle = el.fill;
            ctx.globalAlpha = 0.8 * progress;
            ctx.fill(p2d);
            ctx.restore();
          }
          ctx.stroke(p2d);
        } catch {
          // If Path2D parse fails, fallback safely
        }
        break;
      }

      case 'text': {
        if (!el.start || !el.text) break;
        ctx.save();
        ctx.shadowBlur = 0;
        ctx.fillStyle = color;
        ctx.font = '600 15px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(latexToReadable(el.text), el.start.x, el.start.y);
        ctx.restore();
        break;
      }

      case 'axes': {
        this.drawAxesElement(ctx, el, color, progress);
        break;
      }

      case 'plot': {
        this.drawPlotElement(ctx, el, color, strokeWidth, progress, elapsedSec);
        break;
      }

      case 'morph': {
        this.drawMorphElement(ctx, el, color, strokeWidth, elapsedSec);
        break;
      }

      default: {
        PluginManager.getInstance().renderCustomElement(ctx, el);
        break;
      }
    }

    ctx.restore();
  }

  private drawAxesElement(
    ctx: CanvasRenderingContext2D,
    el: DrawingElement,
    color: string,
    progress: number
  ): void {
    const cx = el.start?.x ?? 450;
    const cy = el.start?.y ?? 280;
    const w = el.width ?? 520;
    const h = el.height ?? 320;
    const xMin = el.xMin ?? -5;
    const xMax = el.xMax ?? 5;
    const yMin = el.yMin ?? -3;
    const yMax = el.yMax ?? 3;

    const halfW = (w / 2) * progress;
    const halfH = (h / 2) * progress;

    ctx.save();
    ctx.shadowBlur = 0;

    // Subtle NumberPlane gridlines
    ctx.strokeStyle = 'rgba(139, 233, 253, 0.12)';
    ctx.lineWidth = 1;
    const xSpan = Math.max(1, xMax - xMin);
    const ySpan = Math.max(1, yMax - yMin);
    for (let gx = Math.ceil(xMin); gx <= Math.floor(xMax); gx++) {
      const px = cx - w / 2 + ((gx - xMin) / xSpan) * w;
      ctx.beginPath();
      ctx.moveTo(px, cy - halfH);
      ctx.lineTo(px, cy + halfH);
      ctx.stroke();
    }
    for (let gy = Math.ceil(yMin); gy <= Math.floor(yMax); gy++) {
      const py = cy + h / 2 - ((gy - yMin) / ySpan) * h;
      ctx.beginPath();
      ctx.moveTo(cx - halfW, py);
      ctx.lineTo(cx + halfW, py);
      ctx.stroke();
    }

    // Main axes
    ctx.strokeStyle = color || 'rgba(248, 248, 242, 0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - halfW, cy);
    ctx.lineTo(cx + halfW, cy);
    ctx.moveTo(cx, cy + halfH);
    ctx.lineTo(cx, cy - halfH);
    ctx.stroke();

    if (el.showLabels !== false && progress > 0.7) {
      ctx.fillStyle = 'rgba(248, 248, 242, 0.65)';
      ctx.font = '11px "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('x', cx + w / 2 - 8, cy + 14);
      ctx.fillText('y', cx + 12, cy - h / 2 + 10);
    }
    ctx.restore();
  }

  private drawPlotElement(
    ctx: CanvasRenderingContext2D,
    el: DrawingElement,
    color: string,
    strokeWidth: number,
    progress: number,
    elapsedSec: number
  ): void {
    const expr = el.expr || 'x^2';
    const cx = el.start?.x ?? 450;
    const cy = el.start?.y ?? 280;
    const w = el.width ?? 520;
    const h = el.height ?? 320;
    const xMin = el.xMin ?? -4;
    const xMax = el.xMax ?? 4;
    const yMin = el.yMin ?? -3;
    const yMax = el.yMax ?? 5;

    const toScreenX = (x: number) => cx - w / 2 + ((x - xMin) / Math.max(0.001, xMax - xMin)) * w;
    const toScreenY = (y: number) => cy + h / 2 - ((y - yMin) / Math.max(0.001, yMax - yMin)) * h;

    const samples = 140;
    const maxSample = Math.max(2, Math.floor(samples * progress));

    // Optional Manim-style shaded area under curve (integrals)
    if (el.fillArea && progress > 0.2) {
      const a = el.fillArea.fromX ?? xMin * 0.6;
      const b = el.fillArea.toX ?? xMax * 0.6;
      const xStart = Math.min(a, b);
      const xEnd = xStart + (Math.max(a, b) - xStart) * Math.min(1, progress * 1.15);
      const areaSteps = 60;
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.fillStyle = el.fillArea.color || 'rgba(0, 240, 255, 0.18)';
      ctx.beginPath();
      ctx.moveTo(toScreenX(xStart), toScreenY(0));
      for (let i = 0; i <= areaSteps; i++) {
        const x = xStart + (i / areaSteps) * (xEnd - xStart);
        const y = safeEvalMathExpr(expr, x);
        if (Number.isFinite(y)) {
          ctx.lineTo(toScreenX(x), toScreenY(y));
        }
      }
      ctx.lineTo(toScreenX(xEnd), toScreenY(0));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = strokeWidth;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= maxSample; i++) {
      const x = xMin + (i / samples) * (xMax - xMin);
      const y = safeEvalMathExpr(expr, x);
      if (!Number.isFinite(y) || y < yMin - 4 || y > yMax + 4) {
        started = false;
        continue;
      }
      const sx = toScreenX(x);
      const sy = toScreenY(y);
      if (!started) {
        ctx.moveTo(sx, sy);
        started = true;
      } else {
        ctx.lineTo(sx, sy);
      }
    }
    ctx.stroke();

    // Manim ValueTracker + always_redraw live tangent sweep
    if (el.animateTangent && progress > 0.85) {
      const tMin = el.animateTangent.tMin ?? xMin * 0.7;
      const tMax = el.animateTangent.tMax ?? xMax * 0.7;
      const spd = el.animateTangent.speed ?? 0.9;
      const alpha = 0.5 * (1 - Math.cos(elapsedSec * spd));
      const tx = tMin + alpha * (tMax - tMin);
      const ty = safeEvalMathExpr(expr, tx);
      if (Number.isFinite(ty)) {
        const eps = 0.001;
        const slope = (safeEvalMathExpr(expr, tx + eps) - safeEvalMathExpr(expr, tx - eps)) / (2 * eps);
        const px = toScreenX(tx);
        const py = toScreenY(ty);

        // Tangent line segment
        const dxMath = (xMax - xMin) * 0.22;
        const x1 = tx - dxMath;
        const y1 = ty - slope * dxMath;
        const x2 = tx + dxMath;
        const y2 = ty + slope * dxMath;

        ctx.strokeStyle = '#ffb86c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(toScreenX(x1), toScreenY(y1));
        ctx.lineTo(toScreenX(x2), toScreenY(y2));
        ctx.stroke();

        // Moving glowing point P
        ctx.fillStyle = '#50fa7b';
        ctx.beginPath();
        ctx.arc(px, py, 6, 0, Math.PI * 2);
        ctx.fill();

        // Live slope readout
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#f8f8f2';
        ctx.font = '600 12px "Inter", system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(`x=${tx.toFixed(1)}, slope=${slope.toFixed(2)}`, px + 10, py - 12);
      }
    }

    ctx.restore();
  }

  private drawMorphElement(
    ctx: CanvasRenderingContext2D,
    el: DrawingElement,
    color: string,
    strokeWidth: number,
    elapsedSec: number
  ): void {
    const fromPts = el.fromPoints || [];
    const toPts = el.toPoints || [];
    const count = Math.min(fromPts.length, toPts.length);
    if (count < 2) return;

    const alpha = 0.5 * (1 - Math.cos(elapsedSec * (el.animate?.speed ?? 1.2)));
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = strokeWidth;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const x = fromPts[i].x + (toPts[i].x - fromPts[i].x) * alpha;
      const y = fromPts[i].y + (toPts[i].y - fromPts[i].y) * alpha;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawRoundedRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  private drawStudioBackground(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    // Elegant deep space / educational video slate gradient
    const bgGrad = ctx.createRadialGradient(
      width / 2,
      height / 2,
      60,
      width / 2,
      height / 2,
      width * 0.75
    );
    bgGrad.addColorStop(0, '#131826');
    bgGrad.addColorStop(0.65, '#0b0e17');
    bgGrad.addColorStop(1, '#06070a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
  }

  private drawStudioGrid(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    const step = 45;
    for (let x = 20; x < width; x += step) {
      for (let y = 20; y < height; y += step) {
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }
    ctx.restore();
  }
}
