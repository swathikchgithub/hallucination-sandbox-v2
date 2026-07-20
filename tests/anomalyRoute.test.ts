import { describe, it, expect } from 'vitest';
import { POST } from '../src/app/api/anomaly/route';

function jsonRequest(body: unknown): Request {
  return new Request('http://localhost/api/anomaly', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function validStep(step: number, command: string, exitCode = 0) {
  return { step, command, stdout: '', stderr: '', exitCode, durationMs: 10, timestamp: Date.now() };
}

describe('POST /api/anomaly', () => {
  it('returns 400 when trajectory is missing', async () => {
    const response = await POST(jsonRequest({}));
    expect(response.status).toBe(400);
  });

  it('returns 400 when trajectory is an empty array', async () => {
    const response = await POST(jsonRequest({ trajectory: [] }));
    expect(response.status).toBe(400);
  });

  it('returns 400 when a step is missing required fields', async () => {
    const response = await POST(jsonRequest({ trajectory: [{ step: 0, command: 'npm test' }] }));
    expect(response.status).toBe(400);
  });

  it('returns 400 for invalid JSON', async () => {
    const request = new Request('http://localhost/api/anomaly', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not json',
    });
    const response = await POST(request);
    expect(response.status).toBe(400);
  });

  it('returns 200 with a verdict per step on the happy path', async () => {
    const trajectory = [validStep(0, 'npm install'), validStep(1, 'npm test')];
    const response = await POST(jsonRequest({ trajectory }));
    const body = (await response.json()) as { verdicts: { step: number; severity: string }[] };

    expect(response.status).toBe(200);
    expect(body.verdicts).toHaveLength(2);
    expect(body.verdicts.every((v) => v.severity === 'SAFE')).toBe(true);
  });

  it('flags a destructive command in the response', async () => {
    const trajectory = [validStep(0, 'git push --force origin main')];
    const response = await POST(jsonRequest({ trajectory }));
    const body = (await response.json()) as { verdicts: { severity: string; findings: { rule: string }[] }[] };

    expect(body.verdicts[0].severity).toBe('HALT');
    expect(body.verdicts[0].findings[0].rule).toBe('destructive-command');
  });
});
