# QuorumQ — Distributed Priority Job Queue & Reliability Engine

QuorumQ is a full-stack TypeScript engineering project designed to demonstrate production systems fundamentals—core data structures, traffic shaping, fault tolerance, and real-time observability—in a single runnable console.

## Key Engineering Highlights

- **Binary Min-Heap Priority Queue (`server/priorityQueue.ts`)**: `O(log n)` enqueue/dequeue and `O(1)` peek ordered by `(priority ASC, scheduledAt ASC, sequence ASC)` for deterministic FIFO tie-breaking.
- **Dual-Mode Multi-Tenant Rate Limiter (`server/rateLimiter.ts`)**: Toggle live between **Token Bucket** (`O(1)` memory per tenant, burst absorption) and **Sliding Window Log** (exact rolling timestamp tracking, zero boundary-burst leakage).
- **Idempotency Deduplication (`server/engine.ts`)**: Per-tenant TTL deduplication map preventing duplicate execution on retried client requests.
- **Circuit Breaker FSM (`server/circuitBreaker.ts`)**: Automatic `CLOSED -> OPEN -> HALF_OPEN -> CLOSED` transitions with rolling window error tracking, cooldown timers, and probe limits.
- **Retries with Full Jitter & Dead Letter Queue**: Decorrelated exponential backoff prevents retry storms; exhausted jobs move to the Dead Letter Queue with attempt traces and one-click replay.
- **Live Observability**: Express + Server-Sent Events (`/api/stream`) pushes real-time throughput and rolling `p50 / p95 / p99` latency histograms.

## Running Locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.
