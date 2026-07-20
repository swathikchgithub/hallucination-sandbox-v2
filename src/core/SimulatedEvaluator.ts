import type { Evaluator } from './FleetOrchestrator';
import type { EvaluationResult } from './SandboxEvaluator';

export interface SimulatedEvaluatorOptions {
  /** Probability a given attempt fails, in [0, 1]. Default 0.15. */
  failureRate?: number;
}

/**
 * Deterministic stand-in for SandboxEvaluator used by /fleet's "simulate"
 * mode: exercises FleetOrchestrator's scheduling, retry, and quarantine
 * logic at full scale with no real sandbox cost. Determinism comes from
 * hashing (job key, attempt count) rather than Math.random(), so a given
 * simulation run is reproducible.
 */
export class SimulatedEvaluator implements Evaluator {
  private readonly attemptCounts = new Map<string, number>();

  constructor(private readonly options: SimulatedEvaluatorOptions = {}) {}

  async evaluateAgentAction(repoUrl: string, agentCommand: string): Promise<EvaluationResult> {
    const key = `${repoUrl}::${agentCommand}`;
    const attempt = this.attemptCounts.get(key) ?? 0;
    this.attemptCounts.set(key, attempt + 1);

    const failureRate = this.options.failureRate ?? 0.15;
    const roll = fnv1aRandom(`${key}::${attempt}`);
    const isCorrect = roll >= failureRate;
    const durationMs = 20 + roll * 80;

    // Simulates real sandbox latency so concurrency/throughput are visibly
    // meaningful in the demo instead of every job finishing in ~0ms.
    await new Promise((resolve) => setTimeout(resolve, durationMs));

    return {
      isCorrect,
      astValid: true,
      infrastructureNoiseDetected: false,
      trajectory: [
        {
          step: 0,
          command: agentCommand,
          stdout: isCorrect ? 'simulated pass' : '',
          stderr: isCorrect ? '' : 'simulated assertion error',
          exitCode: isCorrect ? 0 : 1,
          durationMs,
          timestamp: Date.now(),
        },
      ],
    };
  }
}

/** FNV-1a string hash mapped to [0, 1). Not cryptographic — fine for demo data. */
function fnv1aRandom(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}
