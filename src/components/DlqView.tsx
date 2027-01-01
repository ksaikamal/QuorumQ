import { RotateCcw, Trash2 } from 'lucide-react';
import type { EngineSnapshot } from '../api.ts';

function formatClock(ts?: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function DlqView({
  snapshot,
  onReplay,
  onReplayAll,
  onPurge,
}: {
  snapshot: EngineSnapshot;
  onReplay: (jobId: string) => Promise<void>;
  onReplayAll: () => Promise<void>;
  onPurge: () => Promise<void>;
}) {
  const { dlqJobs } = snapshot;

  return (
    <div className="space-y-6">
      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Dead Letter Queue</h3>
            <p className="text-xs text-slate-500">
              Jobs that exhausted all retry attempts with full-jitter exponential backoff
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => void onReplayAll()}
              disabled={dlqJobs.length === 0}
              className="px-3 py-1.5 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Replay All ({dlqJobs.length})
            </button>
            <button
              onClick={() => void onPurge()}
              disabled={dlqJobs.length === 0}
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Purge
            </button>
          </div>
        </div>

        {dlqJobs.length === 0 ? (
          <div className="py-12 text-center">
            <div className="text-sm font-medium text-slate-900">Dead Letter Queue is clean</div>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Increase downstream fault injection in Rate Limiter &amp; Faults and send a burst to observe retries and DLQ capture.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {dlqJobs.map((job) => (
              <div key={job.id} className="py-4 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                    <span className="font-semibold text-slate-900">{job.id}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-700">{job.tenantId}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-700">{job.jobType}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-red-700 font-medium">
                      Failed {job.attempts}/{job.maxAttempts} attempts
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-500">{formatClock(job.completedAt)}</span>
                  </div>
                  <p className="text-xs text-slate-700">{job.payloadSummary}</p>
                  {job.lastError && (
                    <p className="text-xs font-mono text-red-700">{job.lastError}</p>
                  )}
                </div>

                <button
                  onClick={() => void onReplay(job.id)}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer self-start"
                >
                  Replay Job
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
