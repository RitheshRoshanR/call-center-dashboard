export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

interface WindowBucket {
  count: number;
  resetAtMs: number;
}

/**
 * Lightweight fixed-window in-memory rate limiter with bounded bucket storage
 * to prevent memory growth under high-cardinality client IPs.
 */
export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, WindowBucket>();
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(windowMs: number, maxKeys = 10_000) {
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.sweepTimer = setInterval(() => this.sweepExpired(), Math.min(windowMs, 60_000));
    this.sweepTimer.unref();
  }

  consume(key: string, limit: number, nowMs = Date.now()): RateLimitDecision {
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAtMs <= nowMs) {
      if (this.buckets.size >= this.maxKeys && !this.buckets.has(key)) {
        this.sweepExpired(nowMs);
        if (this.buckets.size >= this.maxKeys) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== undefined) {
            this.buckets.delete(oldestKey);
          }
        }
      }
      bucket = { count: 0, resetAtMs: nowMs + this.windowMs };
      this.buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, limit - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAtMs - nowMs) / 1000));

    return {
      allowed: bucket.count <= limit,
      limit,
      remaining,
      resetSeconds,
    };
  }

  sweepExpired(nowMs = Date.now()): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAtMs <= nowMs) {
        this.buckets.delete(key);
      }
    }
  }

  close(): void {
    clearInterval(this.sweepTimer);
    this.buckets.clear();
  }
}
