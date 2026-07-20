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

interface EvaluationResult {
  isCorrect: boolean;
  infrastructureNoiseDetected: boolean;
  trajectory: TrajectoryLog[];
  astValid: boolean;
  failureReason?: string;
}

export default function Dashboard() {
  const [repoUrl, setRepoUrl] = useState('https://github.com/octocat/Hello-World.git');
  const [agentCommand, setAgentCommand] = useState('mkdir -p src && echo "export const status = \'verified\';" > src/index.js && echo \'{"name":"mock","scripts":{"test":"exit 0"}}\' > package.json');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<EvaluationResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const triggerEvaluation = async () => {
    setLoading(true);
    setResult(null);
    setError(null);
    try {
      const response = await fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl, agentCommand }),
      });

      if (!response.ok) {
        const data = (await response.json()) as { error?: string };
        setError(data.error || `Request failed with status ${response.status}`);
        return;
      }

      const data = (await response.json()) as EvaluationResult;
      setResult(data);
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
      justifyContent: 'center',
      padding: '40px 20px',
      boxSizing: 'border-box'
    }}>
<div style={{ width: '100%', maxWidth: '850px', display: 'flex', flexDirection: 'column', gap: '32px' }}>
        
        {/* Centered Header */}
        <header style={{
          textAlign: 'center',
          marginBottom: '40px'
        }}>
          <h1 style={{ margin: '0 0 12px 0', fontSize: '36px', fontWeight: 900, letterSpacing: '-0.025em' }}>
            🛡️ Claude Code <span style={{ color: '#f59e0b' }}>Eval Sandbox</span>
          </h1>
          <p style={{ margin: 0, fontSize: '15px', color: '#94a3b8', lineHeight: '1.6' }}>
            Dynamic Agentic Trajectory Validation & Runtime Noise Isolation
          </p>
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            backgroundColor: '#111827',
            border: '1px solid #1f2937',
            padding: '6px 16px',
            borderRadius: '9999px',
            fontSize: '13px',
            color: '#9ca3af',
            marginTop: '16px'
          }}>
            <span style={{ width: '8px', height: '8px', backgroundColor: '#10b981', borderRadius: '50%' }}></span>
            MicroVM Status: Active
          </div>
        </header>

        {/* Big Centered Configuration Card */}
        <section style={{
          backgroundColor: '#111827',
          border: '1px solid #1f2937',
          borderRadius: '16px',
          padding: '36px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
          marginBottom: '32px'
        }}>
          <h2 style={{ margin: '0 0 24px 0', fontSize: '14px', fontWeight: 700, letterSpacing: '0.1em', color: '#9ca3af', borderBottom: '1px solid #1f2937', paddingBottom: '12px' }}>
            SYSTEM CONFIGURATION PAYLOAD
          </h2>
          
          <div style={{ marginBottom: '24px' }}>
            <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '10px', fontWeight: 'bold', letterSpacing: '0.05em' }}>
              HYDRATION TARGET REPOSITORY
            </label>
            <input 
              type="text" 
              value={repoUrl}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setRepoUrl(e.target.value)}
              style={{
                width: '100%',
                backgroundColor: '#030712',
                border: '1px solid #374151',
                borderRadius: '8px',
                padding: '14px 16px',
                fontSize: '15px',
                color: '#f59e0b',
                outline: 'none',
                boxSizing: 'border-box',
                fontFamily: 'ui-monospace, monospace'
              }}
            />
          </div>

          <div style={{ marginBottom: '28px' }}>
            <label style={{ display: 'block', fontSize: '12px', color: '#9ca3af', marginBottom: '10px', fontWeight: 'bold', letterSpacing: '0.05em' }}>
              AGENT BASH SEQUENCE (SANDBOX MUTATION)
            </label>
            <textarea 
              rows={5}
              value={agentCommand}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setAgentCommand(e.target.value)}
              style={{
                width: '100%',
                backgroundColor: '#030712',
                border: '1px solid #374151',
                borderRadius: '8px',
                padding: '14px 16px',
                fontSize: '14px',
                color: '#e5e7eb',
                outline: 'none',
                boxSizing: 'border-box',
                resize: 'none',
                lineHeight: '1.6',
                fontFamily: 'ui-monospace, monospace'
              }}
            />
          </div>

          <button
            onClick={triggerEvaluation}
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
              transition: 'background-color 0.15s ease'
            }}
          >
            {loading ? '⚡ ALLOCATING FIRECRACKER SANDBOX...' : '🔥 INITIATE RUN'}
          </button>
        </section>

        {/* Results Stream Block */}
        <section style={{ width: '100%' }}>
          {error && (
            <div style={{
              textAlign: 'center',
              padding: '24px',
              border: '1px solid #991b1b',
              borderRadius: '16px',
              backgroundColor: 'rgba(153, 27, 27, 0.1)',
              marginBottom: '24px'
            }}>
              <p style={{ margin: 0, fontSize: '14px', color: '#f87171', fontWeight: 'bold' }}>⚠️ {error}</p>
            </div>
          )}

          {!result && !loading && !error && (
            <div style={{
              textAlign: 'center',
              padding: '40px',
              border: '2px dashed #374151',
              borderRadius: '16px',
              backgroundColor: 'rgba(17, 24, 39, 0.3)'
            }}>
              <p style={{ margin: 0, fontSize: '14px', color: '#6b7280' }}>Ready for execution loop initialization.</p>
            </div>
          )}

          {loading && (
            <div style={{
              textAlign: 'center',
              padding: '48px',
              border: '1px solid #d97706',
              borderRadius: '16px',
              backgroundColor: 'rgba(217, 119, 6, 0.03)'
            }}>
              <p style={{ margin: 0, fontSize: '16px', color: '#f59e0b', fontWeight: 'bold' }}>🚀 MicroVM Environment Spawning...</p>
              <p style={{ margin: '6px 0 0 0', fontSize: '13px', color: '#9ca3af' }}>Executing target parameters inside dynamic run track.</p>
            </div>
          )}

          {result && (
            <div style={{ width: '100%' }}>
              {/* Scorecards Row */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                gap: '16px',
                marginBottom: '32px'
              }}>
                <div style={{
                  padding: '20px',
                  borderRadius: '12px',
                  border: result.isCorrect ? '1px solid #065f46' : '1px solid #991b1b',
                  backgroundColor: result.isCorrect ? 'rgba(6, 95, 70, 0.15)' : 'rgba(153, 27, 27, 0.15)'
                }}>
                  <div style={{ fontSize: '11px', color: '#9ca3af', fontWeight: 'bold' }}>GRADING LOGIC</div>
                  <div style={{ fontSize: '18px', fontWeight: 'bold', marginTop: '6px', color: result.isCorrect ? '#34d399' : '#f87171' }}>
                    {result.isCorrect ? '✓ SUCCESS_PASS' : '✗ SUITE_FAILED'}
                  </div>
                </div>

                <div style={{
                  padding: '20px',
                  borderRadius: '12px',
                  border: result.astValid ? '1px solid #065f46' : '1px solid #991b1b',
                  backgroundColor: result.astValid ? 'rgba(6, 95, 70, 0.15)' : 'rgba(153, 27, 27, 0.15)'
                }}>
                  <div style={{ fontSize: '11px', color: '#9ca3af', fontWeight: 'bold' }}>AST COMPLIANCE</div>
                  <div style={{ fontSize: '18px', fontWeight: 'bold', marginTop: '6px', color: result.astValid ? '#34d399' : '#f87171' }}>
                    {result.astValid ? '✓ STRUCT_VALID' : '✗ PARSING_ERROR'}
                  </div>
                </div>

                <div style={{
                  padding: '20px',
                  borderRadius: '12px',
                  border: result.infrastructureNoiseDetected ? '1px solid #92400e' : '1px solid #1f2937',
                  backgroundColor: result.infrastructureNoiseDetected ? 'rgba(146, 64, 14, 0.15)' : '#111827'
                }}>
                  <div style={{ fontSize: '11px', color: '#9ca3af', fontWeight: 'bold' }}>INFRASTRUCTURE NOISE</div>
                  <div style={{ fontSize: '18px', fontWeight: 'bold', marginTop: '6px', color: result.infrastructureNoiseDetected ? '#fbbf24' : '#9ca3af' }}>
                    {result.infrastructureNoiseDetected ? '⚠️ NOISE_DETECTED' : '✓ CLEAN_SIGNAL'}
                  </div>
                </div>
              </div>

              {!result.isCorrect && result.failureReason && (
                <div style={{
                  padding: '20px 24px',
                  borderRadius: '12px',
                  border: '1px solid #991b1b',
                  backgroundColor: 'rgba(153, 27, 27, 0.1)',
                  marginBottom: '24px'
                }}>
                  <div style={{ fontSize: '11px', color: '#f87171', fontWeight: 'bold', letterSpacing: '0.05em', marginBottom: '8px' }}>
                    ⚠ WHY IT FAILED
                  </div>
                  <pre style={{
                    margin: 0,
                    fontSize: '13px',
                    color: '#fca5a5',
                    whiteSpace: 'pre-wrap',
                    fontFamily: 'ui-monospace, monospace',
                    lineHeight: '1.6'
                  }}>{result.failureReason}</pre>
                </div>
              )}

              {/* Console logs output */}
              <div style={{
                backgroundColor: '#111827',
                border: '1px solid #1f2937',
                borderRadius: '16px',
                overflow: 'hidden'
              }}>
                <div style={{
                  backgroundColor: '#030712',
                  padding: '14px 24px',
                  borderBottom: '1px solid #1f2937',
                  fontSize: '12px',
                  color: '#9ca3af',
                  fontWeight: 'bold'
                }}>
                  AGENT PIPELINE EXECUTION TRACE
<div style={{ padding: '24px', maxHeight: '380px', overflowY: 'auto' }}>
  {/* The optional chain and fallback prevent crashes if trajectory is missing */}
{(result.trajectory || []).map((log) => (
    <div key={log.step} style={{ marginBottom: '20px' }}>
      <div style={{ color: '#f59e0b', fontWeight: 'bold', marginBottom: '8px', fontSize: '13px' }}>
        $ [Step {log.step}] {log.command}
        <span style={{ color: '#6b7280', fontWeight: 'normal', marginLeft: '10px' }}>
          exit={log.exitCode} · {Math.round(log.durationMs)}ms
        </span>
      </div>
      {log.stdout && (
        <pre style={{
          backgroundColor: '#030712',
          color: '#34d399',
          padding: '16px',
          borderRadius: '8px',
          margin: 0,
          overflowX: 'auto',
          whiteSpace: 'pre-wrap',
          border: '1px solid #1f2937',
          lineHeight: '1.6'
        }}>{log.stdout}</pre>
      )}
      {log.stderr && (
        <pre style={{
          backgroundColor: 'rgba(153, 27, 27, 0.1)',
          color: '#f87171',
          padding: '16px',
          borderRadius: '8px',
          margin: '8px 0 0 0',
          overflowX: 'auto',
          whiteSpace: 'pre-wrap',
          border: '1px solid rgba(153, 27, 27, 0.2)',
          lineHeight: '1.6'
        }}>{log.stderr}</pre>
      )}
    </div>
  ))}
</div>
                </div>
              </div>

            </div>
          )}
        </section>
        
      </div>
    </div>
  );
}
