'use client';

import { useState, type ChangeEvent, type CSSProperties, type ReactNode } from 'react';

interface JobOutcome {
  jobId: string;
  testId: string;
  status: 'passed' | 'failed' | 'flaky';
  attempts: number;
  quarantined: boolean;
  durationMs: number;
}

interface FleetRunSummary {
  total: number;
  passed: number;
  failed: number;
  flaky: number;
  quarantined: number;
  rejected: number;
  throughputPerMinute: number;
  p50DurationMs: number;
  p95DurationMs: number;
  outcomes: JobOutcome[];
}

const STATUS_COLOR: Record<JobOutcome['status'], string> = {
  passed: '#34d399',
  failed: '#f87171',
  flaky: '#fbbf24',
};

function buildSimulatedJobs(numTests: number, runsPerTest: number) {
  const jobs = [];
  for (let t = 0; t < numTests; t++) {
    for (let r = 0; r < runsPerTest; r++) {
      jobs.push({
        id: `${t}-${r}`,
        testId: `test-${t}`,
        repoUrl: 'https://github.com/mock/repo.git',
        agentCommand: `run-integration-test-${t}`,
        priority: t,
      });
    }
  }
  return jobs;
}

export default function FleetDashboard() {
  const [numTests, setNumTests] = useState(20);
  const [runsPerTest, setRunsPerTest] = useState(10);
  const [maxConcurrency, setMaxConcurrency] = useState(50);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<FleetRunSummary | null>(null);

  const totalJobs = numTests * runsPerTest;

  const runFleet = async () => {
    setLoading(true);
    setError(null);
    setSummary(null);
    try {
      const response = await fetch('/api/fleet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'simulate',
          maxConcurrency,
          jobs: buildSimulatedJobs(numTests, runsPerTest),
        }),
      });

      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        setError(data.error || `Request failed with status ${response.status}`);
        return;
      }

      setSummary((await response.json()) as FleetRunSummary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  };

  const quarantinedTestIds = summary
    ? Array.from(new Set(summary.outcomes.filter((o) => o.quarantined).map((o) => o.testId)))
    : [];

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
      <div style={{ width: '100%', maxWidth: '1000px', display: 'flex', flexDirection: 'column', gap: '32px' }}>

        <header style={{ textAlign: 'center', marginBottom: '8px' }}>
          <h1 style={{ margin: '0 0 12px 0', fontSize: '32px', fontWeight: 900, letterSpacing: '-0.025em' }}>
            🚦 Fleet <span style={{ color: '#f59e0b' }}>Orchestrator</span>
          </h1>
          <p style={{ margin: 0, fontSize: '15px', color: '#94a3b8', lineHeight: '1.6' }}>
            Priority scheduling, bounded concurrency, flaky-test classification & quarantine — see{' '}
            <code style={{ color: '#f59e0b' }}>docs/design/scaled-harness.md</code>
          </p>
        </header>

        <section style={{
          backgroundColor: '#111827',
          border: '1px solid #1f2937',
          borderRadius: '16px',
          padding: '36px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
        }}>
          <h2 style={{ margin: '0 0 24px 0', fontSize: '14px', fontWeight: 700, letterSpacing: '0.1em', color: '#9ca3af', borderBottom: '1px solid #1f2937', paddingBottom: '12px' }}>
            SIMULATED FLEET RUN
          </h2>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '20px', marginBottom: '24px' }}>
            <Field label="DISTINCT TESTS">
              <input type="number" min={1} max={500} value={numTests}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setNumTests(Number(e.target.value))}
                style={inputStyle} />
            </Field>
            <Field label="RUNS PER TEST">
              <input type="number" min={1} max={50} value={runsPerTest}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setRunsPerTest(Number(e.target.value))}
                style={inputStyle} />
            </Field>
            <Field label="MAX CONCURRENCY">
              <input type="number" min={1} max={200} value={maxConcurrency}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setMaxConcurrency(Number(e.target.value))}
                style={inputStyle} />
            </Field>
          </div>

          <p style={{ margin: '0 0 24px 0', fontSize: '13px', color: '#6b7280' }}>
            Submits {totalJobs.toLocaleString()} jobs to a deterministic simulated evaluator (no real sandboxes, no cost) through the same FleetOrchestrator used by live runs.
          </p>

          <button
            onClick={runFleet}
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
            {loading ? '⚡ DRAINING QUEUE...' : `🚀 RUN ${totalJobs.toLocaleString()} JOBS`}
          </button>
        </section>

        {error && (
          <div style={{ textAlign: 'center', padding: '24px', border: '1px solid #991b1b', borderRadius: '16px', backgroundColor: 'rgba(153, 27, 27, 0.1)' }}>
            <p style={{ margin: 0, fontSize: '14px', color: '#f87171', fontWeight: 'bold' }}>⚠️ {error}</p>
          </div>
        )}

        {summary && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '14px' }}>
              <Metric label="TOTAL" value={summary.total} />
              <Metric label="PASSED" value={summary.passed} color="#34d399" />
              <Metric label="FLAKY" value={summary.flaky} color="#fbbf24" />
              <Metric label="FAILED" value={summary.failed} color="#f87171" />
              <Metric label="QUARANTINED TESTS" value={quarantinedTestIds.length} color="#fbbf24" />
              <Metric label="REJECTED (backpressure)" value={summary.rejected} />
              <Metric label="THROUGHPUT/MIN" value={Math.round(summary.throughputPerMinute)} />
              <Metric label="P50 / P95 (ms)" value={`${Math.round(summary.p50DurationMs)} / ${Math.round(summary.p95DurationMs)}`} />
            </div>

            {quarantinedTestIds.length > 0 && (
              <div style={{ fontSize: '13px', color: '#9ca3af', backgroundColor: '#111827', border: '1px solid #1f2937', borderRadius: '12px', padding: '16px' }}>
                <strong style={{ color: '#fbbf24' }}>Auto-quarantined</strong> (flake rate above threshold, excluded from the blocking gate): {quarantinedTestIds.join(', ')}
              </div>
            )}

            <div style={{ backgroundColor: '#111827', border: '1px solid #1f2937', borderRadius: '16px', overflow: 'hidden' }}>
              <div style={{ backgroundColor: '#030712', padding: '14px 24px', borderBottom: '1px solid #1f2937', fontSize: '12px', color: '#9ca3af', fontWeight: 'bold' }}>
                JOB OUTCOMES (first 200 shown)
              </div>
              <div style={{ maxHeight: '420px', overflowY: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                  <thead>
                    <tr style={{ color: '#6b7280', textAlign: 'left' }}>
                      <th style={thStyle}>Job</th>
                      <th style={thStyle}>Test</th>
                      <th style={thStyle}>Status</th>
                      <th style={thStyle}>Attempts</th>
                      <th style={thStyle}>Quarantined</th>
                      <th style={thStyle}>Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.outcomes.slice(0, 200).map((o) => (
                      <tr key={o.jobId} style={{ borderTop: '1px solid #1f2937' }}>
                        <td style={tdStyle}>{o.jobId}</td>
                        <td style={tdStyle}>{o.testId}</td>
                        <td style={{ ...tdStyle, color: STATUS_COLOR[o.status], fontWeight: 'bold' }}>{o.status}</td>
                        <td style={tdStyle}>{o.attempts}</td>
                        <td style={tdStyle}>{o.quarantined ? 'yes' : ''}</td>
                        <td style={tdStyle}>{Math.round(o.durationMs)}ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const inputStyle: CSSProperties = {
  width: '100%',
  backgroundColor: '#030712',
  border: '1px solid #374151',
  borderRadius: '8px',
  padding: '12px 14px',
  fontSize: '15px',
  color: '#f59e0b',
  outline: 'none',
  boxSizing: 'border-box',
  fontFamily: 'ui-monospace, monospace',
};

const thStyle: CSSProperties = { padding: '10px 16px', fontWeight: 'normal' };
const tdStyle: CSSProperties = { padding: '10px 16px', color: '#e5e7eb' };

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label style={{ display: 'block', fontSize: '11px', color: '#9ca3af', marginBottom: '8px', fontWeight: 'bold', letterSpacing: '0.05em' }}>
        {label}
      </label>
      {children}
    </div>
  );
}

function Metric({ label, value, color }: { label: string; value: string | number; color?: string }) {
  return (
    <div style={{ padding: '18px', borderRadius: '12px', border: '1px solid #1f2937', backgroundColor: '#111827' }}>
      <div style={{ fontSize: '10px', color: '#9ca3af', fontWeight: 'bold' }}>{label}</div>
      <div style={{ fontSize: '20px', fontWeight: 'bold', marginTop: '6px', color: color || '#f8fafc' }}>{value}</div>
    </div>
  );
}
