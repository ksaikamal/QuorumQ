import type { JobRecord } from './types.ts';

/**
 * Binary Min-Heap Priority Queue with deterministic FIFO tie-breaking.
 * Ordering: (priority ASC, scheduledAt ASC, sequence ASC).
 * Time complexity: enqueue O(log n), dequeue O(log n), peek O(1).
 */
export class BinaryMinHeapQueue {
  private heap: JobRecord[] = [];

  private compare(a: JobRecord, b: JobRecord): number {
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    if (a.scheduledAt !== b.scheduledAt) {
      return a.scheduledAt - b.scheduledAt;
    }
    return a.sequence - b.sequence;
  }

  get size(): number {
    return this.heap.length;
  }

  peek(): JobRecord | undefined {
    return this.heap[0];
  }

  enqueue(job: JobRecord): void {
    this.heap.push(job);
    this.siftUp(this.heap.length - 1);
  }

  /**
   * Removes and returns the highest-priority ready job (scheduledAt <= now).
   * If the head is scheduled in the future, scans only when delayed items sit at root.
   */
  dequeueReady(now: number): JobRecord | undefined {
    if (this.heap.length === 0) return undefined;

    if (this.heap[0].scheduledAt <= now) {
      return this.popAt(0);
    }

    // Fallback scan for earliest-priority ready item when delayed retries sit at root
    let bestIdx = -1;
    for (let i = 1; i < this.heap.length; i++) {
      const candidate = this.heap[i];
      if (candidate.scheduledAt <= now) {
        if (bestIdx === -1 || this.compare(candidate, this.heap[bestIdx]) < 0) {
          bestIdx = i;
        }
      }
    }
    if (bestIdx === -1) return undefined;
    return this.popAt(bestIdx);
  }

  removeById(id: string): JobRecord | undefined {
    const idx = this.heap.findIndex((item) => item.id === id);
    if (idx === -1) return undefined;
    return this.popAt(idx);
  }

  clear(): void {
    this.heap = [];
  }

  toSortedArray(limit = 40): JobRecord[] {
    return [...this.heap].sort((a, b) => this.compare(a, b)).slice(0, limit);
  }

  getHeapArray(limit = 15): Array<{
    index: number;
    id: string;
    priority: JobRecord['priority'];
    tenantId: string;
    jobType: string;
    scheduledAt: number;
  }> {
    return this.heap.slice(0, limit).map((item, index) => ({
      index,
      id: item.id,
      priority: item.priority,
      tenantId: item.tenantId,
      jobType: item.jobType,
      scheduledAt: item.scheduledAt,
    }));
  }

  private popAt(index: number): JobRecord {
    const target = this.heap[index];
    const last = this.heap.pop()!;
    if (index < this.heap.length) {
      this.heap[index] = last;
      this.siftUp(index);
      this.siftDown(index);
    }
    return target;
  }

  private siftUp(index: number): void {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(this.heap[i], this.heap[parent]) < 0) {
        this.swap(i, parent);
        i = parent;
      } else {
        break;
      }
    }
  }

  private siftDown(index: number): void {
    let i = index;
    const len = this.heap.length;
    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let smallest = i;

      if (left < len && this.compare(this.heap[left], this.heap[smallest]) < 0) {
        smallest = left;
      }
      if (right < len && this.compare(this.heap[right], this.heap[smallest]) < 0) {
        smallest = right;
      }
      if (smallest !== i) {
        this.swap(i, smallest);
        i = smallest;
      } else {
        break;
      }
    }
  }

  private swap(a: number, b: number): void {
    const tmp = this.heap[a];
    this.heap[a] = this.heap[b];
    this.heap[b] = tmp;
  }
}
