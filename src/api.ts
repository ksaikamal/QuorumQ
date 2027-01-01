import type {
  BenchmarkRun,
  CircuitState,
  EngineConfig,
  EngineSnapshot,
  JobPriority,
  JobRecord,
  RateLimitAlgorithm,
} from '../server/types.ts';

export type {
  BenchmarkRun,
  CircuitState,
  EngineConfig,
  EngineSnapshot,
  JobPriority,
  JobRecord,
  RateLimitAlgorithm,
};

async function handleJson<T>(res: Response): Promise<T> {
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok && res.status !== 429) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchSnapshot(): Promise<EngineSnapshot> {
  const res = await fetch('/api/snapshot');
  return handleJson<EngineSnapshot>(res);
}

export async function enqueueJob(payload: {
  tenantId: string;
  jobType: string;
  priority: JobPriority;
  payloadSummary?: string;
  idempotencyKey?: string;
  delayMs?: number;
}): Promise<{
  outcome: 'accepted' | 'deduplicated' | 'rate_limited';
  job?: JobRecord;
  retryAfterMs?: number;
  reason?: string;
  snapshot: EngineSnapshot;
}> {
  const res = await fetch('/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function cancelJob(jobId: string): Promise<{ snapshot: EngineSnapshot }> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
  });
  return handleJson(res);
}

export async function replayDlqJob(jobId: string): Promise<{ snapshot: EngineSnapshot }> {
  const res = await fetch(`/api/dlq/${encodeURIComponent(jobId)}/replay`, {
    method: 'POST',
  });
  return handleJson(res);
}

export async function replayAllDlq(): Promise<{ replayed: number; snapshot: EngineSnapshot }> {
  const res = await fetch('/api/dlq/replay-all', { method: 'POST' });
  return handleJson(res);
}

export async function purgeDlq(): Promise<{ purged: number; snapshot: EngineSnapshot }> {
  const res = await fetch('/api/dlq', { method: 'DELETE' });
  return handleJson(res);
}

export async function updateConfig(
  patch: Partial<EngineConfig>,
): Promise<{ config: EngineConfig; snapshot: EngineSnapshot }> {
  const res = await fetch('/api/config', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return handleJson(res);
}

export async function setCircuitState(state: CircuitState): Promise<{ snapshot: EngineSnapshot }> {
  const res = await fetch('/api/circuit/state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state }),
  });
  return handleJson(res);
}

export async function runBenchmark(payload: {
  totalRequests: number;
  duplicateRatio: number;
  faultInjectionRate: number;
  algorithm: RateLimitAlgorithm;
  tenantSpread: 'balanced' | 'hotspot';
}): Promise<{ run: BenchmarkRun; snapshot: EngineSnapshot }> {
  const res = await fetch('/api/benchmarks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function resetEngine(): Promise<{ snapshot: EngineSnapshot }> {
  const res = await fetch('/api/reset', { method: 'POST' });
  return handleJson(res);
}
