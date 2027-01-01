export type JobPriority = 0 | 1 | 2 | 3; // 0 = P0 Critical, 1 = P1 High, 2 = P2 Normal, 3 = P3 Low

export type JobStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'retrying'
  | 'dead_letter'
  | 'cancelled';

export type RateLimitAlgorithm = 'token_bucket' | 'sliding_window';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface JobAttempt {
  attempt: number;
  workerId: string;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  outcome: 'ok' | 'error';
  errorMessage?: string;
}

export interface JobRecord {
  id: string;
  tenantId: string;
  jobType: string;
  priority: JobPriority;
  status: JobStatus;
  idempotencyKey?: string;
  payloadSummary: string;
  attempts: number;
  maxAttempts: number;
  createdAt: number;
  scheduledAt: number;
  startedAt?: number;
  completedAt?: number;
  nextRetryAt?: number;
  lastError?: string;
  workerId?: string;
  latencyMs?: number;
  queueWaitMs?: number;
  sequence: number;
  history: JobAttempt[];
}

export interface TenantRateSnapshot {
  tenantId: string;
  algorithm: RateLimitAlgorithm;
  allowed: number;
  rejected: number;
  capacity: number;
  refillPerSec: number;
  availableTokens: number;
  windowCount: number;
  windowMs: number;
  lastRequestAt: number;
}

export interface CircuitSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  failureThreshold: number;
  windowFailures: number;
  windowTotal: number;
  windowErrorRate: number;
  cooldownMs: number;
  openedAt?: number;
  nextProbeAt?: number;
  halfOpenSuccesses: number;
  halfOpenRequired: number;
  totalTrips: number;
}

export interface WorkerSnapshot {
  id: string;
  busy: boolean;
  currentJobId?: string;
  currentJobType?: string;
  currentTenant?: string;
  processedCount: number;
  failedCount: number;
  startedJobAt?: number;
}

export interface TimeSeriesPoint {
  ts: number;
  label: string;
  enqueued: number;
  completed: number;
  retried: number;
  rateLimited: number;
  deduplicated: number;
  deadLettered: number;
  avgLatencyMs: number;
}

export interface EngineEvent {
  id: string;
  ts: number;
  level: 'info' | 'warn' | 'error';
  category:
    | 'ingress'
    | 'rate_limit'
    | 'idempotency'
    | 'worker'
    | 'retry'
    | 'dlq'
    | 'circuit'
    | 'benchmark';
  message: string;
  jobId?: string;
  tenantId?: string;
}

export interface BenchmarkRun {
  id: string;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  algorithm: RateLimitAlgorithm;
  totalRequests: number;
  accepted: number;
  rateLimited: number;
  deduplicated: number;
  completed: number;
  deadLettered: number;
  throughputRps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  duplicateRatio: number;
  faultInjectionRate: number;
  concurrency: number;
}

export interface EngineConfig {
  workerConcurrency: number;
  algorithm: RateLimitAlgorithm;
  rateLimitCapacity: number;
  rateLimitRefillPerSec: number;
  slidingWindowMs: number;
  faultInjectionRate: number; // 0..1
  baseJobLatencyMs: number; // 20..800
  maxAttempts: number;
  backoffBaseMs: number;
  backoffCapMs: number;
  circuitFailureThreshold: number;
  circuitCooldownMs: number;
  circuitHalfOpenProbes: number;
  idempotencyTtlMs: number;
  paused: boolean;
}

export interface EngineMetrics {
  totalIngress: number;
  totalAccepted: number;
  totalCompleted: number;
  totalRetried: number;
  totalRateLimited: number;
  totalDeduplicated: number;
  totalDeadLettered: number;
  queuedCount: number;
  processingCount: number;
  retryingCount: number;
  dlqCount: number;
  idempotencyCacheSize: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  meanMs: number;
  throughputRps: number;
  successRate: number;
  uptimeSec: number;
}

export interface EngineSnapshot {
  config: EngineConfig;
  metrics: EngineMetrics;
  circuit: CircuitSnapshot;
  tenants: TenantRateSnapshot[];
  workers: WorkerSnapshot[];
  queuePreview: JobRecord[];
  recentJobs: JobRecord[];
  dlqJobs: JobRecord[];
  timeSeries: TimeSeriesPoint[];
  events: EngineEvent[];
  benchmarks: BenchmarkRun[];
  latencyHistogram: Array<{ bucket: string; count: number; min: number; max: number }>;
  heapStructure: Array<{
    index: number;
    id: string;
    priority: JobPriority;
    tenantId: string;
    jobType: string;
    scheduledAt: number;
  }>;
}
