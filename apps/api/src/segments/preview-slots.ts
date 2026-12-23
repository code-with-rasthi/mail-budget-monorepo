import { apiError } from '../common/errors.js';

type Waiter = { start: () => void };

const busy = () =>
  apiError(503, 'preview_busy', 'Too many previews. Try again shortly.');

// One chooser issues six requests. Bound the queue and rotate tenants so a
// publication cannot monopolize the connection pool or the waiting list.
export class PreviewSlots {
  private active = 0;
  private readonly running = new Map<string, number>();
  private readonly queues = new Map<string, Waiter[]>();
  private waiting = 0;

  acquire(publication: string, signal?: AbortSignal): Promise<void> {
    const queue = this.queues.get(publication) ?? [];
    if (signal?.aborted || queue.length >= 8 || this.waiting >= 24)
      return Promise.reject(busy());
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
        reject(busy());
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
      if (this.active >= 6) break;
      const count = this.running.get(publication) ?? 0;
      if (count >= 2) continue;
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
