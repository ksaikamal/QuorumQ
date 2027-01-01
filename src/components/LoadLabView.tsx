import { useState } from 'react';
import type { EngineSnapshot, RateLimitAlgorithm } from '../api.ts';

export function LoadLabView({
  snapshot,
  onRunBenchmark,
}: {
  snapshot: EngineSnapshot;
  onRunBenchmark: (payload: {
    totalRequests: number;
    duplicateRatio: number;
    faultInjectionRate: number;
    algorithm: RateLimitAlgorithm;
    tenantSpread: 'balanced' | 'hotspot';
  }) => Promise<void>;
}) {
  const [totalRequests, setTotalRequests] = useState(60);
  const [duplicateRatio, setDuplicateRatio] = useState(20);
  const [faultInjectionRate, setFaultInjectionRate] = useState(15);
  const [algorithm, setAlgorithm] = useState<RateLimitAlgorithm>(snapshot.config.algorithm);
  const [tenantSpread, setTenantSpread] = useState<'balanced' | 'hotspot'>('hotspot');
  const [running, setRunning] = useState(false);

  const handleRun = async () => {
    setRunning(true);
    try {
      await onRunBenchmark({
        totalRequests,
        duplicateRatio: duplicateRatio / 100,
        faultInjectionRate: faultInjectionRate / 100,
        algorithm,
        tenantSpread,
      });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">Load &amp; Chaos Benchmark Runner</h3>
          <p className="text-xs text-slate-500">
            Fires real ingress bursts through idempotency deduplication, rate limiting, min-heap queueing, and circuit breaking
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-end">
          <div className="md:col-span-3">
            <div className="flex justify-between text-xs mb-1.5">
              <label className="font-medium text-slate-700">Burst Requests</label>
              <span className="font-mono tabular-nums text-slate-900">{totalRequests}</span>
            </div>
            <input
              type="range"
              min={20}
              max={180}
              step={10}
              value={totalRequests}
              onChange={(e) => setTotalRequests(Number(e.target.value))}
              className="w-full accent-blue-700 cursor-pointer"
            />
          </div>

          <div className="md:col-span-3">
            <div className="flex justify-between text-xs mb-1.5">
              <label className="font-medium text-slate-700">Duplicate Key Ratio</label>
              <span className="font-mono tabular-nums text-slate-900">{duplicateRatio}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={50}
              step={5}
              value={duplicateRatio}
              onChange={(e) => setDuplicateRatio(Number(e.target.value))}
              className="w-full accent-blue-700 cursor-pointer"
            />
          </div>

          <div className="md:col-span-3">
            <div className="flex justify-between text-xs mb-1.5">
              <label className="font-medium text-slate-700">Fault Injection</label>
              <span className="font-mono tabular-nums text-slate-900">{faultInjectionRate}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={60}
              step={5}
              value={faultInjectionRate}
              onChange={(e) => setFaultInjectionRate(Number(e.target.value))}
              className="w-full accent-blue-700 cursor-pointer"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Algorithm</label>
            <select
              value={algorithm}
              onChange={(e) => setAlgorithm(e.target.value as RateLimitAlgorithm)}
              className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-md bg-white text-slate-900"
            >
              <option value="token_bucket">Token Bucket</option>
              <option value="sliding_window">Sliding Window Log</option>
            </select>
          </div>

          <div className="md:col-span-6">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Traffic Pattern</label>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
              <button
                onClick={() => setTenantSpread('balanced')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                  tenantSpread === 'balanced'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Balanced (25% / tenant)
              </button>
              <button
                onClick={() => setTenantSpread('hotspot')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                  tenantSpread === 'hotspot'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Noisy Neighbor (60% billing)
              </button>
            </div>
          </div>

          <div className="md:col-span-6 flex md:justify-end">
            <button
              onClick={() => void handleRun()}
              disabled={running}
              className="h-9 px-5 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {running ? 'Running Benchmark...' : `Run ${totalRequests}-Request Benchmark`}
            </button>
          </div>
        </div>
      </section>

      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">Recorded Benchmark Runs</h3>
          <p className="text-xs text-slate-500">
            Measured metrics are automatically injected into your Resume Brief bullet points
          </p>
        </div>

        {snapshot.benchmarks.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No benchmark runs recorded yet. Run your first burst above to capture real throughput, throttling, deduplication, and tail-latency numbers.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2 pr-3">Run</th>
                  <th className="py-2 pr-3">Algorithm</th>
                  <th className="py-2 pr-3 text-right">Requests</th>
                  <th className="py-2 pr-3 text-right">Accepted</th>
                  <th className="py-2 pr-3 text-right">429 Throttled</th>
                  <th className="py-2 pr-3 text-right">Deduped</th>
                  <th className="py-2 pr-3 text-right">p50 / p95 / p99</th>
                  <th className="py-2 text-right">Fault %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                {snapshot.benchmarks.map((run) => (
                  <tr key={run.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-medium text-slate-900">{run.id}</td>
                    <td className="py-2.5 pr-3 text-slate-700">
                      {run.algorithm === 'token_bucket' ? 'Token Bucket' : 'Sliding Window'}
                    </td>
                    <td className="py-2.5 pr-3 text-right text-slate-900">{run.totalRequests}</td>
                    <td className="py-2.5 pr-3 text-right text-green-700">{run.accepted}</td>
                    <td className="py-2.5 pr-3 text-right text-red-700">{run.rateLimited}</td>
                    <td className="py-2.5 pr-3 text-right text-amber-700">{run.deduplicated}</td>
                    <td className="py-2.5 pr-3 text-right text-slate-700">
                      {run.p50Ms} / {run.p95Ms} / {run.p99Ms}ms
                    </td>
                    <td className="py-2.5 text-right text-slate-500">
                      {Math.round(run.faultInjectionRate * 100)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
