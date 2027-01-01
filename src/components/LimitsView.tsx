import type { CircuitState, EngineConfig, EngineSnapshot, RateLimitAlgorithm } from '../api.ts';

export function LimitsView({
  snapshot,
  onUpdateConfig,
  onForceCircuit,
  onTriggerHotspot,
}: {
  snapshot: EngineSnapshot;
  onUpdateConfig: (patch: Partial<EngineConfig>) => Promise<void>;
  onForceCircuit: (state: CircuitState) => Promise<void>;
  onTriggerHotspot: () => Promise<void>;
}) {
  const { config, tenants, circuit } = snapshot;

  const setAlgorithm = (algorithm: RateLimitAlgorithm) => {
    void onUpdateConfig({ algorithm });
  };

  return (
    <div className="space-y-6">
      {/* Algorithm Switch & Sliders */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 border border-slate-200 bg-white rounded-lg p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Rate Limiter Configuration</h3>
              <p className="text-xs text-slate-500">
                Switch algorithms live and compare burst behavior per tenant
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              <button
                onClick={() => setAlgorithm('token_bucket')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  config.algorithm === 'token_bucket'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Token Bucket
              </button>
              <button
                onClick={() => setAlgorithm('sliding_window')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  config.algorithm === 'sliding_window'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sliding Window Log
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-2 border-t border-slate-200">
            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label className="font-medium text-slate-700">Capacity / Max Requests</label>
                <span className="font-mono tabular-nums text-slate-900">{config.rateLimitCapacity}</span>
              </div>
              <input
                type="range"
                min={4}
                max={80}
                step={2}
                value={config.rateLimitCapacity}
                onChange={(e) => void onUpdateConfig({ rateLimitCapacity: Number(e.target.value) })}
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label className="font-medium text-slate-700">Refill Rate (Token Bucket)</label>
                <span className="font-mono tabular-nums text-slate-900">
                  {config.rateLimitRefillPerSec}/sec
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={40}
                step={1}
                value={config.rateLimitRefillPerSec}
                onChange={(e) =>
                  void onUpdateConfig({ rateLimitRefillPerSec: Number(e.target.value) })
                }
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label className="font-medium text-slate-700">Sliding Window Size</label>
                <span className="font-mono tabular-nums text-slate-900">
                  {(config.slidingWindowMs / 1000).toFixed(1)}s
                </span>
              </div>
              <input
                type="range"
                min={1000}
                max={15000}
                step={500}
                value={config.slidingWindowMs}
                onChange={(e) => void onUpdateConfig({ slidingWindowMs: Number(e.target.value) })}
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label className="font-medium text-slate-700">Worker Concurrency</label>
                <span className="font-mono tabular-nums text-slate-900">
                  {config.workerConcurrency} workers
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={12}
                step={1}
                value={config.workerConcurrency}
                onChange={(e) => void onUpdateConfig({ workerConcurrency: Number(e.target.value) })}
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label className="font-medium text-slate-700">Downstream Fault Injection</label>
                <span className="font-mono tabular-nums text-slate-900">
                  {Math.round(config.faultInjectionRate * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={80}
                step={5}
                value={Math.round(config.faultInjectionRate * 100)}
                onChange={(e) =>
                  void onUpdateConfig({ faultInjectionRate: Number(e.target.value) / 100 })
                }
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <label className="font-medium text-slate-700">Base Worker Latency</label>
                <span className="font-mono tabular-nums text-slate-900">
                  {config.baseJobLatencyMs}ms
                </span>
              </div>
              <input
                type="range"
                min={40}
                max={600}
                step={20}
                value={config.baseJobLatencyMs}
                onChange={(e) => void onUpdateConfig({ baseJobLatencyMs: Number(e.target.value) })}
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-4">
            <p className="text-xs text-slate-500">
              {config.algorithm === 'token_bucket'
                ? 'Token Bucket uses O(1) memory per tenant and allows controlled bursts up to capacity.'
                : 'Sliding Window Log stores exact timestamps for zero boundary-burst leakage.'}
            </p>
            <button
              onClick={() => void onTriggerHotspot()}
              className="px-3.5 py-2 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Simulate Hotspot Burst
            </button>
          </div>
        </div>

        {/* Circuit Breaker Control */}
        <div className="lg:col-span-5 border border-slate-200 bg-white rounded-lg p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Circuit Breaker FSM</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Protects downstream dependencies by failing fast during sustained outages
            </p>

            <div className="mt-5 grid grid-cols-3 gap-2">
              {(['CLOSED', 'OPEN', 'HALF_OPEN'] as const).map((st) => {
                const active = circuit.state === st;
                const activeStyle =
                  st === 'CLOSED'
                    ? 'border-green-600 bg-green-50 text-green-800'
                    : st === 'OPEN'
                      ? 'border-red-600 bg-red-50 text-red-800'
                      : 'border-amber-600 bg-amber-50 text-amber-800';
                return (
                  <button
                    key={st}
                    onClick={() => void onForceCircuit(st)}
                    className={`py-2.5 px-2 text-xs font-mono font-semibold border rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? activeStyle
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {st}
                  </button>
                );
              })}
            </div>

            <div className="mt-5 divide-y divide-slate-100 text-xs">
              <div className="py-2 flex justify-between">
                <span className="text-slate-600">Consecutive failures</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {circuit.consecutiveFailures} / {circuit.failureThreshold}
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-600">30s window outcomes</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {circuit.windowFailures} failed · {circuit.windowTotal} total
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-600">Cooldown duration</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {(circuit.cooldownMs / 1000).toFixed(1)}s
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-600">Half-open probes passed</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {circuit.halfOpenSuccesses} / {circuit.halfOpenRequired}
                </span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-600">Total trips since boot</span>
                <span className="font-mono tabular-nums text-slate-900">{circuit.totalTrips}</span>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-slate-200 space-y-3">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <label className="font-medium text-slate-700">Trip Threshold</label>
                <span className="font-mono tabular-nums text-slate-900">
                  {config.circuitFailureThreshold} failures
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={12}
                step={1}
                value={config.circuitFailureThreshold}
                onChange={(e) =>
                  void onUpdateConfig({ circuitFailureThreshold: Number(e.target.value) })
                }
                className="w-full accent-blue-700 cursor-pointer"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Per-Tenant Quota Table */}
      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">Per-Tenant Quota State</h3>
          <p className="text-xs text-slate-500">
            Live bucket levels and rolling-window usage isolating noisy neighbors
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2 pr-4">Tenant</th>
                <th className="py-2 pr-4">Capacity Utilization</th>
                <th className="py-2 pr-4 text-right">Tokens Left</th>
                <th className="py-2 pr-4 text-right">Window Hits</th>
                <th className="py-2 pr-4 text-right">Allowed</th>
                <th className="py-2 text-right">Rejected (429)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
              {tenants.map((t) => {
                const ratio =
                  config.algorithm === 'token_bucket'
                    ? Math.max(0, Math.min(100, (t.availableTokens / Math.max(1, t.capacity)) * 100))
                    : Math.max(
                        0,
                        Math.min(100, ((t.capacity - t.windowCount) / Math.max(1, t.capacity)) * 100),
                      );
                const low = ratio < 25;
                return (
                  <tr key={t.tenantId} className="hover:bg-slate-50">
                    <td className="py-3 pr-4 font-semibold text-slate-900">{t.tenantId}</td>
                    <td className="py-3 pr-4 w-56">
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-transform duration-150 origin-left ${
                            low ? 'bg-red-600' : 'bg-blue-600'
                          }`}
                          style={{ width: `${ratio}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-right text-slate-700">
                      {t.availableTokens.toFixed(1)} / {t.capacity}
                    </td>
                    <td className="py-3 pr-4 text-right text-slate-700">
                      {t.windowCount} / {t.capacity}
                    </td>
                    <td className="py-3 pr-4 text-right text-green-700">{t.allowed}</td>
                    <td className={`py-3 text-right ${t.rejected > 0 ? 'text-red-700 font-semibold' : 'text-slate-400'}`}>
                      {t.rejected}
                    </td>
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
