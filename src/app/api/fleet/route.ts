import { NextResponse } from 'next/server';
import { FleetOrchestrator, type EvaluationJob } from '../../../core/FleetOrchestrator';
import { SandboxEvaluator } from '../../../core/SandboxEvaluator';
import { SimulatedEvaluator } from '../../../core/SimulatedEvaluator';

const MODE_LIMITS = {
  simulate: { maxJobs: 5000, maxConcurrency: 200 },
  live: { maxJobs: 10, maxConcurrency: 5 },
} as const;

type Mode = keyof typeof MODE_LIMITS;

interface FleetRequest {
  mode: Mode;
  jobs: EvaluationJob[];
  maxConcurrency?: number;
}

function validate(body: unknown): FleetRequest | { error: string } {
  if (typeof body !== 'object' || body === null) {
    return { error: 'Request body must be a JSON object' };
  }

  const { mode, jobs, maxConcurrency } = body as Record<string, unknown>;

  if (mode !== 'simulate' && mode !== 'live') {
    return { error: 'mode must be "simulate" or "live"' };
  }

  if (!Array.isArray(jobs) || jobs.length === 0) {
    return { error: 'jobs must be a non-empty array' };
  }

  const limits = MODE_LIMITS[mode];
  if (jobs.length > limits.maxJobs) {
    return { error: `mode "${mode}" supports at most ${limits.maxJobs} jobs per request` };
  }

  const validatedJobs: EvaluationJob[] = [];
  for (const [index, raw] of jobs.entries()) {
    if (typeof raw !== 'object' || raw === null) {
      return { error: `jobs[${index}] must be an object` };
    }
    const { id, testId, repoUrl, agentCommand, priority } = raw as Record<string, unknown>;
    if (typeof id !== 'string' || typeof testId !== 'string' || typeof repoUrl !== 'string' || typeof agentCommand !== 'string') {
      return { error: `jobs[${index}] must have string id, testId, repoUrl, agentCommand` };
    }
    if (!agentCommand.trim()) {
      return { error: `jobs[${index}].agentCommand must not be empty` };
    }
    try {
      if (new URL(repoUrl).protocol !== 'https:') throw new Error();
    } catch {
      return { error: `jobs[${index}].repoUrl must be a valid https:// URL` };
    }
    if (priority !== undefined && typeof priority !== 'number') {
      return { error: `jobs[${index}].priority must be a number if provided` };
    }
    validatedJobs.push({ id, testId, repoUrl, agentCommand, priority: priority as number | undefined });
  }

  if (maxConcurrency !== undefined && (typeof maxConcurrency !== 'number' || maxConcurrency < 1)) {
    return { error: 'maxConcurrency must be a positive number if provided' };
  }

  return { mode, jobs: validatedJobs, maxConcurrency };
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON' }, { status: 400 });
  }

  const validated = validate(body);
  if ('error' in validated) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const limits = MODE_LIMITS[validated.mode];
  const maxConcurrency = Math.min(validated.maxConcurrency ?? limits.maxConcurrency, limits.maxConcurrency);
  const evaluator = validated.mode === 'live' ? new SandboxEvaluator() : new SimulatedEvaluator();
  const orchestrator = new FleetOrchestrator(evaluator, { maxConcurrency });

  try {
    const summary = await orchestrator.runFleet(validated.jobs);
    return NextResponse.json(summary);
  } catch (error: unknown) {
    console.error('Fleet run failed', error);
    return NextResponse.json({ error: 'Fleet run failed' }, { status: 500 });
  }
}
