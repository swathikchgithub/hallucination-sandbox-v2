import { describe, it, expect, vi } from 'vitest';
import { SandboxEvaluator } from '../src/core/SandboxEvaluator';
import { Sandbox } from '@vercel/sandbox';

// Mock Vercel Sandbox SDK to prevent expensive real allocations during CI runs
vi.mock('@vercel/sandbox', () => ({
  Sandbox: {
    create: vi.fn().mockResolvedValue({
      runCommand: vi.fn().mockImplementation(async ({ cmd }) => {
        if (cmd === 'npm') return { exitCode: 0, stdout: 'All tests passed' };
        if (cmd === 'cat') return { stdout: 'const x = 10; export default x;' };
        return { exitCode: 0, stdout: 'Success' };
      }),
    }),
  },
}));

describe('SandboxEvaluator Infrastructure Pipeline', () => {
  it('should successfully run evaluation chains and compute execution safety', async () => {
    const evaluator = new SandboxEvaluator();
    const result = await evaluator.evaluateAgentAction(
      'https://github.com/mock/repo.git',
      'npm run patch'
    );

    expect(result.isCorrect).toBe(true);
    expect(result.astValid).toBe(true);
    expect(result.infrastructureNoiseDetected).toBe(false);
    expect(result.trajectory.length).toBe(1);
    expect(result.trajectory[0].command).toBe('npm run patch');
  });
});
