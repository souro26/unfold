/**
 * ScreenChangeDetector & RepetitionFilter
 *
 * Adapted from Jasondaou1/AI-Tutor (`core/change_detector.py` & `core/repetition_filter.py`).
 * Classifies screen updates into 'none' | 'minor' | 'moderate' | 'major' using an
 * 8x8 grayscale average-hash + coarse pixel-difference ratio so Screen Teach mode
 * avoids redundant LLM calls on static screens while never stalling on minor updates.
 */

export type ChangeLevel = 'none' | 'minor' | 'moderate' | 'major';

export interface ChangeResult {
  level: ChangeLevel;
  diffRatio: number;
  hammingDistance: number;
}

export interface ChangeDetectorOptions {
  hashThreshold?: number;
  majorChangeRatio?: number;
  moderateChangeRatio?: number;
}

export class ScreenChangeDetector {
  private readonly hashThreshold: number;
  private readonly majorChangeRatio: number;
  private readonly moderateChangeRatio: number;
  private prevHash: boolean[] | null = null;
  private prevSmall: Float32Array | null = null;

  constructor(options: ChangeDetectorOptions = {}) {
    this.hashThreshold = options.hashThreshold ?? 6;
    this.majorChangeRatio = options.majorChangeRatio ?? 0.4;
    this.moderateChangeRatio = options.moderateChangeRatio ?? 0.02;
  }

  /**
   * Computes an 8x8 average-hash from an RGBA pixel buffer.
   */
  public computeAverageHash(rgba: Uint8ClampedArray, width: number, height: number, hashSize = 8): boolean[] {
    const gray = this.downsampleGrayscale(rgba, width, height, hashSize, hashSize);
    let sum = 0;
    for (let i = 0; i < gray.length; i++) {
      sum += gray[i];
    }
    const mean = gray.length > 0 ? sum / gray.length : 0;
    const hash: boolean[] = new Array(gray.length);
    for (let i = 0; i < gray.length; i++) {
      hash[i] = gray[i] > mean;
    }
    return hash;
  }

  /**
   * Evaluates how much a frame changed compared to the previous frame.
   */
  public evaluateRgba(rgba: Uint8ClampedArray, width: number, height: number): ChangeResult {
    const currentHash = this.computeAverageHash(rgba, width, height, 8);
    const small = this.downsampleGrayscale(rgba, width, height, 160, 90);

    if (!this.prevHash || !this.prevSmall) {
      this.prevHash = currentHash;
      this.prevSmall = small;
      return {
        level: 'major',
        diffRatio: 1.0,
        hammingDistance: currentHash.length,
      };
    }

    let distance = 0;
    for (let i = 0; i < currentHash.length; i++) {
      if (currentHash[i] !== this.prevHash[i]) {
        distance++;
      }
    }

    if (distance < this.hashThreshold) {
      // Refresh reference frame to prevent slow-scroll drift
      this.prevSmall = small;
      return {
        level: 'none',
        diffRatio: 0,
        hammingDistance: distance,
      };
    }

    let changed = 0;
    for (let i = 0; i < small.length; i++) {
      if (Math.abs(small[i] - this.prevSmall[i]) > 25) {
        changed++;
      }
    }
    const ratio = small.length > 0 ? changed / small.length : 0;

    this.prevHash = currentHash;
    this.prevSmall = small;

    if (ratio > this.majorChangeRatio) {
      return { level: 'major', diffRatio: ratio, hammingDistance: distance };
    }
    if (ratio > this.moderateChangeRatio) {
      return { level: 'moderate', diffRatio: ratio, hammingDistance: distance };
    }
    return { level: 'minor', diffRatio: ratio, hammingDistance: distance };
  }

  /**
   * Forces the next evaluation to register as a MAJOR change (e.g., on app/window switch).
   */
  public forceReset(): void {
    this.prevHash = null;
    this.prevSmall = null;
  }

  private downsampleGrayscale(
    rgba: Uint8ClampedArray,
    srcWidth: number,
    srcHeight: number,
    dstWidth: number,
    dstHeight: number
  ): Float32Array {
    const out = new Float32Array(dstWidth * dstHeight);
    if (srcWidth <= 0 || srcHeight <= 0) return out;

    for (let y = 0; y < dstHeight; y++) {
      const sy = Math.min(srcHeight - 1, Math.floor((y * srcHeight) / dstHeight));
      for (let x = 0; x < dstWidth; x++) {
        const sx = Math.min(srcWidth - 1, Math.floor((x * srcWidth) / dstWidth));
        const idx = (sy * srcWidth + sx) * 4;
        const r = rgba[idx] ?? 0;
        const g = rgba[idx + 1] ?? 0;
        const b = rgba[idx + 2] ?? 0;
        out[y * dstWidth + x] = 0.299 * r + 0.587 * g + 0.114 * b;
      }
    }
    return out;
  }
}

export class RepetitionFilter {
  private lastFingerprint: string | null = null;

  /**
   * Decides whether a screen update should trigger a new explanation.
   * When `skipDedup` is true (e.g. reusing cached OCR on a minor change),
   * allows the turn through without hash-matching against the previous turn.
   */
  public shouldExplain(options: {
    contentText: string;
    changeLevel: ChangeLevel;
    userRequested?: boolean;
    skipDedup?: boolean;
  }): { shouldExplain: boolean; isIncremental: boolean } {
    const { contentText, changeLevel, userRequested = false, skipDedup = false } = options;

    if (userRequested) {
      return { shouldExplain: true, isIncremental: false };
    }
    if (changeLevel === 'none') {
      return { shouldExplain: false, isIncremental: false };
    }
    if (skipDedup) {
      return { shouldExplain: true, isIncremental: true };
    }

    const fingerprint = this.fnv1aHash(contentText);
    if (fingerprint === this.lastFingerprint) {
      return { shouldExplain: false, isIncremental: false };
    }

    const isIncremental = changeLevel === 'minor' && this.lastFingerprint !== null;
    this.lastFingerprint = fingerprint;
    return { shouldExplain: true, isIncremental };
  }

  public reset(): void {
    this.lastFingerprint = null;
  }

  private fnv1aHash(text: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16);
  }
}
