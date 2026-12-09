export function isSessionBlobUrl(url: string | undefined | null): boolean {
  return typeof url === 'string' && url.startsWith('blob:');
}

export function computeOptimalPdfScale(
  pageWidthPt: number,
  pageHeightPt: number,
  viewportWidthPx: number,
  viewportHeightPx: number,
  devicePixelRatio: number,
  maxCanvasDimPx: number = 2200
): number {
  const safeW = Math.max(1, pageWidthPt);
  const safeH = Math.max(1, pageHeightPt);
  const vpW = Math.max(320, Number.isFinite(viewportWidthPx) ? viewportWidthPx : 390);
  const vpH = Math.max(480, Number.isFinite(viewportHeightPx) ? viewportHeightPx : 844);
  const dpr = Math.min(Math.max(Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1, 1), 2);

  const fitScale = Math.min(vpW / safeW, vpH / safeH);
  let scale = Math.min(2.5, Math.max(1.0, fitScale * dpr));

  const maxPagePt = Math.max(safeW, safeH);
  if (maxPagePt * scale > maxCanvasDimPx) {
    scale = Math.max(0.5, maxCanvasDimPx / maxPagePt);
  }

  return Math.floor(scale * 100) / 100;
}

export class LruPageCache {
  private maxEntries: number;
  private onEvict?: (page: number, url: string) => void;
  private cache: Map<number, string> = new Map();

  constructor(
    maxEntries: number = 16,
    onEvict?: (page: number, url: string) => void
  ) {
    this.maxEntries = Math.max(1, maxEntries);
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.cache.size;
  }

  keys(): number[] {
    return Array.from(this.cache.keys());
  }

  has(page: number): boolean {
    return this.cache.has(page);
  }

  get(page: number): string | undefined {
    const existing = this.cache.get(page);
    if (existing === undefined) return undefined;

    // Promote to most recently used
    this.cache.delete(page);
    this.cache.set(page, existing);
    return existing;
  }

  set(
    page: number,
    url: string,
    protectedPages?: ReadonlySet<number>
  ): void {
    const previous = this.cache.get(page);
    if (previous !== undefined) {
      this.cache.delete(page);
      if (previous !== url) {
        this.onEvict?.(page, previous);
      }
    }

    this.cache.set(page, url);

    while (this.cache.size > this.maxEntries) {
      let victimPage: number | null = null;
      for (const candidate of this.cache.keys()) {
        if (candidate === page) continue;
        if (protectedPages && protectedPages.has(candidate)) continue;
        victimPage = candidate;
        break;
      }

      if (victimPage === null) {
        break;
      }

      const victimUrl = this.cache.get(victimPage);
      this.cache.delete(victimPage);
      if (victimUrl !== undefined) {
        this.onEvict?.(victimPage, victimUrl);
      }
    }
  }

  delete(page: number): boolean {
    const existing = this.cache.get(page);
    if (existing === undefined) return false;
    this.cache.delete(page);
    this.onEvict?.(page, existing);
    return true;
  }

  clear(): void {
    const entries = Array.from(this.cache.entries());
    this.cache.clear();
    for (const [page, url] of entries) {
      this.onEvict?.(page, url);
    }
  }
}

interface PendingRenderJob {
  page: number;
  priority: number;
  seq: number;
  controller: AbortController;
  task: (signal: AbortSignal) => Promise<string | null>;
  resolve: (value: string | null) => void;
  reject: (reason?: unknown) => void;
  promise: Promise<string | null>;
}

interface ActiveRenderJob {
  page: number;
  controller: AbortController;
  promise: Promise<string | null>;
}

export class PageRenderQueue {
  private maxConcurrency: number;
  private seqCounter: number = 0;
  private pending: Map<number, PendingRenderJob> = new Map();
  private active: Map<number, ActiveRenderJob> = new Map();
  private inflightPromises: Map<number, Promise<string | null>> = new Map();

  constructor(maxConcurrency: number = 2) {
    this.maxConcurrency = Math.max(1, maxConcurrency);
  }

  enqueue(
    page: number,
    priority: number,
    task: (signal: AbortSignal) => Promise<string | null>
  ): Promise<string | null> {
    const existingPromise = this.inflightPromises.get(page);
    if (existingPromise) {
      const pendingJob = this.pending.get(page);
      if (pendingJob && priority < pendingJob.priority) {
        pendingJob.priority = priority;
      }
      return existingPromise;
    }

    const controller = new AbortController();
    let resolveFn!: (value: string | null) => void;
    let rejectFn!: (reason?: unknown) => void;

    const promise = new Promise<string | null>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    this.inflightPromises.set(page, promise);
    this.pending.set(page, {
      page,
      priority,
      seq: this.seqCounter++,
      controller,
      task,
      resolve: resolveFn,
      reject: rejectFn,
      promise,
    });

    this.pump();
    return promise;
  }

  reprioritize(anchorPage: number, windowRadius: number = 2): void {
    for (const [page, job] of Array.from(this.pending.entries())) {
      const dist = Math.abs(page - anchorPage);
      if (dist > windowRadius) {
        this.pending.delete(page);
        if (this.inflightPromises.get(page) === job.promise) {
          this.inflightPromises.delete(page);
        }
        job.controller.abort();
        job.resolve(null);
      } else {
        const offset = page - anchorPage;
        job.priority =
          offset === 0 ? 0 : Math.abs(offset) * 2 - (offset > 0 ? 1 : 0);
      }
    }

    for (const [page, activeJob] of this.active.entries()) {
      if (Math.abs(page - anchorPage) > windowRadius + 1) {
        activeJob.controller.abort();
        if (this.inflightPromises.get(page) === activeJob.promise) {
          this.inflightPromises.delete(page);
        }
      }
    }
  }

  cancelAll(): void {
    const pendingJobs = Array.from(this.pending.values());
    this.pending.clear();
    for (const job of pendingJobs) {
      job.controller.abort();
      job.resolve(null);
    }

    for (const activeJob of this.active.values()) {
      activeJob.controller.abort();
    }
    this.active.clear();
    this.inflightPromises.clear();
  }

  getStats(): { pending: number; active: number } {
    return {
      pending: this.pending.size,
      active: this.active.size,
    };
  }

  private pump(): void {
    while (this.active.size < this.maxConcurrency && this.pending.size > 0) {
      let nextJob: PendingRenderJob | null = null;
      for (const candidate of this.pending.values()) {
        if (
          !nextJob ||
          candidate.priority < nextJob.priority ||
          (candidate.priority === nextJob.priority && candidate.seq < nextJob.seq)
        ) {
          nextJob = candidate;
        }
      }

      if (!nextJob) break;

      this.pending.delete(nextJob.page);

      if (nextJob.controller.signal.aborted) {
        this.inflightPromises.delete(nextJob.page);
        nextJob.resolve(null);
        continue;
      }

      const job = nextJob;
      this.active.set(job.page, {
        page: job.page,
        controller: job.controller,
        promise: job.promise,
      });

      Promise.resolve()
        .then(() => job.task(job.controller.signal))
        .then((result) => {
          const currentActive = this.active.get(job.page);
          if (currentActive?.promise === job.promise) {
            this.active.delete(job.page);
          }
          if (this.inflightPromises.get(job.page) === job.promise) {
            this.inflightPromises.delete(job.page);
          }
          if (job.controller.signal.aborted) {
            if (typeof result === 'string' && result.startsWith('blob:')) {
              try {
                URL.revokeObjectURL(result);
              } catch {
                // ignore
              }
            }
            job.resolve(null);
          } else {
            job.resolve(result);
          }
          this.pump();
        })
        .catch((err) => {
          const currentActive = this.active.get(job.page);
          if (currentActive?.promise === job.promise) {
            this.active.delete(job.page);
          }
          if (this.inflightPromises.get(job.page) === job.promise) {
            this.inflightPromises.delete(job.page);
          }
          if (job.controller.signal.aborted) {
            job.resolve(null);
          } else {
            job.reject(err);
          }
          this.pump();
        });
    }
  }
}
