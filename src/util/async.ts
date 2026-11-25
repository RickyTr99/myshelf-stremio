/** Map with at most `limit` promises running at once, preserving order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Limits how many tasks run at once and how many start per second. */
export class Limiter {
  private active = 0;
  private queue: Array<() => void> = [];
  private starts: number[] = [];
  private readonly max: number;
  private readonly perSecond: number;

  constructor(max: number, perSecond: number) {
    this.max = max;
    this.perSecond = perSecond;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }

  private async acquire(): Promise<void> {
    if (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    for (;;) {
      const now = Date.now();
      this.starts = this.starts.filter((t) => now - t < 1000);
      if (this.starts.length < this.perSecond) break;
      await new Promise((r) => setTimeout(r, 1000 - (now - this.starts[0]) + 5));
    }
    this.starts.push(Date.now());
  }
}
