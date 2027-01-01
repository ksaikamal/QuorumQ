import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { EngineSnapshot, JobPriority, JobRecord } from '../api.ts';
import { MinHeapVisualizer } from './TelemetryCharts.tsx';

function formatClock(ts?: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function QueueView({
  snapshot,
  onEnqueue,
  onCancel,
}: {
  snapshot: EngineSnapshot;
  onEnqueue: (payload: {
    tenantId: string;
    jobType: string;
    priority: JobPriority;
    payloadSummary: string;
    idempotencyKey?: string;
    delayMs?: number;
  }) => Promise<{ outcome: string; reason?: string }>;
  onCancel: (jobId: string) => Promise<void>;
}) {
  const [tenantId, setTenantId] = useState('billing');
  const [jobType, setJobType] = useState('invoice.settle');
  const [priority, setPriority] = useState<JobPriority>(0);
  const [payloadSummary, setPayloadSummary] = useState('Charge subscription invoice #INV-2041');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [delayMs, setDelayMs] = useState(0);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [submitNotice, setSubmitNotice] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [selectedJob, setSelectedJob] = useState<JobRecord | null>(null);

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.recentJobs.filter((j) => {
      if (statusFilter !== 'all' && j.status !== statusFilter) return false;
      if (!q) return true;
      return (
        j.id.toLowerCase().includes(q) ||
        j.tenantId.toLowerCase().includes(q) ||
        j.jobType.toLowerCase().includes(q) ||
        j.payloadSummary.toLowerCase().includes(q)
      );
    });
  }, [snapshot.recentJobs, statusFilter, search]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await onEnqueue({
        tenantId,
        jobType,
        priority,
        payloadSummary,
        idempotencyKey: idempotencyKey.trim() || undefined,
        delayMs,
      });
      if (res.outcome === 'accepted') {
        setSubmitNotice({
          tone: 'ok',
          text: 'Admitted to Binary Min-Heap queue. Submit again with the same Idempotency Key to verify deduplication.',
        });
      } else if (res.outcome === 'deduplicated') {
        setSubmitNotice({
          tone: 'warn',
          text: `Deduplicated — ${res.reason ?? 'matching idempotency key already seen inside TTL window'}.`,
        });
      } else {
        setSubmitNotice({
          tone: 'err',
          text: `HTTP 429 Rate Limited — ${res.reason ?? 'tenant quota exhausted'}.`,
        });
      }
    } catch (err) {
      setSubmitNotice({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Unable to enqueue job',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const statusTone = (status: JobRecord['status']) => {
    if (status === 'completed') return 'text-green-700';
    if (status === 'dead_letter') return 'text-red-700';
    if (status === 'retrying') return 'text-amber-700';
    if (status === 'processing') return 'text-blue-700';
    return 'text-slate-600';
  };

  return (
    <div className="space-y-6">
      {/* Enqueue composer */}
      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-slate-900">Enqueue Job</h3>
          <p className="text-xs text-slate-500">
            Test priority ordering, delayed scheduling, and idempotency-key deduplication against the live backend
          </p>
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-600 mb-1">Tenant</label>
            <select
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
              className="w-full h-9 px-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="billing">billing</option>
              <option value="webhooks">webhooks</option>
              <option value="notifications">notifications</option>
              <option value="analytics">analytics</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-600 mb-1">Job Type</label>
            <input
              type="text"
              value={jobType}
              onChange={(e) => setJobType(e.target.value)}
              className="w-full h-9 px-3 text-sm border border-slate-300 rounded-md bg-white text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-600"
              placeholder="invoice.settle"
              required
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-600 mb-1">Priority</label>
            <select
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value) as JobPriority)}
              className="w-full h-9 px-2.5 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value={0}>P0 Critical</option>
              <option value={1}>P1 High</option>
              <option value={2}>P2 Normal</option>
              <option value={3}>P3 Low</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Idempotency Key (optional)
            </label>
            <input
              type="text"
              value={idempotencyKey}
              onChange={(e) => setIdempotencyKey(e.target.value)}
              className="w-full h-9 px-3 text-sm border border-slate-300 rounded-md bg-white text-slate-900 font-mono focus:outline-none focus:ring-2 focus:ring-blue-600"
              placeholder="idem-order-881"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-600 mb-1">Delay (ms)</label>
            <input
              type="number"
              min={0}
              max={10000}
              step={250}
              value={delayMs}
              onChange={(e) => setDelayMs(Number(e.target.value) || 0)}
              className="w-full h-9 px-3 text-sm border border-slate-300 rounded-md bg-white text-slate-900 font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="md:col-span-9">
            <label className="block text-xs font-medium text-slate-600 mb-1">Payload Summary</label>
            <input
              type="text"
              value={payloadSummary}
              onChange={(e) => setPayloadSummary(e.target.value)}
              className="w-full h-9 px-3 text-sm border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="md:col-span-3 flex gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 h-9 px-4 text-xs font-medium bg-blue-700 text-white rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Enqueue Job'}
            </button>
          </div>
        </form>

        {submitNotice && (
          <div
            className={`mt-3 text-xs font-medium ${
              submitNotice.tone === 'ok'
                ? 'text-green-700'
                : submitNotice.tone === 'warn'
                  ? 'text-amber-700'
                  : 'text-red-700'
            }`}
          >
            {submitNotice.text}
          </div>
        )}
      </section>

      {/* Binary Min-Heap Visualizer */}
      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Binary Min-Heap Structure</h3>
            <p className="text-xs text-slate-500">
              Ordered by (priority ASC, scheduledAt ASC, sequence ASC) with O(log n) enqueue and dequeue
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600">
            {snapshot.metrics.queuedCount} queued items
          </span>
        </div>
        <MinHeapVisualizer nodes={snapshot.heapStructure} />
      </section>

      {/* Active Waiting Queue */}
      {snapshot.queuePreview.length > 0 && (
        <section className="border border-slate-200 bg-white rounded-lg p-5">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Sorted Dispatch Order</h3>
            <p className="text-xs text-slate-500">Next jobs scheduled to be popped from the heap</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2 pr-3">Job ID</th>
                  <th className="py-2 pr-3">Priority</th>
                  <th className="py-2 pr-3">Tenant</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Scheduled</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                {snapshot.queuePreview.slice(0, 12).map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 text-slate-900">{job.id}</td>
                    <td className="py-2 pr-3 text-slate-700">P{job.priority}</td>
                    <td className="py-2 pr-3 text-slate-700">{job.tenantId}</td>
                    <td className="py-2 pr-3 text-slate-700">{job.jobType}</td>
                    <td className="py-2 pr-3 text-slate-500">{formatClock(job.scheduledAt)}</td>
                    <td className="py-2 text-right">
                      <button
                        onClick={() => onCancel(job.id)}
                        className="text-xs font-sans font-medium text-red-700 hover:underline cursor-pointer"
                      >
                        Cancel
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Execution History */}
      <section className="border border-slate-200 bg-white rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Recent Executions</h3>
            <p className="text-xs text-slate-500">Click any row to inspect its worker attempts and timing trace</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by ID, tenant, type..."
              className="h-8 px-2.5 text-xs border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              {(['all', 'completed', 'retrying', 'dead_letter'] as const).map((key) => (
                <button
                  key={key}
                  onClick={() => setStatusFilter(key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    statusFilter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {key === 'all'
                    ? 'All'
                    : key === 'dead_letter'
                      ? 'DLQ'
                      : key.charAt(0).toUpperCase() + key.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2 pr-3">Job ID</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Priority</th>
                <th className="py-2 pr-3">Tenant</th>
                <th className="py-2 pr-3">Job Type</th>
                <th className="py-2 pr-3 text-right">Attempts</th>
                <th className="py-2 pr-3 text-right">Latency</th>
                <th className="py-2 text-right">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
              {filteredJobs.map((job) => (
                <tr
                  key={job.id}
                  onClick={() => setSelectedJob(job)}
                  className="hover:bg-slate-50 cursor-pointer"
                >
                  <td className="py-2.5 pr-3 font-medium text-slate-900">{job.id}</td>
                  <td className={`py-2.5 pr-3 font-medium ${statusTone(job.status)}`}>
                    {job.status}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-700">P{job.priority}</td>
                  <td className="py-2.5 pr-3 text-slate-700">{job.tenantId}</td>
                  <td className="py-2.5 pr-3 text-slate-700">{job.jobType}</td>
                  <td className="py-2.5 pr-3 text-right text-slate-700">
                    {job.attempts}/{job.maxAttempts}
                  </td>
                  <td className="py-2.5 pr-3 text-right text-slate-700">
                    {job.latencyMs !== undefined ? `${job.latencyMs}ms` : '—'}
                  </td>
                  <td className="py-2.5 text-right text-slate-500">{formatClock(job.createdAt)}</td>
                </tr>
              ))}
              {filteredJobs.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center font-sans text-sm text-slate-500">
                    No jobs match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Attempt Trace Modal/Drawer */}
      {selectedJob && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/30 flex justify-end"
          onClick={() => setSelectedJob(null)}
        >
          <div
            className="w-full max-w-lg bg-white h-full border-l border-slate-200 p-6 overflow-y-auto shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900 font-mono">
                  {selectedJob.id}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedJob.tenantId} · {selectedJob.jobType} · P{selectedJob.priority}
                </p>
              </div>
              <button
                onClick={() => setSelectedJob(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Close trace panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 pb-4 border-b border-slate-200">
                <div>
                  <span className="text-slate-500 block">Status</span>
                  <span className={`font-mono font-medium ${statusTone(selectedJob.status)}`}>
                    {selectedJob.status}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Attempts</span>
                  <span className="font-mono text-slate-900">
                    {selectedJob.attempts} of {selectedJob.maxAttempts}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Idempotency Key</span>
                  <span className="font-mono text-slate-900">
                    {selectedJob.idempotencyKey || 'None'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Queue Wait</span>
                  <span className="font-mono tabular-nums text-slate-900">
                    {selectedJob.queueWaitMs !== undefined ? `${selectedJob.queueWaitMs}ms` : '—'}
                  </span>
                </div>
              </div>

              <div>
                <div className="text-slate-500 mb-1">Payload Summary</div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md font-mono text-slate-800">
                  {selectedJob.payloadSummary}
                </div>
              </div>

              {selectedJob.lastError && (
                <div>
                  <div className="text-red-700 font-medium mb-1">Last Error</div>
                  <div className="p-3 bg-red-50 border border-red-200 rounded-md font-mono text-red-900">
                    {selectedJob.lastError}
                  </div>
                </div>
              )}

              <div>
                <div className="text-slate-900 font-semibold mb-2">Attempt History</div>
                {selectedJob.history.length === 0 ? (
                  <p className="text-slate-500">No execution attempts recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {selectedJob.history.map((att) => (
                      <div
                        key={att.attempt}
                        className="p-3 border border-slate-200 rounded-md bg-white space-y-1"
                      >
                        <div className="flex justify-between font-mono tabular-nums">
                          <span className="font-medium text-slate-900">
                            Attempt {att.attempt} · {att.workerId}
                          </span>
                          <span
                            className={
                              att.outcome === 'ok' ? 'text-green-700 font-medium' : 'text-red-700 font-medium'
                            }
                          >
                            {att.outcome === 'ok' ? 'Succeeded' : 'Failed'} · {att.durationMs}ms
                          </span>
                        </div>
                        {att.errorMessage && (
                          <div className="text-red-700 font-mono text-[11px]">
                            {att.errorMessage}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
