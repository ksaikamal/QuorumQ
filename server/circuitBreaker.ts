import type { CircuitSnapshot, CircuitState } from './types.ts';

interface OutcomeRecord {
  ok: boolean;
  ts: number;
}

/**
 * Finite State Machine Circuit Breaker:
 * CLOSED -> OPEN (when consecutiveFailures >= threshold)
 * OPEN -> HALF_OPEN (after cooldownMs elapses)
 * HALF_OPEN -> CLOSED (after halfOpenRequired consecutive probes succeed)
 * HALF_OPEN -> OPEN (on any probe failure)
 */
export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private failureThreshold: number;
  private cooldownMs: number;
  private halfOpenRequired: number;
  private halfOpenSuccesses = 0;
  private openedAt?: number;
  private totalTrips = 0;
  private outcomes: OutcomeRecord[] = [];
  private readonly rollingWindowMs = 30_000;

  constructor(opts: {
    failureThreshold: number;
    cooldownMs: number;
    halfOpenRequired: number;
  }) {
    this.failureThreshold = opts.failureThreshold;
    this.cooldownMs = opts.cooldownMs;
    this.halfOpenRequired = opts.halfOpenRequired;
  }

  updateConfig(opts: {
    failureThreshold?: number;
    cooldownMs?: number;
    halfOpenRequired?: number;
  }): void {
    if (typeof opts.failureThreshold === 'number') {
      this.failureThreshold = Math.max(2, Math.min(30, opts.failureThreshold));
    }
    if (typeof opts.cooldownMs === 'number') {
      this.cooldownMs = Math.max(1000, Math.min(30000, opts.cooldownMs));
    }
    if (typeof opts.halfOpenRequired === 'number') {
      this.halfOpenRequired = Math.max(1, Math.min(10, opts.halfOpenRequired));
    }
  }

  canExecute(now = Date.now()): { allowed: boolean; transitionedTo?: CircuitState } {
    if (this.state === 'CLOSED') {
      return { allowed: true };
    }
    if (this.state === 'OPEN') {
      if (this.openedAt && now - this.openedAt >= this.cooldownMs) {
        this.state = 'HALF_OPEN';
        this.halfOpenSuccesses = 0;
        return { allowed: true, transitionedTo: 'HALF_OPEN' };
      }
      return { allowed: false };
    }
    // HALF_OPEN permits probes
    return { allowed: true };
  }

  recordSuccess(now = Date.now()): CircuitState | undefined {
    this.pushOutcome(true, now);
    this.consecutiveFailures = 0;
    if (this.state === 'HALF_OPEN') {
      this.halfOpenSuccesses += 1;
      if (this.halfOpenSuccesses >= this.halfOpenRequired) {
        this.state = 'CLOSED';
        this.openedAt = undefined;
        this.halfOpenSuccesses = 0;
        return 'CLOSED';
      }
    }
    return undefined;
  }

  recordFailure(now = Date.now()): CircuitState | undefined {
    this.pushOutcome(false, now);
    this.consecutiveFailures += 1;

    if (this.state === 'HALF_OPEN') {
      this.trip(now);
      return 'OPEN';
    }

    if (this.state === 'CLOSED' && this.consecutiveFailures >= this.failureThreshold) {
      this.trip(now);
      return 'OPEN';
    }
    return undefined;
  }

  forceState(nextState: CircuitState, now = Date.now()): void {
    this.state = nextState;
    if (nextState === 'OPEN') {
      this.openedAt = now;
      this.halfOpenSuccesses = 0;
      this.totalTrips += 1;
    } else if (nextState === 'HALF_OPEN') {
      this.openedAt = now - this.cooldownMs;
      this.halfOpenSuccesses = 0;
    } else {
      this.openedAt = undefined;
      this.halfOpenSuccesses = 0;
      this.consecutiveFailures = 0;
    }
  }

  reset(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.halfOpenSuccesses = 0;
    this.openedAt = undefined;
    this.totalTrips = 0;
    this.outcomes = [];
  }

  getSnapshot(now = Date.now()): CircuitSnapshot {
    this.pruneOutcomes(now);
    const windowTotal = this.outcomes.length;
    const windowFailures = this.outcomes.filter((o) => !o.ok).length;
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      failureThreshold: this.failureThreshold,
      windowFailures,
      windowTotal,
      windowErrorRate: windowTotal > 0 ? windowFailures / windowTotal : 0,
      cooldownMs: this.cooldownMs,
      openedAt: this.openedAt,
      nextProbeAt:
        this.state === 'OPEN' && this.openedAt ? this.openedAt + this.cooldownMs : undefined,
      halfOpenSuccesses: this.halfOpenSuccesses,
      halfOpenRequired: this.halfOpenRequired,
      totalTrips: this.totalTrips,
    };
  }

  private trip(now: number): void {
    this.state = 'OPEN';
    this.openedAt = now;
    this.halfOpenSuccesses = 0;
    this.totalTrips += 1;
  }

  private pushOutcome(ok: boolean, now: number): void {
    this.outcomes.push({ ok, ts: now });
    this.pruneOutcomes(now);
  }

  private pruneOutcomes(now: number): void {
    const cutoff = now - this.rollingWindowMs;
    while (this.outcomes.length > 0 && this.outcomes[0].ts < cutoff) {
      this.outcomes.shift();
    }
  }
}
