import { apiError } from '../common/errors.js';

type Waiter = { start: () => void };

export const previewBusy = () =>
  apiError(503, 'preview_busy', 'Too many previews. Try again shortly.');

// One chooser issues six requests. Bound the queue and rotate tenants so a
// publication cannot monopolize the connection pool or the waiting list.
// The pool has ten connections. Segment work uses eight at most: three previews,
// two calculations (rules, duplicates, refreshes and segment CSV transfers), one
// other change and two short reads. The others stay free for the rest of the API.
export class PreviewSlots {
  private active = 0;
  private readonly running = new Map<string, number>();
  private readonly queues = new Map<string, Waiter[]>();
  private waiting = 0;

  constructor(
    private readonly limit = 3,
    private readonly perPublication = 2,
    private readonly maxQueue = 8,
    private readonly busy = previewBusy,
  ) {}

  /** Runs `work` in one of the publication's slots. */
  async run<T>(publication: string, work: () => Promise<T>): Promise<T> {
    await this.acquire(publication);
    try {
      return await work();
    } finally {
      this.release(publication);
    }
  }

  acquire(publication: string, signal?: AbortSignal): Promise<void> {
    const queue = this.queues.get(publication) ?? [];
    if (signal?.aborted || queue.length >= this.maxQueue || this.waiting >= 24)
      return Promise.reject(this.busy());
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      };
      const waiter = {
        start: () => {
          cleanup();
          resolve();
        },
      };
      const cancel = () => {
        cleanup();
        const index = queue.indexOf(waiter);
        if (index < 0) return;
        queue.splice(index, 1);
        this.waiting--;
        if (!queue.length) this.queues.delete(publication);
        reject(this.busy());
      };
      const timer = setTimeout(cancel, 12000);
      signal?.addEventListener('abort', cancel, { once: true });
      queue.push(waiter);
      this.queues.set(publication, queue);
      this.waiting++;
      this.drain();
    });
  }

  release(publication: string) {
    const remaining = this.running.get(publication)! - 1;
    if (remaining) this.running.set(publication, remaining);
    else this.running.delete(publication);
    this.active--;
    this.drain();
  }

  private drain() {
    for (const [publication, queue] of this.queues) {
      if (this.active >= this.limit) break;
      const count = this.running.get(publication) ?? 0;
      if (count >= this.perPublication) continue;
      const waiter = queue.shift()!;
      this.queues.delete(publication);
      if (queue.length) this.queues.set(publication, queue);
      this.running.set(publication, count + 1);
      this.active++;
      this.waiting--;
      waiter.start();
    }
  }
}
