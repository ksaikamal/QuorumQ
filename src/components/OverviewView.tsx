import { ArrowRight, RotateCcw } from 'lucide-react';
import type { EngineSnapshot } from '../api.ts';
import { LatencyHistogramChart, ThroughputChart } from './TelemetryCharts.tsx';

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function OverviewView({
  snapshot,
  onNavigate,
  onQuickBurst,
  onReset,
  busy,
}: {
  snapshot: EngineSnapshot;
  onNavigate: (tab: 'queue' | 'limits' | 'dlq' | 'benchmarks' | 'brief') => void;
  onQuickBurst: () => void;
  onReset: () => void;
  busy: boolean;
}) {
  const { metrics, circuit, workers, events, config } = snapshot;

  const circuitTextTone =
    circuit.state === 'CLOSED'
      ? 'text-green-700'
      : circuit.state === 'HALF_OPEN'
        ? 'text-amber-700'
        : 'text-red-700';

  const kpis = [
    {
      label: 'Throughput',
      value: `${metrics.throughputRps.toFixed(1)}`,
      unit: 'jobs/s',
      sub: `${metrics.totalCompleted} completed · ${metrics.totalIngress} total ingress`,
    },
    {
      label: 'Tail Latency',
      value: `${metrics.p95Ms}`,
      unit: 'ms p95',
      sub: `p50 ${metrics.p50Ms}ms · p99 ${metrics.p99Ms}ms`,
    },
    {
      label: 'Delivery Rate',
      value: `${metrics.successRate.toFixed(1)}%`,
      unit: 'resolved',
      sub: `${metrics.totalRetried} retries · ${metrics.dlqCount} in dead letter`,
    },
    {
      label: 'Ingress Shields',
      value: `${metrics.totalRateLimited + metrics.totalDeduplicated}`,
      unit: 'blocked',
      sub: `${metrics.totalRateLimited} throttled · ${metrics.totalDeduplicated} deduped`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPI strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-slate-200 bg-white rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        {kpis.map((item) => (
          <div key={item.label} className="p-5">
            <div className="text-xs font-medium text-slate-500">{item.label}</div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-semibold tracking-tight text-slate-900 font-mono tabular-nums">
                {item.value}
              </span>
              <span className="text-xs text-slate-500">{item.unit}</span>
            </div>
            <div className="mt-1.5 text-xs text-slate-500 tabular-nums">{item.sub}</div>
          </div>
        ))}
      </section>

      {/* Primary telemetry split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8 border border-slate-200 bg-white rounded-lg p-5">
          <ThroughputChart data={snapshot.timeSeries} />
        </div>
        <div className="lg:col-span-4 border border-slate-200 bg-white rounded-lg p-5">
          <LatencyHistogramChart
            buckets={snapshot.latencyHistogram}
            p50={metrics.p50Ms}
            p95={metrics.p95Ms}
            p99={metrics.p99Ms}
          />
        </div>
      </section>

      {/* Worker Pool + Circuit Breaker */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 border border-slate-200 bg-white rounded-lg p-5">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Worker Pool</h3>
              <p className="text-xs text-slate-500">
                {metrics.processingCount} of {config.workerConcurrency} workers executing · {metrics.queuedCount} waiting in heap
              </p>
            </div>
            <button
              onClick={() => onNavigate('queue')}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Inspect queue
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2 pr-3">Worker</th>
                  <th className="py-2 pr-3">State</th>
                  <th className="py-2 pr-3">Active Task</th>
                  <th className="py-2 pr-3 text-right">Completed</th>
                  <th className="py-2 text-right">Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                {workers.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-medium text-slate-900">{w.id}</td>
                    <td className={`py-2.5 pr-3 ${w.busy ? 'text-blue-700 font-medium' : 'text-slate-500'}`}>
                      {w.busy ? 'Processing' : 'Idle'}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700 truncate max-w-[220px]">
                      {w.busy ? `${w.currentJobType} (${w.currentTenant})` : '—'}
                    </td>
                    <td className="py-2.5 pr-3 text-right text-slate-700">{w.processedCount}</td>
                    <td className={`py-2.5 text-right ${w.failedCount > 0 ? 'text-red-700' : 'text-slate-400'}`}>
                      {w.failedCount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 border border-slate-200 bg-white rounded-lg p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Circuit Breaker</h3>
                <p className="text-xs text-slate-500">Finite state protection for downstream workers</p>
              </div>
              <button
                onClick={() => onNavigate('limits')}
                className="text-xs font-medium text-blue-700 hover:text-blue-800 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Tune limits
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="border-t border-b border-slate-200 py-4 flex items-baseline justify-between gap-4">
              <div>
                <div className="text-xs text-slate-500">Current State</div>
                <div className={`mt-1 text-xl font-semibold font-mono ${circuitTextTone}`}>
                  {circuit.state}
                </div>
              </div>
              <div className="text-right text-xs font-mono tabular-nums text-slate-600">
                <div>Failure streak {circuit.consecutiveFailures}/{circuit.failureThreshold}</div>
                <div className="mt-0.5">
                  30s error rate {(circuit.windowErrorRate * 100).toFixed(1)}% · {circuit.totalTrips} trips
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-2 text-xs text-slate-600">
              <div className="flex justify-between">
                <span>Active rate limiter</span>
                <span className="font-mono text-slate-900">
                  {config.algorithm === 'token_bucket' ? 'Token Bucket' : 'Sliding Window Log'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Quota / burst capacity</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {config.rateLimitCapacity} req · {config.rateLimitRefillPerSec}/s refill
                </span>
              </div>
              <div className="flex justify-between">
                <span>Fault injection rate</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {Math.round(config.faultInjectionRate * 100)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span>Idempotency keys cached</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {metrics.idempotencyCacheSize}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-200 flex flex-wrap items-center gap-2.5">
            <button
              onClick={onQuickBurst}
              disabled={busy}
              className="px-3.5 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Send 40-Job Burst
            </button>
            <button
              onClick={() => onNavigate('brief')}
              className="px-3.5 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              View Resume Brief
            </button>
            <button
              onClick={onReset}
              disabled={busy}
              className="ml-auto px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          </div>
        </div>
      </section>

      {/* Event Feed */}
      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="flex items-center justify-between gap-4 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Engine Event Stream</h3>
            <p className="text-xs text-slate-500">Live Server-Sent Events emitted by ingress, scheduler, and circuit breaker</p>
          </div>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            Showing {Math.min(10, events.length)} of {events.length} events
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <tbody className="divide-y divide-slate-100 text-xs">
              {events.slice(0, 10).map((evt) => {
                const levelColor =
                  evt.level === 'error'
                    ? 'text-red-700'
                    : evt.level === 'warn'
                      ? 'text-amber-700'
                      : 'text-slate-500';
                return (
                  <tr key={evt.id} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-mono tabular-nums text-slate-500 whitespace-nowrap w-20">
                      {formatTime(evt.ts)}
                    </td>
                    <td className={`py-2 pr-3 font-mono font-medium whitespace-nowrap w-28 ${levelColor}`}>
                      {evt.category}
                    </td>
                    <td className="py-2 text-slate-700">{evt.message}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
