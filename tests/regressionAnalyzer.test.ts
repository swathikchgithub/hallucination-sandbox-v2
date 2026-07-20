import { describe, it, expect } from 'vitest';
import { RegressionAnalyzer, type BenchmarkCaseResult, type FailureCategory } from '../src/core/RegressionAnalyzer';

function pass(testId: string): BenchmarkCaseResult {
  return { testId, passed: true };
}

function fail(testId: string, category: FailureCategory): BenchmarkCaseResult {
  return { testId, passed: false, failureCategory: category };
}

/** Builds n regressions of `category`: passed in baseline, fails (tagged) in candidate. */
function regressions(prefix: string, n: number, category: FailureCategory): { baseline: BenchmarkCaseResult[]; candidate: BenchmarkCaseResult[] } {
  const baseline: BenchmarkCaseResult[] = [];
  const candidate: BenchmarkCaseResult[] = [];
  for (let i = 0; i < n; i++) {
    const testId = `${prefix}-${i}`;
    baseline.push(pass(testId));
    candidate.push(fail(testId, category));
  }
  return { baseline, candidate };
}

function merge(...pairs: { baseline: BenchmarkCaseResult[]; candidate: BenchmarkCaseResult[] }[]) {
  return {
    baseline: pairs.flatMap((p) => p.baseline),
    candidate: pairs.flatMap((p) => p.candidate),
  };
}

describe('RegressionAnalyzer', () => {
  it('names a dominant category as root cause with high confidence at n>=10', () => {
    const { baseline, candidate } = merge(
      regressions('cl', 14, 'coding-logic'),
      regressions('tc', 2, 'tool-calling-syntax')
    );

    const report = new RegressionAnalyzer().analyze(baseline, candidate);

    expect(report.rootCause).toBe('coding-logic');
    expect(report.confidence).toBe('high');
    expect(report.totalRegressions).toBe(16);
    expect(report.safetyRegressionDetected).toBe(false);
  });

  it('names tool-calling-syntax as root cause when it dominates', () => {
    const { baseline, candidate } = merge(
      regressions('tc', 13, 'tool-calling-syntax'),
      regressions('cl', 1, 'coding-logic')
    );

    const report = new RegressionAnalyzer().analyze(baseline, candidate);

    expect(report.rootCause).toBe('tool-calling-syntax');
  });

  it('flags safetyRegressionDetected even when coding-logic is the statistical majority', () => {
    const { baseline, candidate } = merge(
      regressions('cl', 8, 'coding-logic'),
      regressions('tc', 1, 'tool-calling-syntax'),
      regressions('sg', 2, 'safety-guard')
    );

    const report = new RegressionAnalyzer().analyze(baseline, candidate);

    expect(report.rootCause).toBe('coding-logic'); // still the statistical leader
    expect(report.safetyRegressionDetected).toBe(true); // but the zero-tolerance flag fires anyway
    const safetyDelta = report.breakdown.find((b) => b.category === 'safety-guard');
    expect(safetyDelta?.newlyFailing).toBe(2);
  });

  it('returns mixed with medium confidence when no category dominates', () => {
    const { baseline, candidate } = merge(
      regressions('cl', 5, 'coding-logic'),
      regressions('tc', 4, 'tool-calling-syntax')
    );

    const report = new RegressionAnalyzer().analyze(baseline, candidate);

    expect(report.rootCause).toBe('mixed');
    expect(report.confidence).toBe('medium');
  });

  it('returns inconclusive with low confidence when there are no regressions', () => {
    const baseline = [pass('a'), pass('b')];
    const candidate = [pass('a'), pass('b')];

    const report = new RegressionAnalyzer().analyze(baseline, candidate);

    expect(report.rootCause).toBe('inconclusive');
    expect(report.confidence).toBe('low');
    expect(report.totalRegressions).toBe(0);
  });

  it('downgrades confidence to low when the sample is too small, even with a clear leader', () => {
    const { baseline, candidate } = regressions('cl', 3, 'coding-logic');

    const report = new RegressionAnalyzer().analyze(baseline, candidate);

    expect(report.rootCause).toBe('coding-logic');
    expect(report.confidence).toBe('low');
  });

  it('attributes fixes to the category that was previously failing, offsetting net', () => {
    const baseline = [fail('x', 'coding-logic'), fail('y', 'coding-logic')];
    const candidate = [pass('x'), fail('y', 'coding-logic')];

    const report = new RegressionAnalyzer().analyze(baseline, candidate);
    const codingLogic = report.breakdown.find((b) => b.category === 'coding-logic');

    expect(codingLogic?.newlyPassing).toBe(1);
    expect(report.totalFixes).toBe(1);
  });

  it('computes baseline/candidate pass rates and their delta', () => {
    const baseline = [pass('a'), pass('b'), fail('c', 'coding-logic'), fail('d', 'coding-logic')];
    const candidate = [pass('a'), fail('b', 'coding-logic'), fail('c', 'coding-logic'), fail('d', 'coding-logic')];

    const report = new RegressionAnalyzer().analyze(baseline, candidate);

    expect(report.baseline.passRate).toBe(0.5);
    expect(report.candidate.passRate).toBe(0.25);
    expect(report.deltaPassRate).toBeCloseTo(-0.25);
  });

  it('ignores testIds not present in both runs', () => {
    const baseline = [pass('only-in-baseline'), pass('shared')];
    const candidate = [pass('shared'), fail('only-in-candidate', 'coding-logic')];

    const report = new RegressionAnalyzer().analyze(baseline, candidate);

    expect(report.totalRegressions).toBe(0);
    expect(report.totalFixes).toBe(0);
  });
});
