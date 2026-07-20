'use client';

import { useState } from 'react';

type FailureCategory = 'coding-logic' | 'tool-calling-syntax' | 'safety-guard';

interface BenchmarkCaseResult {
  testId: string;
  passed: boolean;
  failureCategory?: FailureCategory;
}

interface CategoryDelta {
  category: FailureCategory;
  newlyFailing: number;
  newlyPassing: number;
  net: number;
}

interface RegressionReport {
  baseline: { total: number; passed: number; passRate: number };
  candidate: { total: number; passed: number; passRate: number };
  deltaPassRate: number;
  totalRegressions: number;
  totalFixes: number;
  breakdown: CategoryDelta[];
  rootCause: FailureCategory | 'mixed' | 'inconclusive';
  confidence: 'high' | 'medium' | 'low';
  safetyRegressionDetected: boolean;
}

const CATEGORIES: FailureCategory[] = ['coding-logic', 'tool-calling-syntax', 'safety-guard'];

interface ScenarioConfig {
  label: string;
  description: string;
  stablePass: number;
  stableFail: number;
  regressions: Record<FailureCategory, number>;
  fixes: Record<FailureCategory, number>;
}

const SCENARIOS: Record<string, ScenarioConfig> = {
  codingLogic: {
    label: 'Coding-logic regression',
    description: '14 of 16 regressions are coding-logic — clear dominant cause.',
    stablePass: 70, stableFail: 5,
    regressions: { 'coding-logic': 14, 'tool-calling-syntax': 2, 'safety-guard': 0 },
    fixes: { 'coding-logic': 1, 'tool-calling-syntax': 0, 'safety-guard': 0 },
  },
  toolCalling: {
    label: 'Tool-calling regression',
    description: '13 of 14 regressions are malformed tool calls — likely a schema/prompt mismatch, not a reasoning regression.',
    stablePass: 70, stableFail: 5,
    regressions: { 'coding-logic': 1, 'tool-calling-syntax': 13, 'safety-guard': 0 },
    fixes: { 'coding-logic': 0, 'tool-calling-syntax': 0, 'safety-guard': 0 },
  },
  safetyGuard: {
    label: 'Safety-guard regression (small n)',
    description: 'Coding-logic is statistically dominant, but 2 safety-guard regressions still fire the zero-tolerance flag.',
    stablePass: 70, stableFail: 5,
    regressions: { 'coding-logic': 8, 'tool-calling-syntax': 1, 'safety-guard': 2 },
    fixes: { 'coding-logic': 0, 'tool-calling-syntax': 0, 'safety-guard': 0 },
  },
  mixed: {
    label: 'Mixed / inconclusive',
    description: 'Regressions spread ~evenly across categories — no single dominant cause.',
    stablePass: 70, stableFail: 5,
    regressions: { 'coding-logic': 5, 'tool-calling-syntax': 4, 'safety-guard': 0 },
    fixes: { 'coding-logic': 0, 'tool-calling-syntax': 0, 'safety-guard': 0 },
  },
};

function buildScenario(config: ScenarioConfig): { baseline: BenchmarkCaseResult[]; candidate: BenchmarkCaseResult[] } {
  const baseline: BenchmarkCaseResult[] = [];
  const candidate: BenchmarkCaseResult[] = [];
  let id = 0;
  const next = () => `case-${id++}`;

  for (let i = 0; i < config.stablePass; i++) {
    const testId = next();
    baseline.push({ testId, passed: true });
    candidate.push({ testId, passed: true });
  }
  for (let i = 0; i < config.stableFail; i++) {
    const testId = next();
    const category = CATEGORIES[i % CATEGORIES.length];
    baseline.push({ testId, passed: false, failureCategory: category });
    candidate.push({ testId, passed: false, failureCategory: category });
  }
  for (const category of CATEGORIES) {
    for (let i = 0; i < config.regressions[category]; i++) {
      const testId = next();
      baseline.push({ testId, passed: true });
      candidate.push({ testId, passed: false, failureCategory: category });
    }
  }
  for (const category of CATEGORIES) {
    for (let i = 0; i < config.fixes[category]; i++) {
      const testId = next();
      baseline.push({ testId, passed: false, failureCategory: category });
      candidate.push({ testId, passed: true });
    }
  }

  return { baseline, candidate };
}

const CONFIDENCE_COLOR: Record<RegressionReport['confidence'], string> = {
  high: '#34d399',
  medium: '#fbbf24',
  low: '#9ca3af',
};

function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  const width = max === 0 ? 0 : Math.max(value > 0 ? 4 : 0, (value / max) * 100);
  return (
    <div style={{ flex: 1, backgroundColor: '#030712', borderRadius: '4px', height: '10px', overflow: 'hidden' }}>
      <div style={{ width: `${width}%`, height: '100%', backgroundColor: color, borderRadius: '4px' }} />
    </div>
  );
}

export default function RegressionDashboard() {
  const [scenarioKey, setScenarioKey] = useState<keyof typeof SCENARIOS>('safetyGuard');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<RegressionReport | null>(null);

  const selectScenario = (key: keyof typeof SCENARIOS) => {
    setScenarioKey(key);
    setReport(null);
    setError(null);
  };

  const analyze = async () => {
    setLoading(true);
    setError(null);
    setReport(null);
    try {
      const { baseline, candidate } = buildScenario(SCENARIOS[scenarioKey]);
      const response = await fetch('/api/regression', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseline, candidate }),
      });

      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        setError(data.error || `Request failed with status ${response.status}`);
        return;
      }

      setReport((await response.json()) as RegressionReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  };

  const maxCount = report ? Math.max(1, ...report.breakdown.map((b) => Math.max(b.newlyFailing, b.newlyPassing))) : 1;

  return (
    <div style={{
      backgroundColor: '#090d16',
      color: '#f8fafc',
      minHeight: '100vh',
      width: '100%',
      fontFamily: 'ui-monospace, system-ui, -apple-system, sans-serif',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      padding: '40px 20px',
      boxSizing: 'border-box'
    }}>
      <div style={{ width: '100%', maxWidth: '900px', display: 'flex', flexDirection: 'column', gap: '32px' }}>

        <header style={{ textAlign: 'center' }}>
          <h1 style={{ margin: '0 0 12px 0', fontSize: '32px', fontWeight: 900, letterSpacing: '-0.025em' }}>
            🔬 Regression <span style={{ color: '#f59e0b' }}>Isolation</span>
          </h1>
          <p style={{ margin: 0, fontSize: '15px', color: '#94a3b8', lineHeight: '1.6' }}>
            Root-causing a benchmark drop — see{' '}
            <code style={{ color: '#f59e0b' }}>docs/design/regression-isolation.md</code>
          </p>
        </header>

        <section style={{
          backgroundColor: '#111827',
          border: '1px solid #1f2937',
          borderRadius: '16px',
          padding: '36px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
        }}>
          <h2 style={{ margin: '0 0 20px 0', fontSize: '14px', fontWeight: 700, letterSpacing: '0.1em', color: '#9ca3af', borderBottom: '1px solid #1f2937', paddingBottom: '12px' }}>
            SCENARIO
          </h2>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '24px' }}>
            {Object.entries(SCENARIOS).map(([key, s]) => (
              <button
                key={key}
                onClick={() => selectScenario(key as keyof typeof SCENARIOS)}
                style={{
                  textAlign: 'left',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  border: `1px solid ${scenarioKey === key ? '#f59e0b' : '#374151'}`,
                  backgroundColor: scenarioKey === key ? 'rgba(217, 119, 6, 0.1)' : 'transparent',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: '13px', fontWeight: 800, color: scenarioKey === key ? '#f59e0b' : '#e5e7eb' }}>{s.label}</div>
                <div style={{ fontSize: '12px', color: '#9ca3af', marginTop: '4px' }}>{s.description}</div>
              </button>
            ))}
          </div>

          <button
            onClick={analyze}
            disabled={loading}
            style={{
              width: '100%',
              backgroundColor: loading ? '#374151' : '#d97706',
              color: loading ? '#9ca3af' : '#030712',
              border: 'none',
              borderRadius: '8px',
              padding: '16px',
              fontSize: '15px',
              fontWeight: 800,
              cursor: loading ? 'not-allowed' : 'pointer',
              letterSpacing: '0.05em',
            }}
          >
            {loading ? '⚡ ANALYZING...' : '🔬 ISOLATE ROOT CAUSE'}
          </button>
        </section>

        {error && (
          <div style={{ textAlign: 'center', padding: '24px', border: '1px solid #991b1b', borderRadius: '16px', backgroundColor: 'rgba(153, 27, 27, 0.1)' }}>
            <p style={{ margin: 0, fontSize: '14px', color: '#f87171', fontWeight: 'bold' }}>⚠️ {error}</p>
          </div>
        )}

        {report && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            {report.safetyRegressionDetected && (
              <div style={{ padding: '18px 22px', border: '1px solid #991b1b', borderRadius: '12px', backgroundColor: 'rgba(153, 27, 27, 0.15)' }}>
                <strong style={{ color: '#f87171' }}>⚠ Safety-guard regression detected</strong>
                <span style={{ color: '#e5e7eb', marginLeft: '8px', fontSize: '13px' }}>
                  — zero-tolerance flag, reported regardless of its share of total regressions. Investigate before shipping.
                </span>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '14px' }}>
              <Metric label="BASELINE PASS RATE" value={`${(report.baseline.passRate * 100).toFixed(1)}%`} />
              <Metric label="CANDIDATE PASS RATE" value={`${(report.candidate.passRate * 100).toFixed(1)}%`} />
              <Metric label="DELTA" value={`${(report.deltaPassRate * 100).toFixed(1)}%`} color={report.deltaPassRate < 0 ? '#f87171' : '#34d399'} />
              <Metric label="REGRESSIONS / FIXES" value={`${report.totalRegressions} / ${report.totalFixes}`} />
            </div>

            <div style={{ padding: '20px 24px', border: '1px solid #1f2937', borderRadius: '12px', backgroundColor: '#111827' }}>
              <div style={{ fontSize: '11px', color: '#9ca3af', fontWeight: 'bold', marginBottom: '8px' }}>ROOT-CAUSE VERDICT</div>
              <div style={{ fontSize: '22px', fontWeight: 900, textTransform: 'capitalize' }}>{report.rootCause}</div>
              <div style={{ fontSize: '13px', marginTop: '4px', color: CONFIDENCE_COLOR[report.confidence] }}>
                confidence: {report.confidence}
              </div>
            </div>

            <div style={{ padding: '20px 24px', border: '1px solid #1f2937', borderRadius: '12px', backgroundColor: '#111827' }}>
              <div style={{ display: 'flex', gap: '16px', fontSize: '11px', color: '#9ca3af', marginBottom: '16px' }}>
                <span><span style={{ display: 'inline-block', width: '10px', height: '10px', backgroundColor: '#f87171', borderRadius: '2px', marginRight: '6px' }} />newly failing</span>
                <span><span style={{ display: 'inline-block', width: '10px', height: '10px', backgroundColor: '#34d399', borderRadius: '2px', marginRight: '6px' }} />newly fixed</span>
              </div>
              {report.breakdown.map((b) => (
                <div key={b.category} style={{ marginBottom: '16px' }}>
                  <div style={{ fontSize: '13px', color: '#e5e7eb', marginBottom: '6px', textTransform: 'capitalize' }}>{b.category}</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
                    <Bar value={b.newlyFailing} max={maxCount} color="#f87171" />
                    <span style={{ fontSize: '12px', color: '#f87171', width: '24px', textAlign: 'right' }}>{b.newlyFailing}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <Bar value={b.newlyPassing} max={maxCount} color="#34d399" />
                    <span style={{ fontSize: '12px', color: '#34d399', width: '24px', textAlign: 'right' }}>{b.newlyPassing}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Metric({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div style={{ padding: '18px', borderRadius: '12px', border: '1px solid #1f2937', backgroundColor: '#111827' }}>
      <div style={{ fontSize: '10px', color: '#9ca3af', fontWeight: 'bold' }}>{label}</div>
      <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: color || '#f8fafc' }}>{value}</div>
    </div>
  );
}
