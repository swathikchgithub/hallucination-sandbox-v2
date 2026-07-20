import { describe, it, expect } from 'vitest';
import { FleetOrchestrator, type Evaluator, type EvaluationJob } from '../src/core/FleetOrchestrator';
import type { EvaluationResult } from '../src/core/SandboxEvaluator';

function result(isCorrect: boolean): EvaluationResult {
  return { isCorrect, astValid: true, infrastructureNoiseDetected: false, trajectory: [] };
}

/** Replays a scripted pass/fail sequence per job key; last entry repeats if exhausted. */
class ScriptedEvaluator implements Evaluator {
  private readonly calls = new Map<string, number>();
  constructor(private readonly scripts: Map<string, boolean[]>) {}

  async evaluateAgentAction(repoUrl: string, agentCommand: string): Promise<EvaluationResult> {
    const key = `${repoUrl}::${agentCommand}`;
    const idx = this.calls.get(key) ?? 0;
    this.calls.set(key, idx + 1);
    const sequence = this.scripts.get(key) ?? [true];
    return result(sequence[Math.min(idx, sequence.length - 1)]);
  }
}

/** Tracks how many evaluateAgentAction calls are in flight simultaneously. */
class ConcurrencyTrackingEvaluator implements Evaluator {
  current = 0;
  maxObserved = 0;

  async evaluateAgentAction(): Promise<EvaluationResult> {
    this.current += 1;
    this.maxObserved = Math.max(this.maxObserved, this.current);
    await new Promise((resolve) => setTimeout(resolve, 5));
    this.current -= 1;
    return result(true);
  }
}

/** Records the order jobs are picked up in, to verify priority ordering. */
class OrderTrackingEvaluator implements Evaluator {
  order: string[] = [];

  async evaluateAgentAction(repoUrl: string, agentCommand: string): Promise<EvaluationResult> {
    this.order.push(agentCommand);
    return result(true);
  }
}

function job(overrides: Partial<EvaluationJob> & Pick<EvaluationJob, 'id' | 'testId'>): EvaluationJob {
  return { repoUrl: 'https://github.com/mock/repo.git', agentCommand: overrides.id, ...overrides };
}

describe('FleetOrchestrator', () => {
  it('never runs more than maxConcurrency jobs at once', async () => {
    const evaluator = new ConcurrencyTrackingEvaluator();
    const orchestrator = new FleetOrchestrator(evaluator, { maxConcurrency: 5 });
    const jobs = Array.from({ length: 30 }, (_, i) => job({ id: `job-${i}`, testId: `job-${i}` }));

    await orchestrator.runFleet(jobs);

    expect(evaluator.maxObserved).toBeLessThanOrEqual(5);
    expect(evaluator.maxObserved).toBeGreaterThan(1);
  });

  it('runs queued jobs in ascending priority order', async () => {
    const evaluator = new OrderTrackingEvaluator();
    const orchestrator = new FleetOrchestrator(evaluator, { maxConcurrency: 1 });
    const jobs = [
      job({ id: 'low', testId: 'low', priority: 3 }),
      job({ id: 'urgent', testId: 'urgent', priority: 0 }),
      job({ id: 'mid', testId: 'mid', priority: 1 }),
    ];

    await orchestrator.runFleet(jobs);

    expect(evaluator.order).toEqual(['urgent', 'mid', 'low']);
  });

  it('classifies a job that fails then passes on retry as flaky, not failed', async () => {
    const evaluator = new ScriptedEvaluator(
      new Map([['https://github.com/mock/repo.git::flaky-job', [false, true]]])
    );
    const orchestrator = new FleetOrchestrator(evaluator, { maxRetries: 2 });

    const summary = await orchestrator.runFleet([job({ id: 'flaky-job', testId: 'flaky-job' })]);

    expect(summary.outcomes[0].status).toBe('flaky');
    expect(summary.outcomes[0].attempts).toBe(2);
    expect(summary.flaky).toBe(1);
    expect(summary.failed).toBe(0);
  });

  it('classifies a job that fails on every attempt as a real regression', async () => {
    const evaluator = new ScriptedEvaluator(
      new Map([['https://github.com/mock/repo.git::broken-job', [false, false, false]]])
    );
    const orchestrator = new FleetOrchestrator(evaluator, { maxRetries: 2 });

    const summary = await orchestrator.runFleet([job({ id: 'broken-job', testId: 'broken-job' })]);

    expect(summary.outcomes[0].status).toBe('failed');
    expect(summary.outcomes[0].attempts).toBe(3);
    expect(summary.failed).toBe(1);
  });

  it('auto-quarantines a test once its rolling flake rate exceeds the threshold', async () => {
    const scripts = new Map([
      ['https://github.com/mock/repo.git::run-1', [true]], // passes clean, not flaky
      ['https://github.com/mock/repo.git::run-2', [false, true]], // flaky
      ['https://github.com/mock/repo.git::run-3', [false, true]], // flaky
      ['https://github.com/mock/repo.git::run-4', [false, true]], // flaky
    ]);
    const evaluator = new ScriptedEvaluator(scripts);
    const orchestrator = new FleetOrchestrator(evaluator, {
      maxConcurrency: 1,
      maxRetries: 1,
      quarantineWindow: 10,
      quarantineThreshold: 0.5,
    });

    const jobs = ['run-1', 'run-2', 'run-3', 'run-4'].map((id, i) =>
      job({ id, testId: 'quarantine-target', agentCommand: id, priority: i })
    );
    const summary = await orchestrator.runFleet(jobs);

    // rate after each run: 0/1, 1/2=.5 (not >0.5), 2/3=.67 (>0.5), 3/4=.75 (>0.5)
    expect(summary.outcomes.map((o) => o.quarantined)).toEqual([false, false, true, true]);
  });

  it('rejects submissions beyond maxQueueDepth instead of growing unbounded', () => {
    const orchestrator = new FleetOrchestrator(new OrderTrackingEvaluator(), { maxQueueDepth: 3 });
    const jobs = Array.from({ length: 5 }, (_, i) => job({ id: `job-${i}`, testId: `job-${i}` }));

    const rejected = orchestrator.submit(jobs);

    expect(rejected).toBe(2);
    expect(orchestrator.queueDepth).toBe(3);
  });

  it('reports rejected count from runFleet', async () => {
    const orchestrator = new FleetOrchestrator(new OrderTrackingEvaluator(), { maxQueueDepth: 2 });
    const jobs = Array.from({ length: 4 }, (_, i) => job({ id: `job-${i}`, testId: `job-${i}` }));

    const summary = await orchestrator.runFleet(jobs);

    expect(summary.rejected).toBe(2);
    expect(summary.total).toBe(2);
  });

  it('computes duration percentiles with p95 at or above p50', async () => {
    const evaluator = new ConcurrencyTrackingEvaluator();
    const orchestrator = new FleetOrchestrator(evaluator, { maxConcurrency: 3 });
    const jobs = Array.from({ length: 10 }, (_, i) => job({ id: `job-${i}`, testId: `job-${i}` }));

    const summary = await orchestrator.runFleet(jobs);

    expect(summary.p95DurationMs).toBeGreaterThanOrEqual(summary.p50DurationMs);
    expect(summary.throughputPerMinute).toBeGreaterThan(0);
  });

  it('returns an empty summary without spawning workers when no jobs are queued', async () => {
    const orchestrator = new FleetOrchestrator(new OrderTrackingEvaluator());
    const summary = await orchestrator.run();

    expect(summary).toEqual({
      total: 0,
      passed: 0,
      failed: 0,
      flaky: 0,
      quarantined: 0,
      throughputPerMinute: 0,
      p50DurationMs: 0,
      p95DurationMs: 0,
      outcomes: [],
    });
  });
});
