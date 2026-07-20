import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SandboxEvaluator } from '../src/core/SandboxEvaluator';

const { runCommandMock, readFileToBufferMock, stopMock, createMock } = vi.hoisted(() => ({
  runCommandMock: vi.fn(),
  readFileToBufferMock: vi.fn(),
  stopMock: vi.fn(),
  createMock: vi.fn(),
}));

vi.mock('@vercel/sandbox', () => ({
  Sandbox: {
    create: createMock,
  },
}));

function commandResult(exitCode: number, stdout = '', stderr = '') {
  return {
    exitCode,
    stdout: vi.fn().mockResolvedValue(stdout),
    stderr: vi.fn().mockResolvedValue(stderr),
  };
}

describe('SandboxEvaluator', () => {
  beforeEach(() => {
    createMock.mockReset().mockImplementation(async () => ({
      sandboxId: 'mock-sandbox-id',
      runCommand: runCommandMock,
      readFileToBuffer: readFileToBufferMock,
      stop: stopMock,
    }));

    runCommandMock.mockReset().mockImplementation(async (params: { cmd: string; args?: string[] }) => {
      if (params.cmd === 'npm') return commandResult(0, 'All tests passed');
      if (params.cmd === 'git' && params.args?.[0] === 'status') return commandResult(0, '');
      return commandResult(0, 'Success');
    });

    readFileToBufferMock.mockReset().mockResolvedValue(Buffer.from('const x = 10; export default x;'));
    stopMock.mockReset().mockResolvedValue(undefined);
  });

  it('runs the full pipeline and reports success on the happy path', async () => {
    const evaluator = new SandboxEvaluator();
    const result = await evaluator.evaluateAgentAction('https://github.com/mock/repo.git', 'npm run patch');

    expect(result.isCorrect).toBe(true);
    expect(result.astValid).toBe(true);
    expect(result.infrastructureNoiseDetected).toBe(false);
    expect(result.trajectory).toHaveLength(3);
    expect(result.trajectory[1].command).toBe('npm run patch');
    expect(result.trajectory.every((t) => t.exitCode === 0)).toBe(true);
    expect(readFileToBufferMock).not.toHaveBeenCalled();
    expect(stopMock).toHaveBeenCalledTimes(1);
    expect(result.failureReason).toBeUndefined();
  });

  it('reports isCorrect false when tests pass but a changed file has invalid syntax', async () => {
    runCommandMock.mockImplementation(async (params: { cmd: string; args?: string[] }) => {
      if (params.cmd === 'npm') return commandResult(0, 'All tests passed');
      if (params.cmd === 'git' && params.args?.[0] === 'status') return commandResult(0, ' M src/index.js\n');
      return commandResult(0, 'Success');
    });
    readFileToBufferMock.mockResolvedValue(Buffer.from('const x = ;;; invalid'));

    const evaluator = new SandboxEvaluator();
    const result = await evaluator.evaluateAgentAction('https://github.com/mock/repo.git', 'npm run patch');

    expect(result.astValid).toBe(false);
    expect(result.isCorrect).toBe(false);
    expect(result.failureReason).toContain('src/index.js');
    expect(result.failureReason).toContain('invalid syntax');
  });

  it('accepts valid TypeScript syntax without false-flagging astValid (regression: missing typescript plugin)', async () => {
    runCommandMock.mockImplementation(async (params: { cmd: string; args?: string[] }) => {
      if (params.cmd === 'npm') return commandResult(0, 'All tests passed');
      if (params.cmd === 'git' && params.args?.[0] === 'status') return commandResult(0, '?? src/component.ts\n');
      return commandResult(0, 'Success');
    });
    readFileToBufferMock.mockResolvedValue(
      Buffer.from('interface Foo { bar: string }\nconst x: Foo = { bar: "a" };\nexport default x;')
    );

    const evaluator = new SandboxEvaluator();
    const result = await evaluator.evaluateAgentAction('https://github.com/mock/repo.git', 'npm run patch');

    expect(result.astValid).toBe(true);
    expect(result.isCorrect).toBe(true);
  });

  it('does not penalize astValid when git status cannot be determined', async () => {
    runCommandMock.mockImplementation(async (params: { cmd: string; args?: string[] }) => {
      if (params.cmd === 'npm') return commandResult(0, 'All tests passed');
      if (params.cmd === 'git' && params.args?.[0] === 'status') return commandResult(128, '', 'not a git repository');
      return commandResult(0, 'Success');
    });

    const evaluator = new SandboxEvaluator();
    const result = await evaluator.evaluateAgentAction('https://github.com/mock/repo.git', 'npm run patch');

    expect(result.astValid).toBe(true);
    expect(readFileToBufferMock).not.toHaveBeenCalled();
  });

  it('flags infrastructureNoiseDetected when any step exceeds the threshold', async () => {
    const perfSpy = vi
      .spyOn(performance, 'now')
      .mockReturnValueOnce(0) // provision start
      .mockReturnValueOnce(100) // provision end
      .mockReturnValueOnce(200) // execute start
      .mockReturnValueOnce(30200) // execute end (30000ms > 25000ms threshold)
      .mockReturnValueOnce(30300) // test start
      .mockReturnValueOnce(30400); // test end

    const evaluator = new SandboxEvaluator();
    const result = await evaluator.evaluateAgentAction('https://github.com/mock/repo.git', 'npm run patch');

    expect(result.infrastructureNoiseDetected).toBe(true);
    perfSpy.mockRestore();
  });

  it('handles sandbox provisioning failure gracefully instead of throwing', async () => {
    createMock.mockRejectedValueOnce(new Error('clone failed: repository not found'));

    const evaluator = new SandboxEvaluator();
    const result = await evaluator.evaluateAgentAction('https://github.com/mock/repo.git', 'npm run patch');

    expect(result.isCorrect).toBe(false);
    expect(result.astValid).toBe(false);
    expect(result.trajectory).toHaveLength(1);
    expect(result.trajectory[0].exitCode).toBe(1);
    expect(result.trajectory[0].stderr).toContain('clone failed');
    expect(stopMock).not.toHaveBeenCalled();
    expect(result.failureReason).toContain('clone failed');
  });

  it('still stops the sandbox for cleanup when the test suite fails, and reports why', async () => {
    runCommandMock.mockImplementation(async (params: { cmd: string; args?: string[] }) => {
      if (params.cmd === 'npm') return commandResult(1, '', 'FAIL src/index.test.js: expected 5, got 4');
      if (params.cmd === 'git' && params.args?.[0] === 'status') return commandResult(0, '');
      return commandResult(0, 'Success');
    });

    const evaluator = new SandboxEvaluator();
    const result = await evaluator.evaluateAgentAction('https://github.com/mock/repo.git', 'npm run patch');

    expect(result.isCorrect).toBe(false);
    expect(stopMock).toHaveBeenCalledTimes(1);
    expect(result.failureReason).toContain('FAIL src/index.test.js: expected 5, got 4');
  });

  it('rejects an empty agentCommand', async () => {
    const evaluator = new SandboxEvaluator();
    await expect(evaluator.evaluateAgentAction('https://github.com/mock/repo.git', '   ')).rejects.toThrow(
      'agentCommand must not be empty'
    );
  });
});
