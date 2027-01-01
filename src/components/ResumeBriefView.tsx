import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { EngineSnapshot } from '../api.ts';

function ArchitectureDiagram() {
  const boxes = [
    { x: 16, y: 40, w: 112, h: 58, title: 'REST Ingress', sub: 'POST /api/jobs' },
    { x: 160, y: 40, w: 120, h: 58, title: 'Idempotency', sub: 'TTL Dedup Map' },
    { x: 312, y: 40, w: 128, h: 58, title: 'Rate Limiter', sub: 'Bucket / Window' },
    { x: 472, y: 40, w: 132, h: 58, title: 'Min-Heap Queue', sub: 'O(log n) dispatch' },
    { x: 636, y: 40, w: 124, h: 58, title: 'Worker Pool', sub: 'Bounded 1–16' },
    { x: 472, y: 146, w: 132, h: 52, title: 'Retry w/ Jitter', sub: 'Exp. Backoff' },
    { x: 636, y: 146, w: 124, h: 52, title: 'Dead Letter Q', sub: 'Inspect & Replay' },
    { x: 312, y: 146, w: 128, h: 52, title: 'Circuit Breaker', sub: 'CLOSED/OPEN/HALF' },
    { x: 16, y: 146, w: 264, h: 52, title: 'SSE Telemetry Stream', sub: 'Live p50 / p95 / p99 · Throughput' },
  ];

  return (
    <svg
      viewBox="0 0 776 220"
      className="w-full h-auto"
      role="img"
      aria-label="QuorumQ system architecture diagram"
    >
      <defs>
        <marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
          <polygon points="0 0, 7 3.5, 0 7" fill="#64748b" />
        </marker>
      </defs>

      {/* Main horizontal pipeline arrows */}
      <line x1="128" y1="69" x2="156" y2="69" stroke="#64748b" strokeWidth="1.4" markerEnd="url(#arrow)" />
      <line x1="280" y1="69" x2="308" y2="69" stroke="#64748b" strokeWidth="1.4" markerEnd="url(#arrow)" />
      <line x1="440" y1="69" x2="468" y2="69" stroke="#64748b" strokeWidth="1.4" markerEnd="url(#arrow)" />
      <line x1="604" y1="69" x2="632" y2="69" stroke="#64748b" strokeWidth="1.4" markerEnd="url(#arrow)" />

      {/* Failure / Retry / DLQ / Circuit arrows */}
      <line x1="698" y1="98" x2="698" y2="142" stroke="#64748b" strokeWidth="1.4" markerEnd="url(#arrow)" />
      <line x1="636" y1="172" x2="608" y2="172" stroke="#64748b" strokeWidth="1.4" markerEnd="url(#arrow)" />
      <line x1="538" y1="146" x2="538" y2="102" stroke="#64748b" strokeWidth="1.4" markerEnd="url(#arrow)" />
      <line x1="472" y1="172" x2="444" y2="172" stroke="#64748b" strokeWidth="1.4" markerEnd="url(#arrow)" />
      <line x1="312" y1="172" x2="284" y2="172" stroke="#64748b" strokeWidth="1.4" markerEnd="url(#arrow)" />

      {boxes.map((b) => (
        <g key={b.title}>
          <rect
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            rx="6"
            fill="#f8fafc"
            stroke="#cbd5e1"
            strokeWidth="1.2"
          />
          <text
            x={b.x + b.w / 2}
            y={b.y + 24}
            textAnchor="middle"
            className="fill-slate-900 text-[12px] font-semibold"
            style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}
          >
            {b.title}
          </text>
          <text
            x={b.x + b.w / 2}
            y={b.y + 41}
            textAnchor="middle"
            className="fill-slate-500 text-[10px]"
            style={{ fontFamily: 'JetBrains Mono, monospace' }}
          >
            {b.sub}
          </text>
        </g>
      ))}
    </svg>
  );
}

export function ResumeBriefView({ snapshot }: { snapshot: EngineSnapshot }) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const latestRun = snapshot.benchmarks[0];
  const { metrics } = snapshot;

  const bullets = [
    {
      id: 'b1',
      label: 'Systems & Data Structures',
      text: latestRun
        ? `Built QuorumQ, a full-stack priority job queue in TypeScript/Node.js backed by a custom Binary Min-Heap (O(log n) enqueue/dequeue with deterministic FIFO tie-breaking), processing ${metrics.totalCompleted} jobs across ${snapshot.config.workerConcurrency} concurrent workers at ${latestRun.p50Ms}ms p50 / ${latestRun.p95Ms}ms p95 latency.`
        : `Built QuorumQ, a full-stack priority job queue in TypeScript/Node.js backed by a custom Binary Min-Heap (O(log n) enqueue/dequeue with deterministic FIFO tie-breaking), supporting delayed scheduling and bounded worker concurrency (1–16 workers).`,
    },
    {
      id: 'b2',
      label: 'Traffic Shaping & Multi-Tenancy',
      text: latestRun
        ? `Implemented dual-mode multi-tenant rate limiting (Token Bucket & Sliding Window Log) and TTL-based idempotency deduplication, shedding ${latestRun.rateLimited} burst requests (HTTP 429) and eliminating ${latestRun.deduplicated} duplicate executions during a ${latestRun.totalRequests}-request noisy-neighbor test.`
        : `Implemented dual-mode multi-tenant rate limiting (Token Bucket vs. Sliding Window Log) and TTL-based idempotency deduplication to isolate noisy neighbors via HTTP 429 backpressure and prevent duplicate side effects on client retries.`,
    },
    {
      id: 'b3',
      label: 'Fault Tolerance & Observability',
      text: `Engineered a 3-state Circuit Breaker FSM (CLOSED / OPEN / HALF_OPEN), exponential backoff retries with full jitter, Dead Letter Queue replay APIs, and a real-time Server-Sent Events (SSE) telemetry pipeline tracking rolling p50/p95/p99 latency histograms across ${metrics.totalIngress} ingress events.`,
    },
  ];

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  };

  const fullBlock = bullets.map((b) => `• ${b.text}`).join('\n');

  const tradeoffs = [
    {
      q: 'Why a Binary Min-Heap instead of sorting an array or using a linked list?',
      a: 'Keeping a sorted array makes inserts O(n) due to shifting; scanning an unsorted list makes pops O(n). A binary min-heap delivers O(log n) enqueue and O(log n) dequeue with O(1) peek and contiguous memory locality—plus a monotonic sequence number guarantees strict FIFO ordering on priority ties.',
    },
    {
      q: 'Token Bucket vs. Sliding Window Log: what is the trade-off?',
      a: 'Token Bucket uses O(1) time and O(1) memory per tenant and naturally absorbs short bursts. Sliding Window Log stores exact timestamps (O(k) memory) to eliminate boundary-burst leakage at window edges. QuorumQ lets you toggle both live under identical traffic to measure the exact difference.',
    },
    {
      q: 'Why full jitter on exponential backoff?',
      a: 'Plain exponential backoff causes synchronized retry storms ("thundering herd") when a downstream service recovers. Sampling delay uniformly from [0, min(cap, base * 2^attempt)] decorrelates retries across workers and smooths recovery load.',
    },
    {
      q: 'How would you scale this to 100k jobs/sec in production?',
      a: 'Move the priority queue to partitioned Kafka topics or Redis Streams/Sorted Sets, store durable state in Postgres using SELECT ... FOR UPDATE SKIP LOCKED for multi-node lease acquisition, share rate-limit state via Redis Lua scripts for atomicity, and publish metrics to Prometheus + OpenTelemetry.',
    },
  ];

  return (
    <div className="space-y-6">
      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="mb-3">
          <h3 className="text-sm font-semibold text-slate-900">System Architecture</h3>
          <p className="text-xs text-slate-500">
            End-to-end request lifecycle running live inside the Express + TypeScript backend
          </p>
        </div>
        <div className="overflow-x-auto pt-2">
          <ArchitectureDiagram />
        </div>
      </section>

      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Copy-Ready Resume Bullets (XYZ Formula)</h3>
            <p className="text-xs text-slate-500">
              {latestRun
                ? `Populated with measured metrics from benchmark run ${latestRun.id}`
                : 'Run a benchmark in Load Lab to automatically embed measured numbers into these bullets'}
            </p>
          </div>
          <button
            onClick={() => void copyText('all', fullBlock)}
            className="px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedKey === 'all' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedKey === 'all' ? 'Copied All' : 'Copy All Bullets'}
          </button>
        </div>

        <div className="divide-y divide-slate-200">
          {bullets.map((b) => (
            <div key={b.id} className="py-4 flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-medium text-slate-500">{b.label}</div>
                <p className="text-sm text-slate-900 leading-relaxed max-w-4xl">{b.text}</p>
              </div>
              <button
                onClick={() => void copyText(b.id, b.text)}
                className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedKey === b.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === b.id ? 'Copied' : 'Copy'}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">Screening &amp; System Design Talking Points</h3>
          <p className="text-xs text-slate-500">
            Concise answers to the exact architectural follow-up questions interviewers ask about QuorumQ
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5 divide-y md:divide-y-0 divide-slate-100">
          {tradeoffs.map((item) => (
            <div key={item.q} className="pt-4 md:pt-0">
              <h4 className="text-sm font-semibold text-slate-900">{item.q}</h4>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">{item.a}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
