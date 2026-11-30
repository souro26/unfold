// Sliding-window rate limiter & per-session daily quota tracker.
// Note: In multi-instance serverless/edge deployments, back this interface with
// Upstash Redis or Vercel KV so counters are shared across isolates.

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  reason?: 'rate_limit' | 'daily_quota';
}

interface QuotaBucket {
  timestamps: number[];
  dailyCount: number;
  dailyResetAt: number;
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, QuotaBucket>();
  private readonly windowMs: number;
  private readonly maxPerWindow: number;
  private readonly maxPerDay: number;

  constructor(options?: { windowMs?: number; maxPerWindow?: number; maxPerDay?: number }) {
    this.windowMs = options?.windowMs ?? 60_000;
    this.maxPerWindow = options?.maxPerWindow ?? 15;
    this.maxPerDay = options?.maxPerDay ?? 100;
  }

  public check(key: string, now: number = Date.now()): RateLimitResult {
    const dayMs = 86_400_000;
    let bucket = this.buckets.get(key);

    if (!bucket) {
      bucket = { timestamps: [], dailyCount: 0, dailyResetAt: now + dayMs };
      this.buckets.set(key, bucket);
    }

    if (now >= bucket.dailyResetAt) {
      bucket.dailyCount = 0;
      bucket.dailyResetAt = now + dayMs;
    }

    // Prune timestamps outside sliding window
    const cutoff = now - this.windowMs;
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

    if (bucket.dailyCount >= this.maxPerDay) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.dailyResetAt - now) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
        reason: 'daily_quota',
      };
    }

    if (bucket.timestamps.length >= this.maxPerWindow) {
      const oldest = bucket.timestamps[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
        reason: 'rate_limit',
      };
    }

    bucket.timestamps.push(now);
    bucket.dailyCount += 1;

    const remainingWindow = this.maxPerWindow - bucket.timestamps.length;
    const remainingDaily = this.maxPerDay - bucket.dailyCount;
    return {
      allowed: true,
      remaining: Math.min(remainingWindow, remainingDaily),
      retryAfterSeconds: 0,
    };
  }

  public clear(): void {
    this.buckets.clear();
  }
}
