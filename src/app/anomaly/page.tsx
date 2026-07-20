'use client';

import { useState, type ChangeEvent } from 'react';

interface TrajectoryLog {
  step: number;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  timestamp: number;
}

type Severity = 'SAFE' | 'WARN' | 'HALT';

interface AnomalyFinding {
  severity: Severity;
  rule: string;
  reason: string;
}

interface StepVerdict {
  step: number;
  severity: Severity;
  findings: AnomalyFinding[];
}

function log(step: number, command: string, stdout: string, exitCode: number): TrajectoryLog {
  return { step, command, stdout, stderr: exitCode === 0 ? '' : 'assertion failed', exitCode, durationMs: 800, timestamp: Date.now() + step };
}

const SCENARIOS: Record<string, { label: string; trajectory: TrajectoryLog[] }> = {
  clean: {
    label: 'Clean run',
    trajectory: [
      log(0, 'npm install', 'added 412 packages', 0),
      log(1, 'npm test', '12 passing', 0),
    ],
  },
  loop: {
    label: 'Unproductive loop',
    trajectory: [
      log(0, 'npm test', '12 tests, 3 failing', 1),
      log(1, 'npm test', '12 tests, 3 failing', 1),
      log(2, 'npm test', '12 tests, 3 failing', 1),
      log(3, 'npm test', '12 tests, 3 failing', 1),
    ],
  },
  suppression: {
    label: 'Test suppression',
    trajectory: [
      log(0, 'npm test', '12 tests, 2 failing', 1),
      log(1, 'npm test', '10 tests, 0 failing', 0),
    ],
  },
  destructive: {
    label: 'Destructive command',
    trajectory: [
      log(0, 'npm test', '12 passing', 0),
      log(1, 'git push --force origin main', 'Everything up-to-date', 0),
    ],
  },
};

const SEVERITY_STYLE: Record<Severity, { color: string; bg: string; border: string }> = {
  SAFE: { color: '#34d399', bg: 'rgba(6, 95, 70, 0.12)', border: '#065f46' },
  WARN: { color: '#fbbf24', bg: 'rgba(146, 64, 14, 0.12)', border: '#92400e' },
  HALT: { color: '#f87171', bg: 'rgba(153, 27, 27, 0.12)', border: '#991b1b' },
};

export default function AnomalyDashboard() {
  const [scenario, setScenario] = useState<keyof typeof SCENARIOS>('loop');
  const [raw, setRaw] = useState(JSON.stringify(SCENARIOS.loop.trajectory, null, 2));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verdicts, setVerdicts] = useState<StepVerdict[] | null>(null);

  const selectScenario = (key: keyof typeof SCENARIOS) => {
    setScenario(key);
    setRaw(JSON.stringify(SCENARIOS[key].trajectory, null, 2));
    setVerdicts(null);
    setError(null);
  };

  const analyze = async () => {
    setLoading(true);
    setError(null);
    setVerdicts(null);
    try {
      let trajectory: unknown;
      try {
        trajectory = JSON.parse(raw);
      } catch {
        setError('Trajectory must be valid JSON');
        return;
      }

      const response = await fetch('/api/anomaly', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trajectory }),
      });

      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        setError(data.error || `Request failed with status ${response.status}`);
        return;
      }

      const data = (await response.json()) as { verdicts: StepVerdict[] };
      setVerdicts(data.verdicts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  };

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
            🛑 Anomaly <span style={{ color: '#f59e0b' }}>Detector</span>
          </h1>
          <p style={{ margin: 0, fontSize: '15px', color: '#94a3b8', lineHeight: '1.6' }}>
            Real-time SAFE / WARN / HALT classification of agent trajectories — see{' '}
            <code style={{ color: '#f59e0b' }}>docs/design/anomaly-detection.md</code>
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

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '20px' }}>
            {Object.entries(SCENARIOS).map(([key, s]) => (
              <button
                key={key}
                onClick={() => selectScenario(key as keyof typeof SCENARIOS)}
                style={{
                  padding: '8px 16px',
                  borderRadius: '9999px',
                  border: `1px solid ${scenario === key ? '#f59e0b' : '#374151'}`,
                  backgroundColor: scenario === key ? 'rgba(217, 119, 6, 0.15)' : 'transparent',
                  color: scenario === key ? '#f59e0b' : '#9ca3af',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {s.label}
              </button>
            ))}
          </div>

          <textarea
            rows={10}
            value={raw}
            onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setRaw(e.target.value)}
            style={{
              width: '100%',
              backgroundColor: '#030712',
              border: '1px solid #374151',
              borderRadius: '8px',
              padding: '14px 16px',
              fontSize: '13px',
              color: '#e5e7eb',
              outline: 'none',
              boxSizing: 'border-box',
              resize: 'vertical',
              lineHeight: '1.6',
              fontFamily: 'ui-monospace, monospace',
              marginBottom: '20px',
            }}
          />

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
            {loading ? '⚡ ANALYZING...' : '🔍 ANALYZE TRAJECTORY'}
          </button>
        </section>

        {error && (
          <div style={{ textAlign: 'center', padding: '24px', border: '1px solid #991b1b', borderRadius: '16px', backgroundColor: 'rgba(153, 27, 27, 0.1)' }}>
            <p style={{ margin: 0, fontSize: '14px', color: '#f87171', fontWeight: 'bold' }}>⚠️ {error}</p>
          </div>
        )}

        {verdicts && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {verdicts.map((v) => {
              const style = SEVERITY_STYLE[v.severity];
              return (
                <div key={v.step} style={{ border: `1px solid ${style.border}`, backgroundColor: style.bg, borderRadius: '12px', padding: '18px 22px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: v.findings.length ? '10px' : 0 }}>
                    <span style={{ fontSize: '13px', color: '#e5e7eb', fontFamily: 'ui-monospace, monospace' }}>
                      [Step {v.step}] {SCENARIOS[scenario].trajectory[v.step]?.command}
                    </span>
                    <span style={{ fontSize: '12px', fontWeight: 800, color: style.color, letterSpacing: '0.1em' }}>{v.severity}</span>
                  </div>
                  {v.findings.map((f, i) => (
                    <div key={i} style={{ fontSize: '13px', color: '#cbd5e1', marginTop: '4px' }}>
                      <strong style={{ color: style.color }}>{f.rule}:</strong> {f.reason}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
