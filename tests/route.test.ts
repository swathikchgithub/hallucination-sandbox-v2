import { describe, it, expect, vi, beforeEach } from 'vitest';

const { evaluateAgentActionMock } = vi.hoisted(() => ({
  evaluateAgentActionMock: vi.fn(),
}));

vi.mock('../src/core/SandboxEvaluator', () => ({
  SandboxEvaluator: vi.fn().mockImplementation(() => ({
    evaluateAgentAction: evaluateAgentActionMock,
  })),
}));

import { POST } from '../src/app/api/evaluate/route';

function jsonRequest(body: unknown): Request {
  return new Request('http://localhost/api/evaluate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/evaluate', () => {
  beforeEach(() => {
    evaluateAgentActionMock.mockReset();
  });

  it('returns 200 with the evaluation result on the happy path', async () => {
    const mockResult = {
      isCorrect: true,
      astValid: true,
      infrastructureNoiseDetected: false,
      trajectory: [],
    };
    evaluateAgentActionMock.mockResolvedValue(mockResult);

    const response = await POST(jsonRequest({ repoUrl: 'https://github.com/mock/repo.git', agentCommand: 'npm test' }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(mockResult);
  });

  it('returns 400 when repoUrl is missing', async () => {
    const response = await POST(jsonRequest({ agentCommand: 'npm test' }));
    expect(response.status).toBe(400);
    expect(evaluateAgentActionMock).not.toHaveBeenCalled();
  });

  it('returns 400 when repoUrl is not a valid https URL', async () => {
    const response = await POST(jsonRequest({ repoUrl: 'file:///etc/passwd', agentCommand: 'npm test' }));
    expect(response.status).toBe(400);
    expect(evaluateAgentActionMock).not.toHaveBeenCalled();
  });

  it('returns 400 when agentCommand is empty', async () => {
    const response = await POST(jsonRequest({ repoUrl: 'https://github.com/mock/repo.git', agentCommand: '   ' }));
    expect(response.status).toBe(400);
    expect(evaluateAgentActionMock).not.toHaveBeenCalled();
  });

  it('returns 400 when the request body is not valid JSON', async () => {
    const request = new Request('http://localhost/api/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not json',
    });
    const response = await POST(request);
    expect(response.status).toBe(400);
  });

  it('returns 500 without leaking internal error details when the evaluator throws', async () => {
    evaluateAgentActionMock.mockRejectedValue(new Error('sandbox credentials missing at /etc/secrets/vercel'));

    const response = await POST(jsonRequest({ repoUrl: 'https://github.com/mock/repo.git', agentCommand: 'npm test' }));
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(500);
    expect(body.error).not.toContain('/etc/secrets');
  });
});
