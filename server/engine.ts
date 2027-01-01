import crypto from 'node:crypto';
import { CircuitBreaker } from './circuitBreaker.ts';
import { BinaryMinHeapQueue } from './priorityQueue.ts';
import { MultiTenantRateLimiter } from './rateLimiter.ts';
import type {
  BenchmarkRun,
  CircuitState,
  EngineConfig,
  EngineEvent,
  EngineSnapshot,
  JobPriority,
  JobRecord,
  RateLimitAlgorithm,
  TimeSeriesPoint,
  WorkerSnapshot,
} from './types.ts';

export interface EnqueueInput {
  tenantId: string;
  jobType: string;
  priority: JobPriority;
  payloadSummary?: string;
  idempotencyKey?: string;
  maxAttempts?: number;
  delayMs?: number;
}

export interface EnqueueResult {
  outcome: 'accepted' | 'deduplicated' | 'rate_limited';
  job?: JobRecord;
  retryAfterMs?: number;
  reason?: string;
}

export interface BenchmarkInput {
  totalRequests: number;
  duplicateRatio: number; // 0..0.5
  faultInjectionRate: number; // 0..0.8
  algorithm?: RateLimitAlgorithm;
  tenantSpread?: 'balanced' | 'hotspot';
}

interface InternalWorker {
  id: string;
  busy: boolean;
  currentJob?: JobRecord;
  processedCount: number;
  failedCount: number;
  startedJobAt?: number;
}

const DEFAULT_CONFIG: EngineConfig = {
  workerConcurrency: 6,
  algorithm: 'token_bucket',
  rateLimitCapacity: 24,
  rateLimitRefillPerSec: 12,
  slidingWindowMs: 4000,
  faultInjectionRate: 0.08,
  baseJobLatencyMs: 140,
  maxAttempts: 3,
  backoffBaseMs: 450,
  backoffCapMs: 5000,
  circuitFailureThreshold: 5,
  circuitCooldownMs: 6000,
  circuitHalfOpenProbes: 3,
  idempotencyTtlMs: 60_000,
  paused: false,
};

const ERROR_CATALOG = [
  'Upstream payment gateway timed out after 1200ms',
  'Downstream connection reset by peer (ECONNRESET)',
  'Database deadlock detected during row lock acquisition',
  'Webhook target returned HTTP 503 Service Unavailable',
  'Serialization schema mismatch on event envelope',
];

const SAMPLE_JOB_TEMPLATES: Array<{
  tenantId: string;
  jobType: string;
  priority: JobPriority;
  payloadSummary: string;
}> = [
  {
    tenantId: 'billing',
    jobType: 'invoice.settle',
    priority: 0,
    payloadSummary: 'Settle subscription renewal · $249.00 USD',
  },
  {
    tenantId: 'billing',
    jobType: 'ledger.reconcile',
    priority: 1,
    payloadSummary: 'Batch reconcile 42 payout entries',
  },
  {
    tenantId: 'webhooks',
    jobType: 'webhook.deliver',
    priority: 1,
    payloadSummary: 'POST order.confirmed -> partner endpoint',
  },
  {
    tenantId: 'notifications',
    jobType: 'email.receipt',
    priority: 2,
    payloadSummary: 'Dispatch signed PDF receipt envelope',
  },
  {
    tenantId: 'analytics',
    jobType: 'rollup.compute',
    priority: 3,
    payloadSummary: 'Aggregate hourly tenant usage window',
  },
  {
    tenantId: 'webhooks',
    jobType: 'event.fanout',
    priority: 0,
    payloadSummary: 'Broadcast SLA alert to 4 subscriber hooks',
  },
  {
    tenantId: 'notifications',
    jobType: 'sms.otp',
    priority: 0,
    payloadSummary: 'Deliver step-up verification challenge',
  },
  {
    tenantId: 'analytics',
    jobType: 'export.csv',
    priority: 3,
    payloadSummary: 'Materialize 14-day audit log archive',
  },
];

const MAX_RECENT_JOBS = 120;
const MAX_EVENTS = 120;
const MAX_LATENCIES = 500;
const MAX_BENCHMARKS = 12;
const SERIES_WINDOW_SEC = 60;

export class QuorumEngine {
  private config: EngineConfig = { ...DEFAULT_CONFIG };
  private queue = new BinaryMinHeapQueue();
  private rateLimiter: MultiTenantRateLimiter;
  private circuit: CircuitBreaker;
  private workers: InternalWorker[] = [];
  private idempotencyMap = new Map<string, { jobId: string; expiresAt: number }>();
  private jobRegistry = new Map<string, JobRecord>();
  private recentJobs: JobRecord[] = [];
  private dlqJobs: JobRecord[] = [];
  private events: EngineEvent[] = [];
  private benchmarks: BenchmarkRun[] = [];
  private latencies: number[] = [];
  private seriesBuckets = new Map<
    number,
    {
      enqueued: number;
      completed: number;
      retried: number;
      rateLimited: number;
      deduplicated: number;
      deadLettered: number;
      latencySum: number;
      latencyCount: number;
    }
  >();

  private sequence = 0;
  private startedAt = Date.now();
  private totalIngress = 0;
  private totalAccepted = 0;
  private totalCompleted = 0;
  private totalRetried = 0;
  private totalRateLimited = 0;
  private totalDeduplicated = 0;
  private totalDeadLettered = 0;

  private schedulerTimer: NodeJS.Timeout | null = null;
  private listeners = new Set<(snapshot: EngineSnapshot) => void>();
  private lastBroadcastAt = 0;
  private broadcastPending = false;
  private activeTimers = new Set<NodeJS.Timeout>();

  constructor() {
    this.rateLimiter = new MultiTenantRateLimiter({
      algorithm: this.config.algorithm,
      capacity: this.config.rateLimitCapacity,
      refillPerSec: this.config.rateLimitRefillPerSec,
      windowMs: this.config.slidingWindowMs,
    });
    this.circuit = new CircuitBreaker({
      failureThreshold: this.config.circuitFailureThreshold,
      cooldownMs: this.config.circuitCooldownMs,
      halfOpenRequired: this.config.circuitHalfOpenProbes,
    });

    this.syncWorkers();
    this.seedInitialState();
    this.startLoop();
  }

  subscribe(listener: (snapshot: EngineSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private startLoop(): void {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => {
      this.tick();
    }, 60);
  }

  dispose(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    for (const timer of this.activeTimers) {
      clearTimeout(timer);
    }
    this.activeTimers.clear();
  }

  private syncWorkers(): void {
    const target = Math.max(1, Math.min(16, this.config.workerConcurrency));
    while (this.workers.length < target) {
      const idx = this.workers.length + 1;
      this.workers.push({
        id: `w-${String(idx).padStart(2, '0')}`,
        busy: false,
        processedCount: 0,
        failedCount: 0,
      });
    }
    if (this.workers.length > target) {
      // Only shrink idle workers immediately; busy ones drop off after finishing
      while (this.workers.length > target) {
        const idleIdx = this.workers.findIndex((w) => !w.busy);
        if (idleIdx === -1) break;
        this.workers.splice(idleIdx, 1);
      }
    }
  }

  private seedInitialState(): void {
    const now = Date.now();
    // Seed 4 known tenants and a realistic baseline history through the real data structures
    for (const tenant of ['billing', 'webhooks', 'notifications', 'analytics']) {
      this.rateLimiter.ensureTenant(tenant, now - 15_000);
    }

    // Create 18 realistic historical jobs across the last 25 seconds so opening the app shows real engine data
    for (let i = 0; i < 18; i++) {
      const tpl = SAMPLE_JOB_TEMPLATES[i % SAMPLE_JOB_TEMPLATES.length];
      const offsetMs = (18 - i) * 1100;
      const createdAt = now - offsetMs;
      const duration = Math.round(95 + ((i * 37) % 180));
      const queueWait = Math.round(12 + ((i * 19) % 48));
      const id = this.nextJobId();
      const job: JobRecord = {
        id,
        tenantId: tpl.tenantId,
        jobType: tpl.jobType,
        priority: tpl.priority,
        status: i === 6 ? 'dead_letter' : 'completed',
        idempotencyKey: `seed-${tpl.tenantId}-${i}`,
        payloadSummary: tpl.payloadSummary,
        attempts: i === 6 ? 3 : i % 5 === 0 ? 2 : 1,
        maxAttempts: this.config.maxAttempts,
        createdAt,
        scheduledAt: createdAt,
        startedAt: createdAt + queueWait,
        completedAt: createdAt + queueWait + duration,
        latencyMs: duration,
        queueWaitMs: queueWait,
        workerId: this.workers[i % this.workers.length]?.id ?? 'w-01',
        sequence: ++this.sequence,
        lastError: i === 6 ? ERROR_CATALOG[0] : undefined,
        history:
          i === 6
            ? [
                {
                  attempt: 1,
                  workerId: 'w-02',
                  startedAt: createdAt + 14,
                  endedAt: createdAt + 142,
                  durationMs: 128,
                  outcome: 'error',
                  errorMessage: ERROR_CATALOG[0],
                },
                {
                  attempt: 2,
                  workerId: 'w-04',
                  startedAt: createdAt + 510,
                  endedAt: createdAt + 648,
                  durationMs: 138,
                  outcome: 'error',
                  errorMessage: ERROR_CATALOG[1],
                },
                {
                  attempt: 3,
                  workerId: 'w-01',
                  startedAt: createdAt + 1420,
                  endedAt: createdAt + 1576,
                  durationMs: 156,
                  outcome: 'error',
                  errorMessage: ERROR_CATALOG[0],
                },
              ]
            : [
                {
                  attempt: 1,
                  workerId: this.workers[i % this.workers.length]?.id ?? 'w-01',
                  startedAt: createdAt + queueWait,
                  endedAt: createdAt + queueWait + duration,
                  durationMs: duration,
                  outcome: 'ok',
                },
              ],
      };

      this.jobRegistry.set(id, job);
      this.recentJobs.unshift(job);
      this.totalIngress += 1;
      this.totalAccepted += 1;

      const sec = Math.floor(createdAt / 1000);
      const bucket = this.getOrCreateBucket(sec);
      bucket.enqueued += 1;

      if (i === 6) {
        this.dlqJobs.unshift(job);
        this.totalDeadLettered += 1;
        this.totalRetried += 2;
        bucket.deadLettered += 1;
        bucket.retried += 2;
      } else {
        this.totalCompleted += 1;
        bucket.completed += 1;
        bucket.latencySum += duration;
        bucket.latencyCount += 1;
        this.recordLatency(duration);
        if (job.attempts > 1) {
          this.totalRetried += 1;
          bucket.retried += 1;
        }
      }

      const worker = this.workers[i % this.workers.length];
      if (worker) {
        if (i === 6) worker.failedCount += 1;
        else worker.processedCount += 1;
      }
    }

    // Also push 4 queued jobs directly into the Binary Min-Heap so the heap view is immediately populated
    for (let i = 0; i < 4; i++) {
      const tpl = SAMPLE_JOB_TEMPLATES[i];
      this.enqueue({
        tenantId: tpl.tenantId,
        jobType: tpl.jobType,
        priority: tpl.priority,
        payloadSummary: tpl.payloadSummary,
        delayMs: 0,
      });
    }

    this.pushEvent(
      'info',
      'ingress',
      'Engine initialized with Binary Min-Heap, multi-tenant rate limiter, and circuit breaker.',
    );
  }

  enqueue(input: EnqueueInput): EnqueueResult {
    const now = Date.now();
    this.pruneIdempotency(now);

    const tenantId = input.tenantId.trim().toLowerCase().slice(0, 32) || 'default';
    const jobType = input.jobType.trim().slice(0, 48) || 'task.execute';
    const priority: JobPriority =
      input.priority === 0 || input.priority === 1 || input.priority === 2 || input.priority === 3
        ? input.priority
        : 2;
    const idempotencyKey = input.idempotencyKey?.trim().slice(0, 96) || undefined;
    const payloadSummary =
      input.payloadSummary?.trim().slice(0, 140) || `Queued ${jobType} for ${tenantId}`;
    const maxAttempts = Math.max(1, Math.min(6, input.maxAttempts ?? this.config.maxAttempts));
    const delayMs = Math.max(0, Math.min(15_000, input.delayMs ?? 0));

    this.totalIngress += 1;
    const bucket = this.getOrCreateBucket(Math.floor(now / 1000));

    // 1. Idempotency deduplication check
    if (idempotencyKey) {
      const dedupeKey = `${tenantId}:${idempotencyKey}`;
      const existing = this.idempotencyMap.get(dedupeKey);
      if (existing && existing.expiresAt > now) {
        this.totalDeduplicated += 1;
        bucket.deduplicated += 1;
        this.pushEvent(
          'warn',
          'idempotency',
          `Duplicate key "${idempotencyKey}" suppressed for tenant ${tenantId}.`,
          existing.jobId,
          tenantId,
        );
        this.scheduleBroadcast();
        return {
          outcome: 'deduplicated',
          job: this.jobRegistry.get(existing.jobId),
          reason: `Matched existing job ${existing.jobId}`,
        };
      }
    }

    // 2. Multi-tenant Rate Limit check
    const decision = this.rateLimiter.consume(tenantId, now);
    if (!decision.allowed) {
      this.totalRateLimited += 1;
      bucket.rateLimited += 1;
      this.pushEvent(
        'warn',
        'rate_limit',
        `HTTP 429 (${this.config.algorithm === 'token_bucket' ? 'Token Bucket' : 'Sliding Window'}) throttled ${tenantId}. Retry after ${decision.retryAfterMs}ms.`,
        undefined,
        tenantId,
      );
      this.scheduleBroadcast();
      return {
        outcome: 'rate_limited',
        retryAfterMs: decision.retryAfterMs,
        reason: `Tenant "${tenantId}" exhausted ${this.config.algorithm} quota`,
      };
    }

    // 3. Admit to Binary Min-Heap Priority Queue
    const id = this.nextJobId();
    const job: JobRecord = {
      id,
      tenantId,
      jobType,
      priority,
      status: 'queued',
      idempotencyKey,
      payloadSummary,
      attempts: 0,
      maxAttempts,
      createdAt: now,
      scheduledAt: now + delayMs,
      sequence: ++this.sequence,
      history: [],
    };

    if (idempotencyKey) {
      this.idempotencyMap.set(`${tenantId}:${idempotencyKey}`, {
        jobId: id,
        expiresAt: now + this.config.idempotencyTtlMs,
      });
    }

    this.jobRegistry.set(id, job);
    this.recentJobs.unshift(job);
    if (this.recentJobs.length > MAX_RECENT_JOBS) {
      this.recentJobs.length = MAX_RECENT_JOBS;
    }

    this.queue.enqueue(job);
    this.totalAccepted += 1;
    bucket.enqueued += 1;

    this.pushEvent(
      'info',
      'ingress',
      `Enqueued P${priority} ${jobType} (${id}) into Binary Min-Heap.`,
      id,
      tenantId,
    );
    this.scheduleBroadcast();

    return { outcome: 'accepted', job };
  }

  private tick(): void {
    const now = Date.now();
    this.pruneIdempotency(now);

    if (this.config.paused) return;

    // Check circuit breaker transition from OPEN -> HALF_OPEN when cooldown finishes
    const gate = this.circuit.canExecute(now);
    if (gate.transitionedTo === 'HALF_OPEN') {
      this.pushEvent(
        'warn',
        'circuit',
        'Circuit breaker cooldown elapsed -> transitioned to HALF_OPEN for probe traffic.',
      );
      this.scheduleBroadcast();
    }
    if (!gate.allowed) return;

    // Dispatch ready jobs to idle workers up to configured concurrency
    for (const worker of this.workers) {
      if (worker.busy) continue;
      if (this.workers.filter((w) => w.busy).length >= this.config.workerConcurrency) break;

      const job = this.queue.dequeueReady(now);
      if (!job) break;

      this.dispatchJob(worker, job, now);
    }
  }

  private dispatchJob(worker: InternalWorker, job: JobRecord, now: number): void {
    worker.busy = true;
    worker.currentJob = job;
    worker.startedJobAt = now;

    job.status = 'processing';
    job.workerId = worker.id;
    job.attempts += 1;
    job.startedAt = job.startedAt ?? now;
    job.queueWaitMs = Math.max(0, now - job.createdAt);

    // Realistic processing duration with slight jitter & priority weighting
    const priorityFactor = job.priority === 0 ? 0.78 : job.priority === 1 ? 0.92 : 1.08;
    const jitter = 0.65 + Math.random() * 0.7;
    const durationMs = Math.max(
      25,
      Math.round(this.config.baseJobLatencyMs * priorityFactor * jitter),
    );

    const timer = setTimeout(() => {
      this.activeTimers.delete(timer);
      this.finishJob(worker, job, now, durationMs);
    }, durationMs);
    this.activeTimers.add(timer);

    this.scheduleBroadcast();
  }

  private finishJob(
    worker: InternalWorker,
    job: JobRecord,
    startedAt: number,
    durationMs: number,
  ): void {
    const endedAt = Date.now();
    const shouldFail = Math.random() < this.config.faultInjectionRate;
    const bucket = this.getOrCreateBucket(Math.floor(endedAt / 1000));

    worker.busy = false;
    worker.currentJob = undefined;
    worker.startedJobAt = undefined;

    if (!shouldFail) {
      job.status = 'completed';
      job.completedAt = endedAt;
      job.latencyMs = durationMs;
      job.history.push({
        attempt: job.attempts,
        workerId: worker.id,
        startedAt,
        endedAt,
        durationMs,
        outcome: 'ok',
      });

      worker.processedCount += 1;
      this.totalCompleted += 1;
      bucket.completed += 1;
      bucket.latencySum += durationMs;
      bucket.latencyCount += 1;
      this.recordLatency(durationMs);

      const transition = this.circuit.recordSuccess(endedAt);
      if (transition === 'CLOSED') {
        this.pushEvent(
          'info',
          'circuit',
          'Half-open probes succeeded -> Circuit breaker restored to CLOSED.',
          job.id,
          job.tenantId,
        );
      }
      this.pushEvent(
        'info',
        'worker',
        `${worker.id} completed P${job.priority} ${job.jobType} in ${durationMs}ms.`,
        job.id,
        job.tenantId,
      );
    } else {
      const errorMessage = ERROR_CATALOG[Math.floor(Math.random() * ERROR_CATALOG.length)];
      job.lastError = errorMessage;
      job.history.push({
        attempt: job.attempts,
        workerId: worker.id,
        startedAt,
        endedAt,
        durationMs,
        outcome: 'error',
        errorMessage,
      });
      worker.failedCount += 1;

      const transition = this.circuit.recordFailure(endedAt);
      if (transition === 'OPEN') {
        this.pushEvent(
          'error',
          'circuit',
          `Circuit breaker tripped to OPEN after failure threshold reached. Pausing dispatch for ${this.config.circuitCooldownMs}ms.`,
          job.id,
          job.tenantId,
        );
      }

      if (job.attempts < job.maxAttempts) {
        // Exponential backoff with Full Jitter: random(0, min(cap, base * 2^(attempt-1)))
        const expDelay = Math.min(
          this.config.backoffCapMs,
          this.config.backoffBaseMs * Math.pow(2, job.attempts - 1),
        );
        const jitteredDelay = Math.max(120, Math.round(Math.random() * expDelay));
        job.status = 'retrying';
        job.nextRetryAt = endedAt + jitteredDelay;
        job.scheduledAt = job.nextRetryAt;
        this.queue.enqueue(job);
        this.totalRetried += 1;
        bucket.retried += 1;
        this.pushEvent(
          'warn',
          'retry',
          `Attempt ${job.attempts}/${job.maxAttempts} failed (${job.id}). Requeued with ${jitteredDelay}ms full-jitter backoff.`,
          job.id,
          job.tenantId,
        );
      } else {
        job.status = 'dead_letter';
        job.completedAt = endedAt;
        job.latencyMs = durationMs;
        this.totalDeadLettered += 1;
        bucket.deadLettered += 1;
        this.dlqJobs.unshift(job);
        if (this.dlqJobs.length > MAX_RECENT_JOBS) {
          this.dlqJobs.length = MAX_RECENT_JOBS;
        }
        this.pushEvent(
          'error',
          'dlq',
          `Exhausted ${job.maxAttempts} attempts -> moved ${job.id} to Dead Letter Queue.`,
          job.id,
          job.tenantId,
        );
      }
    }

    this.scheduleBroadcast();
  }

  replayDlqJob(jobId: string): JobRecord | null {
    const idx = this.dlqJobs.findIndex((j) => j.id === jobId);
    if (idx === -1) return null;
    const [job] = this.dlqJobs.splice(idx, 1);
    job.status = 'queued';
    job.attempts = 0;
    job.lastError = undefined;
    job.nextRetryAt = undefined;
    job.completedAt = undefined;
    job.scheduledAt = Date.now();
    this.queue.enqueue(job);
    this.pushEvent(
      'info',
      'dlq',
      `Replayed ${job.id} from Dead Letter Queue back into priority heap.`,
      job.id,
      job.tenantId,
    );
    this.scheduleBroadcast();
    return job;
  }

  replayAllDlq(): number {
    const count = this.dlqJobs.length;
    if (count === 0) return 0;
    const toReplay = [...this.dlqJobs];
    this.dlqJobs = [];
    const now = Date.now();
    for (const job of toReplay) {
      job.status = 'queued';
      job.attempts = 0;
      job.lastError = undefined;
      job.nextRetryAt = undefined;
      job.completedAt = undefined;
      job.scheduledAt = now;
      this.queue.enqueue(job);
    }
    this.pushEvent('info', 'dlq', `Bulk-replayed ${count} jobs from Dead Letter Queue.`);
    this.scheduleBroadcast();
    return count;
  }

  purgeDlq(): number {
    const count = this.dlqJobs.length;
    this.dlqJobs = [];
    this.pushEvent('warn', 'dlq', `Purged ${count} jobs from Dead Letter Queue.`);
    this.scheduleBroadcast();
    return count;
  }

  cancelQueuedJob(jobId: string): boolean {
    const removed = this.queue.removeById(jobId);
    if (!removed) return false;
    removed.status = 'cancelled';
    removed.completedAt = Date.now();
    this.pushEvent('info', 'worker', `Cancelled queued job ${jobId}.`, jobId, removed.tenantId);
    this.scheduleBroadcast();
    return true;
  }

  updateConfig(partial: Partial<EngineConfig>): EngineConfig {
    if (typeof partial.workerConcurrency === 'number') {
      this.config.workerConcurrency = Math.max(1, Math.min(16, Math.round(partial.workerConcurrency)));
      this.syncWorkers();
    }
    if (partial.algorithm === 'token_bucket' || partial.algorithm === 'sliding_window') {
      this.config.algorithm = partial.algorithm;
    }
    if (typeof partial.rateLimitCapacity === 'number') {
      this.config.rateLimitCapacity = Math.max(2, Math.min(200, Math.round(partial.rateLimitCapacity)));
    }
    if (typeof partial.rateLimitRefillPerSec === 'number') {
      this.config.rateLimitRefillPerSec = Math.max(
        1,
        Math.min(100, Number(partial.rateLimitRefillPerSec.toFixed(1))),
      );
    }
    if (typeof partial.slidingWindowMs === 'number') {
      this.config.slidingWindowMs = Math.max(500, Math.min(60000, Math.round(partial.slidingWindowMs)));
    }
    if (typeof partial.faultInjectionRate === 'number') {
      this.config.faultInjectionRate = Math.max(0, Math.min(0.95, partial.faultInjectionRate));
    }
    if (typeof partial.baseJobLatencyMs === 'number') {
      this.config.baseJobLatencyMs = Math.max(25, Math.min(1000, Math.round(partial.baseJobLatencyMs)));
    }
    if (typeof partial.maxAttempts === 'number') {
      this.config.maxAttempts = Math.max(1, Math.min(6, Math.round(partial.maxAttempts)));
    }
    if (typeof partial.circuitFailureThreshold === 'number') {
      this.config.circuitFailureThreshold = Math.max(
        2,
        Math.min(25, Math.round(partial.circuitFailureThreshold)),
      );
    }
    if (typeof partial.circuitCooldownMs === 'number') {
      this.config.circuitCooldownMs = Math.max(
        1500,
        Math.min(30000, Math.round(partial.circuitCooldownMs)),
      );
    }
    if (typeof partial.paused === 'boolean') {
      this.config.paused = partial.paused;
    }

    this.rateLimiter.updateConfig({
      algorithm: this.config.algorithm,
      capacity: this.config.rateLimitCapacity,
      refillPerSec: this.config.rateLimitRefillPerSec,
      windowMs: this.config.slidingWindowMs,
    });
    this.circuit.updateConfig({
      failureThreshold: this.config.circuitFailureThreshold,
      cooldownMs: this.config.circuitCooldownMs,
      halfOpenRequired: this.config.circuitHalfOpenProbes,
    });

    this.scheduleBroadcast();
    return { ...this.config };
  }

  forceCircuitState(state: CircuitState): void {
    this.circuit.forceState(state);
    this.pushEvent('warn', 'circuit', `Manual override set circuit breaker to ${state}.`);
    this.scheduleBroadcast();
  }

  runBenchmark(input: BenchmarkInput): BenchmarkRun {
    const startedAt = Date.now();
    const totalRequests = Math.max(10, Math.min(200, Math.round(input.totalRequests)));
    const duplicateRatio = Math.max(0, Math.min(0.6, input.duplicateRatio));
    const faultInjectionRate = Math.max(0, Math.min(0.9, input.faultInjectionRate));
    const algorithm = input.algorithm ?? this.config.algorithm;

    // Temporarily apply benchmark algorithm & fault rate for this run
    this.updateConfig({ algorithm, faultInjectionRate });

    const tenantList = ['billing', 'webhooks', 'notifications', 'analytics'];
    const baseKeys: string[] = [];
    let accepted = 0;
    let rateLimited = 0;
    let deduplicated = 0;
    const preCompleted = this.totalCompleted;
    const preDlq = this.totalDeadLettered;

    for (let i = 0; i < totalRequests; i++) {
      const tenantId =
        input.tenantSpread === 'hotspot'
          ? i % 5 < 3
            ? 'billing'
            : tenantList[i % tenantList.length]
          : tenantList[i % tenantList.length];
      const tpl = SAMPLE_JOB_TEMPLATES[i % SAMPLE_JOB_TEMPLATES.length];
      const isDuplicate = baseKeys.length > 0 && Math.random() < duplicateRatio;
      const key = isDuplicate
        ? baseKeys[Math.floor(Math.random() * baseKeys.length)]
        : `bench-${startedAt}-${i}`;

      if (!isDuplicate) {
        baseKeys.push(key);
      }

      const priority: JobPriority =
        i % 10 === 0 ? 0 : i % 4 === 0 ? 1 : i % 3 === 0 ? 2 : 3;

      const res = this.enqueue({
        tenantId,
        jobType: tpl.jobType,
        priority,
        payloadSummary: `Benchmark #${i + 1} · ${tpl.payloadSummary}`,
        idempotencyKey: key,
      });

      if (res.outcome === 'accepted') accepted += 1;
      else if (res.outcome === 'rate_limited') rateLimited += 1;
      else deduplicated += 1;
    }

    const endedAt = Date.now();
    const ingressDurationMs = Math.max(1, endedAt - startedAt);
    const { p50Ms, p95Ms, p99Ms } = this.computePercentiles();

    const run: BenchmarkRun = {
      id: `run-${crypto.randomBytes(3).toString('hex')}`,
      startedAt,
      endedAt,
      durationMs: ingressDurationMs,
      algorithm,
      totalRequests,
      accepted,
      rateLimited,
      deduplicated,
      completed: Math.max(0, this.totalCompleted - preCompleted),
      deadLettered: Math.max(0, this.totalDeadLettered - preDlq),
      throughputRps: Math.round((totalRequests / ingressDurationMs) * 1000),
      p50Ms,
      p95Ms,
      p99Ms,
      duplicateRatio,
      faultInjectionRate,
      concurrency: this.config.workerConcurrency,
    };

    this.benchmarks.unshift(run);
    if (this.benchmarks.length > MAX_BENCHMARKS) {
      this.benchmarks.length = MAX_BENCHMARKS;
    }

    this.pushEvent(
      'info',
      'benchmark',
      `Dispatched ${totalRequests} load-test requests (${accepted} accepted, ${rateLimited} throttled, ${deduplicated} deduplicated).`,
    );
    this.scheduleBroadcast();
    return run;
  }

  reset(): void {
    for (const timer of this.activeTimers) {
      clearTimeout(timer);
    }
    this.activeTimers.clear();
    this.queue.clear();
    this.rateLimiter.reset();
    this.circuit.reset();
    this.idempotencyMap.clear();
    this.jobRegistry.clear();
    this.recentJobs = [];
    this.dlqJobs = [];
    this.events = [];
    this.latencies = [];
    this.seriesBuckets.clear();
    this.benchmarks = [];
    this.totalIngress = 0;
    this.totalAccepted = 0;
    this.totalCompleted = 0;
    this.totalRetried = 0;
    this.totalRateLimited = 0;
    this.totalDeduplicated = 0;
    this.totalDeadLettered = 0;
    this.workers = [];
    this.config = { ...DEFAULT_CONFIG };
    this.syncWorkers();
    this.startedAt = Date.now();
    this.pushEvent('info', 'ingress', 'Engine state cleared and reset to defaults.');
    this.scheduleBroadcast();
  }

  getSnapshot(): EngineSnapshot {
    const now = Date.now();
    const { p50Ms, p95Ms, p99Ms, meanMs } = this.computePercentiles();
    const timeSeries = this.buildTimeSeries(now);
    const last5 = timeSeries.slice(-5);
    const throughputRps =
      last5.length > 0
        ? Number((last5.reduce((acc, p) => acc + p.completed, 0) / last5.length).toFixed(1))
        : 0;
    const resolvedTotal = this.totalCompleted + this.totalDeadLettered;
    const successRate =
      resolvedTotal > 0 ? Number(((this.totalCompleted / resolvedTotal) * 100).toFixed(1)) : 100;

    const queuePreview = this.queue.toSortedArray(30);
    const retryingCount = this.recentJobs.filter((j) => j.status === 'retrying').length;
    const processingCount = this.workers.filter((w) => w.busy).length;

    return {
      config: { ...this.config },
      metrics: {
        totalIngress: this.totalIngress,
        totalAccepted: this.totalAccepted,
        totalCompleted: this.totalCompleted,
        totalRetried: this.totalRetried,
        totalRateLimited: this.totalRateLimited,
        totalDeduplicated: this.totalDeduplicated,
        totalDeadLettered: this.totalDeadLettered,
        queuedCount: this.queue.size,
        processingCount,
        retryingCount,
        dlqCount: this.dlqJobs.length,
        idempotencyCacheSize: this.idempotencyMap.size,
        p50Ms,
        p95Ms,
        p99Ms,
        meanMs,
        throughputRps,
        successRate,
        uptimeSec: Math.round((now - this.startedAt) / 1000),
      },
      circuit: this.circuit.getSnapshot(now),
      tenants: this.rateLimiter.getSnapshots(now),
      workers: this.workers.map((w): WorkerSnapshot => ({
        id: w.id,
        busy: w.busy,
        currentJobId: w.currentJob?.id,
        currentJobType: w.currentJob?.jobType,
        currentTenant: w.currentJob?.tenantId,
        processedCount: w.processedCount,
        failedCount: w.failedCount,
        startedJobAt: w.startedJobAt,
      })),
      queuePreview,
      recentJobs: this.recentJobs.slice(0, 50),
      dlqJobs: this.dlqJobs.slice(0, 50),
      timeSeries,
      events: this.events.slice(0, 60),
      benchmarks: this.benchmarks,
      latencyHistogram: this.buildLatencyHistogram(),
      heapStructure: this.queue.getHeapArray(15),
    };
  }

  private buildTimeSeries(now: number): TimeSeriesPoint[] {
    const currentSec = Math.floor(now / 1000);
    const points: TimeSeriesPoint[] = [];
    for (let s = currentSec - SERIES_WINDOW_SEC + 1; s <= currentSec; s++) {
      const b = this.seriesBuckets.get(s);
      const dt = new Date(s * 1000);
      const label = `${String(dt.getMinutes()).padStart(2, '0')}:${String(dt.getSeconds()).padStart(2, '0')}`;
      points.push({
        ts: s * 1000,
        label,
        enqueued: b?.enqueued ?? 0,
        completed: b?.completed ?? 0,
        retried: b?.retried ?? 0,
        rateLimited: b?.rateLimited ?? 0,
        deduplicated: b?.deduplicated ?? 0,
        deadLettered: b?.deadLettered ?? 0,
        avgLatencyMs:
          b && b.latencyCount > 0 ? Math.round(b.latencySum / b.latencyCount) : 0,
      });
    }

    // Prune old buckets
    const minSec = currentSec - SERIES_WINDOW_SEC - 10;
    for (const key of this.seriesBuckets.keys()) {
      if (key < minSec) this.seriesBuckets.delete(key);
    }
    return points;
  }

  private buildLatencyHistogram(): Array<{
    bucket: string;
    count: number;
    min: number;
    max: number;
  }> {
    const ranges = [
      { bucket: '0–80ms', min: 0, max: 80, count: 0 },
      { bucket: '80–140ms', min: 80, max: 140, count: 0 },
      { bucket: '140–200ms', min: 140, max: 200, count: 0 },
      { bucket: '200–280ms', min: 200, max: 280, count: 0 },
      { bucket: '280–400ms', min: 280, max: 400, count: 0 },
      { bucket: '400ms+', min: 400, max: Infinity, count: 0 },
    ];
    for (const value of this.latencies) {
      for (const r of ranges) {
        if (value >= r.min && value < r.max) {
          r.count += 1;
          break;
        }
      }
    }
    return ranges.map((r) => ({
      bucket: r.bucket,
      count: r.count,
      min: r.min,
      max: r.max === Infinity ? 1000 : r.max,
    }));
  }

  private computePercentiles(): { p50Ms: number; p95Ms: number; p99Ms: number; meanMs: number } {
    if (this.latencies.length === 0) {
      return { p50Ms: 0, p95Ms: 0, p99Ms: 0, meanMs: 0 };
    }
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
    const sum = sorted.reduce((acc, n) => acc + n, 0);
    return {
      p50Ms: pick(0.5),
      p95Ms: pick(0.95),
      p99Ms: pick(0.99),
      meanMs: Math.round(sum / sorted.length),
    };
  }

  private recordLatency(ms: number): void {
    this.latencies.push(ms);
    if (this.latencies.length > MAX_LATENCIES) {
      this.latencies.shift();
    }
  }

  private getOrCreateBucket(sec: number) {
    let b = this.seriesBuckets.get(sec);
    if (!b) {
      b = {
        enqueued: 0,
        completed: 0,
        retried: 0,
        rateLimited: 0,
        deduplicated: 0,
        deadLettered: 0,
        latencySum: 0,
        latencyCount: 0,
      };
      this.seriesBuckets.set(sec, b);
    }
    return b;
  }

  private pruneIdempotency(now: number): void {
    for (const [key, value] of this.idempotencyMap.entries()) {
      if (value.expiresAt <= now) {
        this.idempotencyMap.delete(key);
      }
    }
  }

  private pushEvent(
    level: EngineEvent['level'],
    category: EngineEvent['category'],
    message: string,
    jobId?: string,
    tenantId?: string,
  ): void {
    this.events.unshift({
      id: `evt-${crypto.randomBytes(4).toString('hex')}`,
      ts: Date.now(),
      level,
      category,
      message,
      jobId,
      tenantId,
    });
    if (this.events.length > MAX_EVENTS) {
      this.events.length = MAX_EVENTS;
    }
  }

  private nextJobId(): string {
    return `job_${crypto.randomBytes(3).toString('hex')}`;
  }

  private scheduleBroadcast(): void {
    if (this.listeners.size === 0) return;
    const now = Date.now();
    const minIntervalMs = 180;
    if (now - this.lastBroadcastAt >= minIntervalMs) {
      this.lastBroadcastAt = now;
      const snap = this.getSnapshot();
      for (const listener of this.listeners) {
        listener(snap);
      }
      return;
    }
    if (this.broadcastPending) return;
    this.broadcastPending = true;
    const delay = minIntervalMs - (now - this.lastBroadcastAt);
    const t = setTimeout(() => {
      this.activeTimers.delete(t);
      this.broadcastPending = false;
      this.lastBroadcastAt = Date.now();
      const snap = this.getSnapshot();
      for (const listener of this.listeners) {
        listener(snap);
      }
    }, delay);
    this.activeTimers.add(t);
  }
}
