import type { EngineSnapshot } from '../api.ts';

export function ThroughputChart({
  data,
}: {
  data: EngineSnapshot['timeSeries'];
}) {
  const width = 680;
  const height = 210;
  const pad = { top: 18, right: 16, bottom: 28, left: 36 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const maxVal = Math.max(
    6,
    ...data.map((d) => Math.max(d.completed, d.enqueued, d.rateLimited + d.deadLettered)),
  );

  const x = (i: number) =>
    pad.left + (data.length <= 1 ? 0 : (i / (data.length - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - (v / maxVal) * innerH;

  const buildPath = (key: 'completed' | 'enqueued' | 'rateLimited') =>
    data
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(d[key]).toFixed(1)}`)
      .join(' ');

  const areaPath =
    data.length > 0
      ? `${buildPath('completed')} L ${x(data.length - 1).toFixed(1)} ${(pad.top + innerH).toFixed(1)} L ${pad.left.toFixed(1)} ${(pad.top + innerH).toFixed(1)} Z`
      : '';

  const yTicks = [0, Math.round(maxVal / 2), maxVal];
  const xTickIndices = [0, Math.floor((data.length - 1) / 2), Math.max(0, data.length - 1)];

  return (
    <div className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Throughput (Last 60 seconds)</h3>
          <p className="text-xs text-slate-500">Live ingress, completions, and HTTP 429 rejections per second</p>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-600">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-blue-600" aria-hidden="true" />
            Completed
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-slate-400" aria-hidden="true" />
            Enqueued
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5 bg-red-600" aria-hidden="true" />
            Throttled
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="Real-time throughput chart"
      >
        <defs>
          <linearGradient id="quorumq-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2563eb" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#2563eb" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {yTicks.map((tick) => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="#e2e8f0"
              strokeWidth="1"
              strokeDasharray={tick === 0 ? undefined : '3 3'}
            />
            <text
              x={pad.left - 8}
              y={y(tick) + 4}
              textAnchor="end"
              className="fill-slate-500 text-[10px] font-mono tabular-nums"
            >
              {tick}
            </text>
          </g>
        ))}

        {areaPath && <path d={areaPath} fill="url(#quorumq-area)" />}

        {data.length > 1 && (
          <>
            <path
              d={buildPath('enqueued')}
              fill="none"
              stroke="#94a3b8"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <path
              d={buildPath('completed')}
              fill="none"
              stroke="#2563eb"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path
              d={buildPath('rateLimited')}
              fill="none"
              stroke="#dc2626"
              strokeWidth="1.5"
              strokeDasharray="4 3"
              strokeLinejoin="round"
            />
          </>
        )}

        {xTickIndices.map((idx) => {
          const item = data[idx];
          if (!item) return null;
          return (
            <text
              key={idx}
              x={x(idx)}
              y={height - 6}
              textAnchor={idx === 0 ? 'start' : idx === data.length - 1 ? 'end' : 'middle'}
              className="fill-slate-500 text-[10px] font-mono tabular-nums"
            >
              {item.label}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

export function LatencyHistogramChart({
  buckets,
  p50,
  p95,
  p99,
}: {
  buckets: EngineSnapshot['latencyHistogram'];
  p50: number;
  p95: number;
  p99: number;
}) {
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  return (
    <div className="w-full h-full flex flex-col">
      <div className="flex items-start justify-between gap-2 mb-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Latency Distribution</h3>
          <p className="text-xs text-slate-500">Rolling window of last 500 executions</p>
        </div>
        <div className="text-right text-xs font-mono tabular-nums text-slate-600">
          <div>p50 {p50}ms</div>
          <div className="text-slate-900 font-medium">p95 {p95}ms · p99 {p99}ms</div>
        </div>
      </div>

      <div className="flex-1 flex items-end gap-2.5 min-h-[148px] pt-2">
        {buckets.map((b) => {
          const pct = Math.max(4, Math.round((b.count / maxCount) * 100));
          const isTail = b.min >= 280;
          return (
            <div key={b.bucket} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
              <span className="text-[11px] font-mono tabular-nums text-slate-600">
                {b.count}
              </span>
              <div className="w-full h-28 bg-slate-100 rounded-t-sm flex items-end overflow-hidden">
                <div
                  className={`w-full rounded-t-sm transition-transform duration-200 origin-bottom ${
                    b.count === 0
                      ? 'bg-slate-200'
                      : isTail
                        ? 'bg-amber-600'
                        : 'bg-blue-600'
                  }`}
                  style={{ height: `${b.count === 0 ? 2 : pct}%` }}
                />
              </div>
              <span className="text-[10px] font-mono text-slate-500 whitespace-nowrap">
                {b.bucket.replace('ms', '')}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function MinHeapVisualizer({
  nodes,
}: {
  nodes: EngineSnapshot['heapStructure'];
}) {
  if (nodes.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-slate-500">
        The Binary Min-Heap is currently empty. Enqueue a job or run a burst to inspect live heap ordering.
      </div>
    );
  }

  const priorityLabel = (p: number) => `P${p}`;
  const priorityTone = (p: number) => {
    if (p === 0) return 'border-red-300 bg-red-50 text-red-900';
    if (p === 1) return 'border-amber-300 bg-amber-50 text-amber-900';
    if (p === 2) return 'border-blue-300 bg-blue-50 text-blue-900';
    return 'border-slate-300 bg-slate-50 text-slate-700';
  };

  // Level-order grouping for first 7 nodes (depth 0..2)
  const level0 = nodes.slice(0, 1);
  const level1 = nodes.slice(1, 3);
  const level2 = nodes.slice(3, 7);

  const renderNode = (node: EngineSnapshot['heapStructure'][number]) => (
    <div
      key={node.id}
      className={`px-3 py-2 rounded-md border text-center min-w-[116px] ${priorityTone(node.priority)}`}
    >
      <div className="text-[11px] font-mono font-semibold tabular-nums">
        [{node.index}] {priorityLabel(node.priority)} · {node.tenantId}
      </div>
      <div className="text-[11px] font-mono opacity-80 truncate max-w-[128px]">{node.id}</div>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col items-center gap-3 overflow-x-auto pb-2">
        <div className="flex justify-center gap-3">{level0.map(renderNode)}</div>
        {level1.length > 0 && (
          <div className="flex justify-center gap-8">{level1.map(renderNode)}</div>
        )}
        {level2.length > 0 && (
          <div className="flex justify-center gap-3">{level2.map(renderNode)}</div>
        )}
      </div>

      <div className="border-t border-slate-200 pt-3">
        <div className="text-xs font-medium text-slate-600 mb-2">
          Underlying Contiguous Array Representation (parent = ⌊(i-1)/2⌋)
        </div>
        <div className="flex flex-wrap gap-2">
          {nodes.map((n) => (
            <div
              key={`${n.index}-${n.id}`}
              className="text-[11px] font-mono tabular-nums px-2 py-1 border border-slate-200 bg-slate-50 rounded text-slate-700"
            >
              <span className="text-slate-400">i={n.index}</span>{' '}
              <span className="font-semibold text-slate-900">P{n.priority}</span>{' '}
              <span>{n.id.slice(4)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
