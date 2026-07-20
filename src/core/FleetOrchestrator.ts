import type { EvaluationResult } from './SandboxEvaluator';

/**
 * Dependency Inversion: the orchestrator (high-level policy) depends on
 * this abstraction, not on SandboxEvaluator (low-level detail) directly.
 * SandboxEvaluator and SimulatedEvaluator both satisfy it structurally.
 */
export interface Evaluator {
  evaluateAgentAction(repoUrl: string, agentCommand: string): Promise<EvaluationResult>;
}

export interface EvaluationJob {
  id: string;
  /** Stable across runs/days — used to track a test's flake history over time. */
  testId: string;
  repoUrl: string;
  agentCommand: string;
  /** Lower runs sooner. Defaults to 100. */
  priority?: number;
}

export type JobStatus = 'passed' | 'failed' | 'flaky';

export interface JobOutcome {
  jobId: string;
  testId: string;
  status: JobStatus;
  attempts: number;
  quarantined: boolean;
  durationMs: number;
  lastResult: EvaluationResult;
}

export interface FleetRunSummary {
  total: number;
  passed: number;
  failed: number;
  flaky: number;
  quarantined: number;
  throughputPerMinute: number;
  p50DurationMs: number;
  p95DurationMs: number;
  outcomes: JobOutcome[];
}

export interface FleetOrchestratorOptions {
  /** Caps concurrent sandbox executions in flight at once. Default 20. */
  maxConcurrency?: number;
  /** How many times a failing job is retried before it's called a regression. Default 2. */
  maxRetries?: number;
  /** Backpressure cap on the queue; submissions beyond this are rejected. Default 5000. */
  maxQueueDepth?: number;
  /** Rolling per-test history size used to compute flake rate. Default 20. */
  quarantineWindow?: number;
  /** Flake rate above which a test is auto-quarantined (0..1). Default 0.2. */
  quarantineThreshold?: number;
}

/**
 * Binary min-heap keyed by a comparator. Backs the priority queue so
 * admission and scheduling stay O(log n) regardless of queue depth.
 */
class MinHeap<T> {
  private readonly items: T[] = [];

  constructor(private readonly compare: (a: T, b: T) => number) {}

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    this.items.push(item);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(this.items[i], this.items[parent]) >= 0) break;
      [this.items[i], this.items[parent]] = [this.items[parent], this.items[i]];
      i = parent;
    }
  }

  pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop() as T;
    if (this.items.length > 0) {
      this.items[0] = last;
      let i = 0;
      const n = this.items.length;
      for (;;) {
        const left = i * 2 + 1;
        const right = i * 2 + 2;
        let smallest = i;
        if (left < n && this.compare(this.items[left], this.items[smallest]) < 0) smallest = left;
        if (right < n && this.compare(this.items[right], this.items[smallest]) < 0) smallest = right;
        if (smallest === i) break;
        [this.items[i], this.items[smallest]] = [this.items[smallest], this.items[i]];
        i = smallest;
      }
    }
    return top;
  }
}

/** Caps concurrent async operations. acquire()/release() are O(1) amortized. */
class Semaphore {
  private available: number;
  private readonly waiters: Array<() => void> = [];

  constructor(concurrency: number) {
    this.available = concurrency;
  }

  async acquire(): Promise<void> {
    if (this.available > 0) {
      this.available -= 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) {
      next();
    } else {
      this.available += 1;
    }
  }
}

interface RingState {
  buffer: (boolean | undefined)[];
  cursor: number;
  filled: number;
  flakyCount: number;
}

/**
 * Tracks a rolling flake-rate window per testId in O(1) per record/query
 * using a fixed-size circular buffer, so memory is bounded by
 * (distinct tests × window size) rather than total run history.
 */
class QuarantineTracker {
  private readonly states = new Map<string, RingState>();

  constructor(
    private readonly windowSize: number,
    private readonly threshold: number
  ) {}

  record(testId: string, wasFlaky: boolean): void {
    let state = this.states.get(testId);
    if (!state) {
      state = { buffer: new Array(this.windowSize), cursor: 0, filled: 0, flakyCount: 0 };
      this.states.set(testId, state);
    }

    const outgoing = state.buffer[state.cursor];
    if (outgoing === true) state.flakyCount -= 1;
    else if (outgoing === undefined) state.filled += 1;

    state.buffer[state.cursor] = wasFlaky;
    if (wasFlaky) state.flakyCount += 1;
    state.cursor = (state.cursor + 1) % this.windowSize;
  }

  flakeRate(testId: string): number {
    const state = this.states.get(testId);
    if (!state || state.filled === 0) return 0;
    return state.flakyCount / state.filled;
  }

  isQuarantined(testId: string): boolean {
    return this.flakeRate(testId) > this.threshold;
  }
}

function percentile(sortedDurations: number[], p: number): number {
  if (sortedDurations.length === 0) return 0;
  const index = Math.min(sortedDurations.length - 1, Math.floor(p * sortedDurations.length));
  return sortedDurations[index];
}

/**
 * Schedules a fleet of evaluation jobs with bounded concurrency, priority
 * ordering, retry-based flaky classification, and rolling-window
 * quarantine. See docs/design/scaled-harness.md for the full design.
 */
export class FleetOrchestrator {
  private readonly heap: MinHeap<EvaluationJob>;
  private readonly quarantine: QuarantineTracker;
  private readonly maxConcurrency: number;
  private readonly maxRetries: number;
  private readonly maxQueueDepth: number;

  constructor(
    private readonly evaluator: Evaluator,
    options: FleetOrchestratorOptions = {}
  ) {
    this.maxConcurrency = options.maxConcurrency ?? 20;
    this.maxRetries = options.maxRetries ?? 2;
    this.maxQueueDepth = options.maxQueueDepth ?? 5000;
    this.heap = new MinHeap<EvaluationJob>((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
    this.quarantine = new QuarantineTracker(options.quarantineWindow ?? 20, options.quarantineThreshold ?? 0.2);
  }

  get queueDepth(): number {
    return this.heap.size;
  }

  /**
   * Admits jobs onto the priority queue. Fails fast on overflow rather than
   * growing the queue unbounded: returns how many jobs were rejected.
   */
  submit(jobs: EvaluationJob[]): number {
    let rejected = 0;
    for (const job of jobs) {
      if (this.heap.size >= this.maxQueueDepth) {
        rejected += 1;
        continue;
      }
      this.heap.push(job);
    }
    return rejected;
  }

  /** Convenience for the common case: submit then drain in one call. */
  async runFleet(jobs: EvaluationJob[]): Promise<FleetRunSummary & { rejected: number }> {
    const rejected = this.submit(jobs);
    const summary = await this.run();
    return { ...summary, rejected };
  }

  /** Drains every currently-queued job with bounded concurrency. */
  async run(): Promise<FleetRunSummary> {
    const total = this.heap.size;
    if (total === 0) {
      return { total: 0, passed: 0, failed: 0, flaky: 0, quarantined: 0, throughputPerMinute: 0, p50DurationMs: 0, p95DurationMs: 0, outcomes: [] };
    }

    const semaphore = new Semaphore(this.maxConcurrency);
    const outcomes: JobOutcome[] = [];
    const start = performance.now();

    const runWorker = async (): Promise<void> => {
      for (;;) {
        const next = this.heap.pop();
        if (!next) return;
        await semaphore.acquire();
        try {
          outcomes.push(await this.runJob(next));
        } finally {
          semaphore.release();
        }
      }
    };

    const workerCount = Math.min(this.maxConcurrency, total);
    await Promise.all(Array.from({ length: workerCount }, runWorker));

    const elapsedMinutes = (performance.now() - start) / 60000;
    const durations = outcomes.map((o) => o.durationMs).sort((a, b) => a - b);

    return {
      total,
      passed: outcomes.filter((o) => o.status === 'passed').length,
      failed: outcomes.filter((o) => o.status === 'failed').length,
      flaky: outcomes.filter((o) => o.status === 'flaky').length,
      quarantined: outcomes.filter((o) => o.quarantined).length,
      throughputPerMinute: elapsedMinutes > 0 ? total / elapsedMinutes : total,
      p50DurationMs: percentile(durations, 0.5),
      p95DurationMs: percentile(durations, 0.95),
      outcomes,
    };
  }

  /**
   * Only failing attempts get retried — a first-try pass carries no
   * flakiness signal, so rerunning it would just burn compute.
   */
  private async runJob(job: EvaluationJob): Promise<JobOutcome> {
    const start = performance.now();
    const attempts: EvaluationResult[] = [];

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const result = await this.evaluator.evaluateAgentAction(job.repoUrl, job.agentCommand);
      attempts.push(result);
      if (result.isCorrect) break;
    }

    const passed = attempts.some((a) => a.isCorrect);
    const wasFlaky = passed && attempts.length > 1 && !attempts[0].isCorrect;

    this.quarantine.record(job.testId, wasFlaky);

    return {
      jobId: job.id,
      testId: job.testId,
      status: passed ? (wasFlaky ? 'flaky' : 'passed') : 'failed',
      attempts: attempts.length,
      quarantined: this.quarantine.isQuarantined(job.testId),
      durationMs: performance.now() - start,
      lastResult: attempts[attempts.length - 1],
    };
  }
}
