import { useEffect, useState } from 'react';
import {
  Activity,
  FileText,
  Gauge,
  Inbox,
  Layers,
  Menu,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  cancelJob,
  enqueueJob,
  fetchSnapshot,
  purgeDlq,
  replayAllDlq,
  replayDlqJob,
  resetEngine,
  runBenchmark,
  setCircuitState,
  updateConfig,
  type CircuitState,
  type EngineConfig,
  type EngineSnapshot,
  type JobPriority,
  type RateLimitAlgorithm,
} from './api.ts';
import { DlqView } from './components/DlqView.tsx';
import { LimitsView } from './components/LimitsView.tsx';
import { LoadLabView } from './components/LoadLabView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { QueueView } from './components/QueueView.tsx';
import { ResumeBriefView } from './components/ResumeBriefView.tsx';

type NavTab = 'overview' | 'queue' | 'limits' | 'dlq' | 'benchmarks' | 'brief';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  title: string;
  icon: typeof Activity;
}> = [
  { id: 'overview', label: 'Overview', title: 'Engine Overview', icon: Activity },
  { id: 'queue', label: 'Queue & Heap', title: 'Priority Queue & Binary Min-Heap', icon: Layers },
  { id: 'limits', label: 'Rate Limiter', title: 'Rate Limiter & Circuit Breaker', icon: ShieldAlert },
  { id: 'dlq', label: 'Dead Letter', title: 'Dead Letter Queue', icon: Inbox },
  { id: 'benchmarks', label: 'Load Lab', title: 'Load & Chaos Benchmark Lab', icon: Gauge },
  { id: 'brief', label: 'Resume Brief', title: 'Architecture & Resume Brief', icon: FileText },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  useEffect(() => {
    let active = true;
    let pollTimer: number | undefined;
    let stream: EventSource | null = null;

    const loadInitial = async () => {
      try {
        const snap = await fetchSnapshot();
        if (active) {
          setSnapshot(snap);
          setError(null);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to reach engine API');
        }
      }
    };

    void loadInitial();

    try {
      stream = new EventSource('/api/stream');
      stream.onmessage = (event) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(event.data) as EngineSnapshot;
          setSnapshot(parsed);
          setError(null);
        } catch {
          // Ignore malformed frame
        }
      };
      stream.onerror = () => {
        if (!pollTimer && active) {
          pollTimer = window.setInterval(() => {
            void loadInitial();
          }, 1500);
        }
      };
    } catch {
      pollTimer = window.setInterval(() => {
        void loadInitial();
      }, 1500);
    }

    return () => {
      active = false;
      stream?.close();
      if (pollTimer) window.clearInterval(pollTimer);
    };
  }, []);

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  const handleQuickBurst = async () => {
    setBusy(true);
    try {
      const res = await runBenchmark({
        totalRequests: 40,
        duplicateRatio: 0.15,
        faultInjectionRate: snapshot?.config.faultInjectionRate ?? 0.12,
        algorithm: snapshot?.config.algorithm ?? 'token_bucket',
        tenantSpread: 'balanced',
      });
      setSnapshot(res.snapshot);
      showToast(
        `Burst sent: ${res.run.accepted} accepted, ${res.run.rateLimited} throttled, ${res.run.deduplicated} deduped.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run burst');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = async () => {
    if (!snapshot) return;
    setBusy(true);
    try {
      const next = !snapshot.config.paused;
      const res = await updateConfig({ paused: next });
      setSnapshot(res.snapshot);
      showToast(next ? 'Worker dispatch paused.' : 'Worker dispatch resumed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    try {
      const res = await resetEngine();
      setSnapshot(res.snapshot);
      showToast('Engine state cleared and reset.');
    } finally {
      setBusy(false);
    }
  };

  const handleEnqueue = async (payload: {
    tenantId: string;
    jobType: string;
    priority: JobPriority;
    payloadSummary: string;
    idempotencyKey?: string;
    delayMs?: number;
  }) => {
    const res = await enqueueJob(payload);
    setSnapshot(res.snapshot);
    return { outcome: res.outcome, reason: res.reason };
  };

  const handleCancel = async (jobId: string) => {
    const res = await cancelJob(jobId);
    setSnapshot(res.snapshot);
    showToast(`Cancelled ${jobId}.`);
  };

  const handleUpdateConfig = async (patch: Partial<EngineConfig>) => {
    const res = await updateConfig(patch);
    setSnapshot(res.snapshot);
  };

  const handleForceCircuit = async (state: CircuitState) => {
    const res = await setCircuitState(state);
    setSnapshot(res.snapshot);
    showToast(`Circuit breaker set to ${state}.`);
  };

  const handleTriggerHotspot = async () => {
    const res = await runBenchmark({
      totalRequests: 60,
      duplicateRatio: 0.1,
      faultInjectionRate: snapshot?.config.faultInjectionRate ?? 0.15,
      algorithm: snapshot?.config.algorithm ?? 'token_bucket',
      tenantSpread: 'hotspot',
    });
    setSnapshot(res.snapshot);
    showToast(`Hotspot burst complete: ${res.run.rateLimited} requests throttled (HTTP 429).`);
  };

  const handleReplayDlq = async (jobId: string) => {
    const res = await replayDlqJob(jobId);
    setSnapshot(res.snapshot);
    showToast(`Replayed ${jobId} into priority heap.`);
  };

  const handleReplayAll = async () => {
    const res = await replayAllDlq();
    setSnapshot(res.snapshot);
    showToast(`Replayed ${res.replayed} jobs from Dead Letter Queue.`);
  };

  const handlePurgeDlq = async () => {
    const res = await purgeDlq();
    setSnapshot(res.snapshot);
    showToast(`Purged ${res.purged} jobs from Dead Letter Queue.`);
  };

  const handleRunBenchmark = async (payload: {
    totalRequests: number;
    duplicateRatio: number;
    faultInjectionRate: number;
    algorithm: RateLimitAlgorithm;
    tenantSpread: 'balanced' | 'hotspot';
  }) => {
    const res = await runBenchmark(payload);
    setSnapshot(res.snapshot);
    showToast(`Benchmark ${res.run.id} recorded (${res.run.accepted} accepted, ${res.run.rateLimited} throttled).`);
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 border-r border-slate-200 bg-white">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <button
            onClick={() => setActiveTab('overview')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}
          >
            QuorumQ
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const dlqCount = item.id === 'dlq' ? snapshot?.metrics.dlqCount ?? 0 : 0;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </span>
                {dlqCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-red-700 font-semibold">
                    {dlqCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-1">
          <div className="font-medium text-slate-700">Portfolio Showcase</div>
          <div>TypeScript · Express · SSE</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="w-64 h-full bg-white border-r border-slate-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
              <span
                className="text-lg font-bold tracking-tight text-slate-900"
                style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}
              >
                QuorumQ
              </span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors ${
                      active
                        ? 'bg-blue-50 text-blue-800'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 sm:px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="hidden sm:inline text-slate-400">QuorumQ</span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <span className="font-semibold text-slate-900 truncate">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void handleTogglePause()}
              disabled={!snapshot || busy}
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 bg-white rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {snapshot?.config.paused ? 'Resume Queue' : 'Pause Queue'}
            </button>
            <button
              onClick={() => void handleQuickBurst()}
              disabled={!snapshot || busy}
              className="px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Run Burst
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1360px] w-full mx-auto">
          <div className="mb-5">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
              {currentNav.title}
            </h1>
            {activeTab === 'overview' && (
              <p className="mt-1 text-sm text-slate-600 max-w-3xl">
                Distributed priority job queue, multi-tenant rate limiter, circuit breaker, and real-time telemetry console built to stand out in product-company screenings.
              </p>
            )}
          </div>

          {error && (
            <div className="mb-5 p-3.5 border border-red-200 bg-red-50 rounded-md text-xs text-red-800">
              Unable to sync with backend: {error}
            </div>
          )}

          {toast && (
            <div className="mb-5 px-3.5 py-2.5 border border-blue-200 bg-blue-50 rounded-md text-xs font-medium text-blue-900">
              {toast}
            </div>
          )}

          {!snapshot ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((k) => (
                <div
                  key={k}
                  className="h-28 border border-slate-200 bg-white rounded-lg p-5 animate-pulse"
                >
                  <div className="h-3 w-20 bg-slate-200 rounded" />
                  <div className="mt-4 h-7 w-24 bg-slate-200 rounded" />
                </div>
              ))}
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  snapshot={snapshot}
                  onNavigate={setActiveTab}
                  onQuickBurst={() => void handleQuickBurst()}
                  onReset={() => void handleReset()}
                  busy={busy}
                />
              )}
              {activeTab === 'queue' && (
                <QueueView
                  snapshot={snapshot}
                  onEnqueue={handleEnqueue}
                  onCancel={handleCancel}
                />
              )}
              {activeTab === 'limits' && (
                <LimitsView
                  snapshot={snapshot}
                  onUpdateConfig={handleUpdateConfig}
                  onForceCircuit={handleForceCircuit}
                  onTriggerHotspot={handleTriggerHotspot}
                />
              )}
              {activeTab === 'dlq' && (
                <DlqView
                  snapshot={snapshot}
                  onReplay={handleReplayDlq}
                  onReplayAll={handleReplayAll}
                  onPurge={handlePurgeDlq}
                />
              )}
              {activeTab === 'benchmarks' && (
                <LoadLabView snapshot={snapshot} onRunBenchmark={handleRunBenchmark} />
              )}
              {activeTab === 'brief' && <ResumeBriefView snapshot={snapshot} />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
