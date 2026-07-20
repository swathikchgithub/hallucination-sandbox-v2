import { describe, it, expect } from 'vitest';
import { POST } from '../src/app/api/regression/route';

function jsonRequest(body: unknown): Request {
  return new Request('http://localhost/api/regression', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/regression', () => {
  it('returns 400 when baseline is missing', async () => {
    const response = await POST(jsonRequest({ candidate: [{ testId: 'a', passed: true }] }));
    expect(response.status).toBe(400);
  });

  it('returns 400 when candidate is an empty array', async () => {
    const response = await POST(jsonRequest({ baseline: [{ testId: 'a', passed: true }], candidate: [] }));
    expect(response.status).toBe(400);
  });

  it('returns 400 when a failing case is missing failureCategory', async () => {
    const response = await POST(
      jsonRequest({
        baseline: [{ testId: 'a', passed: true }],
        candidate: [{ testId: 'a', passed: false }],
      })
    );
    expect(response.status).toBe(400);
  });

  it('returns 400 for an invalid failureCategory value', async () => {
    const response = await POST(
      jsonRequest({
        baseline: [{ testId: 'a', passed: true }],
        candidate: [{ testId: 'a', passed: false, failureCategory: 'made-up-category' }],
      })
    );
    expect(response.status).toBe(400);
  });

  it('returns 200 with a full report on the happy path', async () => {
    const baseline = [
      { testId: 'a', passed: true },
      { testId: 'b', passed: true },
    ];
    const candidate = [
      { testId: 'a', passed: true },
      { testId: 'b', passed: false, failureCategory: 'coding-logic' },
    ];

    const response = await POST(jsonRequest({ baseline, candidate }));
    const body = (await response.json()) as { rootCause: string; totalRegressions: number };

    expect(response.status).toBe(200);
    expect(body.totalRegressions).toBe(1);
    expect(body.rootCause).toBe('coding-logic');
  });
});
