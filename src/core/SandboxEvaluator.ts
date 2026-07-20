import { Sandbox } from '@vercel/sandbox';
import { parse, type ParserPlugin } from '@babel/parser';

export interface TrajectoryLog {
  step: number;
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  timestamp: number;
}

export interface EvaluationResult {
  isCorrect: boolean;
  astValid: boolean;
  infrastructureNoiseDetected: boolean;
  trajectory: TrajectoryLog[];
  /** Human-readable explanation of why isCorrect is false. Absent when isCorrect is true. */
  failureReason?: string;
}

interface AstCheckResult {
  valid: boolean;
  /** Which file failed and why — only set when valid is false. */
  reason?: string;
}

const SOURCE_FILE_PATTERN = /\.(js|jsx|ts|tsx|mjs|cjs)$/;
const NOISE_THRESHOLD_MS = 25000;

interface StepOutcome {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export class SandboxEvaluator {
  private baseTimeout = 30000; // 30 seconds limit, per TRD 2.3

  /**
   * Runs an evaluation task inside an isolated Vercel Sandbox (Firecracker microVM)
   */
  async evaluateAgentAction(
    repoUrl: string,
    agentCommand: string
  ): Promise<EvaluationResult> {
    if (!agentCommand.trim()) {
      throw new Error('agentCommand must not be empty');
    }

    const trajectory: TrajectoryLog[] = [];
    let sandbox: Sandbox | undefined;
    const deadline = Date.now() + this.baseTimeout;

    try {
      // 1. Provision the sandbox and hydrate it directly from the git source.
      // Cloning via the SDK's `source` param (rather than a manual `git clone`
      // shell command) avoids argument-injection surface from a crafted repoUrl.
      let step = 0;
      const provision = await this.runStep(
        step++,
        `provision:${repoUrl}`,
        deadline,
        async (signal) => {
          sandbox = await Sandbox.create({
            source: { type: 'git', url: repoUrl, depth: 1 },
            timeout: this.baseTimeout,
            signal,
          });
          return { stdout: `sandbox ${sandbox.sandboxId} ready`, stderr: '', exitCode: 0 };
        }
      );
      trajectory.push(provision);

      if (!sandbox || provision.exitCode !== 0) {
        return {
          isCorrect: false,
          astValid: false,
          infrastructureNoiseDetected: false,
          trajectory,
          failureReason: `Failed to provision sandbox: ${provision.stderr || 'unknown error'}`,
        };
      }

      // 2. Execute the agent's proposed mutation.
      const execute = await this.runStep(
        step++,
        agentCommand,
        deadline,
        async (signal) => {
          const result = await sandbox!.runCommand({ cmd: 'bash', args: ['-c', agentCommand], signal });
          return { stdout: await result.stdout(), stderr: await result.stderr(), exitCode: result.exitCode };
        }
      );
      trajectory.push(execute);

      // 3. Semantic validation (AST parsing) of every file the agent touched.
      const astCheck = await this.validateChangedFiles(sandbox, deadline);

      // 4. Determine success based on unit test results inside the sandbox.
      const test = await this.runStep(
        step++,
        'npm test',
        deadline,
        async (signal) => {
          const result = await sandbox!.runCommand({ cmd: 'npm', args: ['test'], signal });
          return { stdout: await result.stdout(), stderr: await result.stderr(), exitCode: result.exitCode };
        }
      );
      trajectory.push(test);

      const infrastructureNoiseDetected = trajectory.some((t) => t.durationMs > NOISE_THRESHOLD_MS);
      const isCorrect = test.exitCode === 0 && astCheck.valid;

      return {
        isCorrect,
        astValid: astCheck.valid,
        infrastructureNoiseDetected,
        trajectory,
        failureReason: isCorrect
          ? undefined
          : astCheck.reason ?? `npm test failed (exit ${test.exitCode}): ${test.stderr || test.stdout || 'no output'}`,
      };
    } finally {
      if (sandbox) {
        await sandbox.stop().catch((err: unknown) => {
          console.error('Failed to stop sandbox', err);
        });
      }
    }
  }

  /**
   * Wraps a sandbox operation with timing, trajectory bookkeeping, and a
   * per-call AbortSignal budgeted against the overall evaluation deadline so
   * a hung command can't stall the whole evaluation past baseTimeout.
   */
  private async runStep(
    step: number,
    command: string,
    deadline: number,
    fn: (signal: AbortSignal) => Promise<StepOutcome>
  ): Promise<TrajectoryLog> {
    const timestamp = Date.now();
    const remaining = deadline - Date.now();

    if (remaining <= 0) {
      return { step, command, stdout: '', stderr: 'Evaluation deadline exceeded', exitCode: 1, durationMs: 0, timestamp };
    }

    const start = performance.now();
    try {
      const outcome = await fn(AbortSignal.timeout(remaining));
      return { step, command, ...outcome, durationMs: performance.now() - start, timestamp };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { step, command, stdout: '', stderr: message, exitCode: 1, durationMs: performance.now() - start, timestamp };
    }
  }

  /**
   * Locates files changed by the agent (modified or newly created) and
   * parses each with Babel. Files git can't confirm are skipped rather than
   * penalized, since we have no evidence they're invalid.
   */
  private async validateChangedFiles(sandbox: Sandbox, deadline: number): Promise<AstCheckResult> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { valid: true };

    const status = await sandbox.runCommand({
      cmd: 'git',
      args: ['status', '--porcelain'],
      signal: AbortSignal.timeout(remaining),
    }).catch(() => null);

    if (!status || status.exitCode !== 0) return { valid: true };

    const stdout = await status.stdout();
    const files = stdout
      .split('\n')
      // Porcelain lines are a fixed-width "XY " (2-char status + space)
      // prefix followed by the path — trim() would eat the leading space
      // that's part of the status field and misalign the slice(3) below.
      .map((line) => line.replace(/\r$/, ''))
      .filter((line) => line.length > 3)
      .map((line) => {
        const path = line.slice(3);
        return (path.includes(' -> ') ? path.split(' -> ')[1] : path).trim();
      })
      .filter((path) => SOURCE_FILE_PATTERN.test(path));

    for (const file of files) {
      const buffer = await sandbox.readFileToBuffer({ path: file }).catch(() => null);
      if (buffer === null) {
        return { valid: false, reason: `${file} was reported as changed but could not be read` };
      }

      try {
        parse(buffer.toString('utf8'), {
          sourceType: 'module',
          plugins: this.babelPluginsFor(file),
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return { valid: false, reason: `${file} has invalid syntax: ${message}` };
      }
    }

    return { valid: true };
  }

  /**
   * `.ts` files must NOT get the `jsx` plugin — angle-bracket casts like
   * `<Foo>bar`, legal in `.ts`, are ambiguous with JSX and only valid to
   * disable in `.tsx`.
   */
  private babelPluginsFor(file: string): ParserPlugin[] {
    if (file.endsWith('.tsx')) return ['typescript', 'jsx'];
    if (file.endsWith('.ts')) return ['typescript'];
    return ['jsx'];
  }
}
