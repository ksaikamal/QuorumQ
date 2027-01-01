import type { RateLimitAlgorithm, TenantRateSnapshot } from './types.ts';

interface TenantBucketState {
  tenantId: string;
  tokens: number;
  lastRefillAt: number;
  windowTimestamps: number[];
  allowed: number;
  rejected: number;
  lastRequestAt: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterMs: number;
  remaining: number;
}

/**
 * Multi-tenant rate limiter supporting both:
 * 1) Token Bucket (O(1) time/memory, configurable burst capacity & refill rate)
 * 2) Sliding Window Log (exact rolling window count, zero boundary burst)
 */
export class MultiTenantRateLimiter {
  private buckets = new Map<string, TenantBucketState>();
  private algorithm: RateLimitAlgorithm;
  private capacity: number;
  private refillPerSec: number;
  private windowMs: number;

  constructor(opts: {
    algorithm: RateLimitAlgorithm;
    capacity: number;
    refillPerSec: number;
    windowMs: number;
  }) {
    this.algorithm = opts.algorithm;
    this.capacity = opts.capacity;
    this.refillPerSec = opts.refillPerSec;
    this.windowMs = opts.windowMs;
  }

  updateConfig(opts: {
    algorithm?: RateLimitAlgorithm;
    capacity?: number;
    refillPerSec?: number;
    windowMs?: number;
  }): void {
    if (opts.algorithm) this.algorithm = opts.algorithm;
    if (typeof opts.capacity === 'number') {
      this.capacity = Math.max(1, Math.min(200, opts.capacity));
      for (const state of this.buckets.values()) {
        state.tokens = Math.min(state.tokens, this.capacity);
      }
    }
    if (typeof opts.refillPerSec === 'number') {
      this.refillPerSec = Math.max(0.5, Math.min(100, opts.refillPerSec));
    }
    if (typeof opts.windowMs === 'number') {
      this.windowMs = Math.max(500, Math.min(60000, opts.windowMs));
    }
  }

  ensureTenant(tenantId: string, now = Date.now()): TenantBucketState {
    let state = this.buckets.get(tenantId);
    if (!state) {
      state = {
        tenantId,
        tokens: this.capacity,
        lastRefillAt: now,
        windowTimestamps: [],
        allowed: 0,
        rejected: 0,
        lastRequestAt: now,
      };
      this.buckets.set(tenantId, state);
    }
    return state;
  }

  consume(tenantId: string, now = Date.now()): RateLimitDecision {
    const state = this.ensureTenant(tenantId, now);
    state.lastRequestAt = now;

    // Keep both structures updated for clean comparison when switching modes
    this.refillTokens(state, now);
    this.pruneWindow(state, now);

    if (this.algorithm === 'token_bucket') {
      if (state.tokens >= 1) {
        state.tokens -= 1;
        state.windowTimestamps.push(now);
        state.allowed += 1;
        return {
          allowed: true,
          retryAfterMs: 0,
          remaining: Math.floor(state.tokens),
        };
      }
      state.rejected += 1;
      const deficit = 1 - state.tokens;
      return {
        allowed: false,
        retryAfterMs: Math.ceil((deficit / this.refillPerSec) * 1000),
        remaining: 0,
      };
    }

    // Sliding Window Log
    const maxPerWindow = Math.max(1, Math.round(this.capacity));
    if (state.windowTimestamps.length < maxPerWindow) {
      state.windowTimestamps.push(now);
      if (state.tokens >= 1) state.tokens -= 1;
      state.allowed += 1;
      return {
        allowed: true,
        retryAfterMs: 0,
        remaining: maxPerWindow - state.windowTimestamps.length,
      };
    }

    state.rejected += 1;
    const oldest = state.windowTimestamps[0] ?? now;
    const retryAfterMs = Math.max(50, this.windowMs - (now - oldest));
    return {
      allowed: false,
      retryAfterMs,
      remaining: 0,
    };
  }

  reset(): void {
    this.buckets.clear();
  }

  getSnapshots(now = Date.now()): TenantRateSnapshot[] {
    const list: TenantRateSnapshot[] = [];
    for (const state of this.buckets.values()) {
      this.refillTokens(state, now);
      this.pruneWindow(state, now);
      list.push({
        tenantId: state.tenantId,
        algorithm: this.algorithm,
        allowed: state.allowed,
        rejected: state.rejected,
        capacity: this.capacity,
        refillPerSec: this.refillPerSec,
        availableTokens: Number(state.tokens.toFixed(2)),
        windowCount: state.windowTimestamps.length,
        windowMs: this.windowMs,
        lastRequestAt: state.lastRequestAt,
      });
    }
    return list.sort((a, b) => b.allowed + b.rejected - (a.allowed + a.rejected));
  }

  private refillTokens(state: TenantBucketState, now: number): void {
    const elapsedSec = Math.max(0, (now - state.lastRefillAt) / 1000);
    if (elapsedSec > 0) {
      state.tokens = Math.min(this.capacity, state.tokens + elapsedSec * this.refillPerSec);
      state.lastRefillAt = now;
    }
  }

  private pruneWindow(state: TenantBucketState, now: number): void {
    const cutoff = now - this.windowMs;
    while (state.windowTimestamps.length > 0 && state.windowTimestamps[0] <= cutoff) {
      state.windowTimestamps.shift();
    }
  }
}
