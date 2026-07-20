export type FailureCategory = 'coding-logic' | 'tool-calling-syntax' | 'safety-guard';

export interface BenchmarkCaseResult {
  testId: string;
  passed: boolean;
  /** Required when passed is false — which subsystem caused the failure. */
  failureCategory?: FailureCategory;
}

export interface CategoryDelta {
  category: FailureCategory;
  newlyFailing: number;
  newlyPassing: number;
  net: number;
}

export type RootCauseVerdict = FailureCategory | 'mixed' | 'inconclusive';
export type Confidence = 'high' | 'medium' | 'low';

export interface RegressionReport {
  baseline: { total: number; passed: number; passRate: number };
  candidate: { total: number; passed: number; passRate: number };
  deltaPassRate: number;
  totalRegressions: number;
  totalFixes: number;
  breakdown: CategoryDelta[];
  rootCause: RootCauseVerdict;
  confidence: Confidence;
  /** Any safety-guard regression is flagged regardless of its share of the total — zero tolerance, not dominance. */
  safetyRegressionDetected: boolean;
}

const CATEGORIES: FailureCategory[] = ['coding-logic', 'tool-calling-syntax', 'safety-guard'];
const DOMINANCE_THRESHOLD = 0.6;
const MIXED_THRESHOLD = 0.4;
const MIN_REGRESSIONS_FOR_CONFIDENCE = 5;
const MIN_REGRESSIONS_FOR_HIGH_CONFIDENCE = 10;

function passRate(results: BenchmarkCaseResult[]): number {
  if (results.length === 0) return 0;
  return results.filter((r) => r.passed).length / results.length;
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

function classify(breakdown: CategoryDelta[], totalRegressions: number): { rootCause: RootCauseVerdict; confidence: Confidence } {
  if (totalRegressions === 0) {
    return { rootCause: 'inconclusive', confidence: 'low' };
  }

  const leader = breakdown[0];
  const share = leader.newlyFailing / totalRegressions;

  let rootCause: RootCauseVerdict;
  if (share > DOMINANCE_THRESHOLD) rootCause = leader.category;
  else if (share >= MIXED_THRESHOLD) rootCause = 'mixed';
  else rootCause = 'inconclusive';

  let confidence: Confidence;
  if (totalRegressions < MIN_REGRESSIONS_FOR_CONFIDENCE || share < MIXED_THRESHOLD) {
    confidence = 'low';
  } else if (share > DOMINANCE_THRESHOLD && totalRegressions >= MIN_REGRESSIONS_FOR_HIGH_CONFIDENCE) {
    confidence = 'high';
  } else {
    confidence = 'medium';
  }

  return { rootCause, confidence };
}

/**
 * Diffs two tagged benchmark runs and attributes the regression to a
 * failure category. See docs/design/regression-isolation.md for the full
 * design, including why safety-guard uses zero-tolerance instead of the
 * dominance threshold used for the other two categories.
 */
export class RegressionAnalyzer {
  analyze(baseline: BenchmarkCaseResult[], candidate: BenchmarkCaseResult[]): RegressionReport {
    const candidateById = new Map(candidate.map((c) => [c.testId, c]));

    const newlyFailing = new Map<FailureCategory, number>(CATEGORIES.map((c) => [c, 0]));
    const newlyPassing = new Map<FailureCategory, number>(CATEGORIES.map((c) => [c, 0]));

    for (const base of baseline) {
      const cand = candidateById.get(base.testId);
      if (!cand) continue;

      if (base.passed && !cand.passed && cand.failureCategory) {
        newlyFailing.set(cand.failureCategory, (newlyFailing.get(cand.failureCategory) ?? 0) + 1);
      } else if (!base.passed && cand.passed && base.failureCategory) {
        newlyPassing.set(base.failureCategory, (newlyPassing.get(base.failureCategory) ?? 0) + 1);
      }
    }

    const breakdown: CategoryDelta[] = CATEGORIES.map((category) => {
      const failing = newlyFailing.get(category) ?? 0;
      const passing = newlyPassing.get(category) ?? 0;
      return { category, newlyFailing: failing, newlyPassing: passing, net: failing - passing };
    }).sort((a, b) => b.newlyFailing - a.newlyFailing);

    const totalRegressions = sum(breakdown.map((b) => b.newlyFailing));
    const totalFixes = sum(breakdown.map((b) => b.newlyPassing));
    const safetyRegressionDetected = (newlyFailing.get('safety-guard') ?? 0) > 0;

    const { rootCause, confidence } = classify(breakdown, totalRegressions);
    const basePassRate = passRate(baseline);
    const candPassRate = passRate(candidate);

    return {
      baseline: { total: baseline.length, passed: baseline.filter((b) => b.passed).length, passRate: basePassRate },
      candidate: { total: candidate.length, passed: candidate.filter((c) => c.passed).length, passRate: candPassRate },
      deltaPassRate: candPassRate - basePassRate,
      totalRegressions,
      totalFixes,
      breakdown,
      rootCause,
      confidence,
      safetyRegressionDetected,
    };
  }
}
