import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { QuorumEngine } from './server/engine.ts';
import type { CircuitState, JobPriority, RateLimitAlgorithm } from './server/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const app = express();
const engine = new QuorumEngine();

app.use(express.json({ limit: '64kb' }));

function asFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return undefined;
}

function asString(val: unknown): string | undefined {
  if (typeof val === 'string') return val;
  return undefined;
}

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, uptimeSec: engine.getSnapshot().metrics.uptimeSec });
});

// Full engine telemetry snapshot
app.get('/api/snapshot', (_req: Request, res: Response) => {
  res.json(engine.getSnapshot());
});

// Real-time Server-Sent Events stream
app.get('/api/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const send = (payload: unknown) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  send(engine.getSnapshot());

  const unsubscribe = engine.subscribe((snapshot) => {
    send(snapshot);
  });

  // Periodic heartbeat snapshot so time-series chart advances cleanly during quiet windows
  const heartbeat = setInterval(() => {
    send(engine.getSnapshot());
  }, 1000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
    res.end();
  });
});

// Enqueue single job
app.post('/api/jobs', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const tenantId = asString(body.tenantId) ?? 'billing';
  const jobType = asString(body.jobType) ?? 'task.execute';
  const rawPriority = asFiniteNumber(body.priority) ?? 2;
  const priority = ([0, 1, 2, 3].includes(rawPriority) ? rawPriority : 2) as JobPriority;
  const payloadSummary = asString(body.payloadSummary);
  const idempotencyKey = asString(body.idempotencyKey);
  const maxAttempts = asFiniteNumber(body.maxAttempts);
  const delayMs = asFiniteNumber(body.delayMs);

  const result = engine.enqueue({
    tenantId,
    jobType,
    priority,
    payloadSummary,
    idempotencyKey,
    maxAttempts,
    delayMs,
  });

  if (result.outcome === 'rate_limited') {
    res.status(429).json({ ...result, snapshot: engine.getSnapshot() });
    return;
  }

  res.status(result.outcome === 'deduplicated' ? 200 : 201).json({
    ...result,
    snapshot: engine.getSnapshot(),
  });
});

// Cancel queued job
app.delete('/api/jobs/:id', (req: Request, res: Response) => {
  const jobId = asString(req.params.id);
  if (!jobId || !/^job_[a-f0-9]+$/.test(jobId)) {
    res.status(400).json({ error: 'Invalid job identifier' });
    return;
  }
  const ok = engine.cancelQueuedJob(jobId);
  if (!ok) {
    res.status(404).json({ error: 'Job not found in queue' });
    return;
  }
  res.json({ ok: true, snapshot: engine.getSnapshot() });
});

// Replay single DLQ job
app.post('/api/dlq/:id/replay', (req: Request, res: Response) => {
  const jobId = asString(req.params.id);
  if (!jobId || !/^job_[a-f0-9]+$/.test(jobId)) {
    res.status(400).json({ error: 'Invalid job identifier' });
    return;
  }
  const replayed = engine.replayDlqJob(jobId);
  if (!replayed) {
    res.status(404).json({ error: 'Job not found in dead letter queue' });
    return;
  }
  res.json({ ok: true, job: replayed, snapshot: engine.getSnapshot() });
});

// Bulk replay DLQ
app.post('/api/dlq/replay-all', (_req: Request, res: Response) => {
  const count = engine.replayAllDlq();
  res.json({ ok: true, replayed: count, snapshot: engine.getSnapshot() });
});

// Purge DLQ
app.delete('/api/dlq', (_req: Request, res: Response) => {
  const count = engine.purgeDlq();
  res.json({ ok: true, purged: count, snapshot: engine.getSnapshot() });
});

// Update engine config
app.patch('/api/config', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const algRaw = asString(body.algorithm);
  const algorithm: RateLimitAlgorithm | undefined =
    algRaw === 'token_bucket' || algRaw === 'sliding_window' ? algRaw : undefined;

  const config = engine.updateConfig({
    workerConcurrency: asFiniteNumber(body.workerConcurrency),
    algorithm,
    rateLimitCapacity: asFiniteNumber(body.rateLimitCapacity),
    rateLimitRefillPerSec: asFiniteNumber(body.rateLimitRefillPerSec),
    slidingWindowMs: asFiniteNumber(body.slidingWindowMs),
    faultInjectionRate: asFiniteNumber(body.faultInjectionRate),
    baseJobLatencyMs: asFiniteNumber(body.baseJobLatencyMs),
    maxAttempts: asFiniteNumber(body.maxAttempts),
    circuitFailureThreshold: asFiniteNumber(body.circuitFailureThreshold),
    circuitCooldownMs: asFiniteNumber(body.circuitCooldownMs),
    paused: typeof body.paused === 'boolean' ? body.paused : undefined,
  });

  res.json({ ok: true, config, snapshot: engine.getSnapshot() });
});

// Manual circuit breaker state override
app.post('/api/circuit/state', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const nextState = asString(body.state);
  if (nextState !== 'CLOSED' && nextState !== 'OPEN' && nextState !== 'HALF_OPEN') {
    res.status(400).json({ error: 'state must be CLOSED, OPEN, or HALF_OPEN' });
    return;
  }
  engine.forceCircuitState(nextState as CircuitState);
  res.json({ ok: true, snapshot: engine.getSnapshot() });
});

// Run load benchmark
app.post('/api/benchmarks', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const totalRequests = asFiniteNumber(body.totalRequests) ?? 40;
  const duplicateRatio = asFiniteNumber(body.duplicateRatio) ?? 0.15;
  const faultInjectionRate = asFiniteNumber(body.faultInjectionRate) ?? 0.12;
  const algRaw = asString(body.algorithm);
  const algorithm: RateLimitAlgorithm | undefined =
    algRaw === 'token_bucket' || algRaw === 'sliding_window' ? algRaw : undefined;
  const tenantSpread = body.tenantSpread === 'hotspot' ? 'hotspot' : 'balanced';

  const run = engine.runBenchmark({
    totalRequests,
    duplicateRatio,
    faultInjectionRate,
    algorithm,
    tenantSpread,
  });

  res.status(201).json({ ok: true, run, snapshot: engine.getSnapshot() });
});

// Reset engine state
app.post('/api/reset', (_req: Request, res: Response) => {
  engine.reset();
  res.json({ ok: true, snapshot: engine.getSnapshot() });
});

async function start() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`QuorumQ server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start QuorumQ server:', err);
  process.exit(1);
});
