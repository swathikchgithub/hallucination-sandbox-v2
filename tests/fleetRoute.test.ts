import { describe, it, expect, vi, beforeEach } from 'vitest';

const { evaluateAgentActionMock } = vi.hoisted(() => ({
  evaluateAgentActionMock: vi.fn(),
}));

vi.mock('../src/core/SandboxEvaluator', () => ({
  SandboxEvaluator: vi.fn().mockImplementation(() => ({
    evaluateAgentAction: evaluateAgentActionMock,
  })),
}));

import { POST } from '../src/app/api/fleet/route';

function jsonRequest(body: unknown): Request {
  return new Request('http://localhost/api/fleet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function validJob(id: string) {
  return { id, testId: id, repoUrl: 'https://github.com/mock/repo.git', agentCommand: `run-${id}` };
}

describe('POST /api/fleet', () => {
  beforeEach(() => {
    evaluateAgentActionMock.mockReset();
  });

  it('returns 400 when mode is missing or invalid', async () => {
    const response = await POST(jsonRequest({ jobs: [validJob('a')] }));
    expect(response.status).toBe(400);
  });

  it('returns 400 when jobs is empty', async () => {
    const response = await POST(jsonRequest({ mode: 'simulate', jobs: [] }));
    expect(response.status).toBe(400);
  });

  it('returns 400 when a job has an invalid repoUrl', async () => {
    const response = await POST(
      jsonRequest({ mode: 'simulate', jobs: [{ ...validJob('a'), repoUrl: 'not-a-url' }] })
    );
    expect(response.status).toBe(400);
  });

  it('returns 400 when live mode exceeds its job cap', async () => {
    const jobs = Array.from({ length: 11 }, (_, i) => validJob(`job-${i}`));
    const response = await POST(jsonRequest({ mode: 'live', jobs }));
    expect(response.status).toBe(400);
    expect(evaluateAgentActionMock).not.toHaveBeenCalled();
  });

  it('runs a simulated fleet and returns aggregate results', async () => {
    const jobs = Array.from({ length: 25 }, (_, i) => validJob(`job-${i}`));
    const response = await POST(jsonRequest({ mode: 'simulate', jobs, maxConcurrency: 10 }));
    const body = (await response.json()) as { total: number; passed: number; failed: number; flaky: number };

    expect(response.status).toBe(200);
    expect(body.total).toBe(25);
    expect(body.passed + body.failed + body.flaky).toBe(25);
  });

  it('delegates to SandboxEvaluator in live mode', async () => {
    evaluateAgentActionMock.mockResolvedValue({
      isCorrect: true,
      astValid: true,
      infrastructureNoiseDetected: false,
      trajectory: [],
    });

    const response = await POST(jsonRequest({ mode: 'live', jobs: [validJob('a')] }));
    const body = (await response.json()) as { total: number; passed: number };

    expect(response.status).toBe(200);
    expect(evaluateAgentActionMock).toHaveBeenCalledWith('https://github.com/mock/repo.git', 'run-a');
    expect(body.total).toBe(1);
    expect(body.passed).toBe(1);
  });
});
