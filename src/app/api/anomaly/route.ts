import { NextResponse } from 'next/server';
import { AnomalyDetector } from '../../../core/AnomalyDetector';
import type { TrajectoryLog } from '../../../core/SandboxEvaluator';

const MAX_STEPS = 500;

function validate(body: unknown): TrajectoryLog[] | { error: string } {
  if (typeof body !== 'object' || body === null) {
    return { error: 'Request body must be a JSON object' };
  }

  const { trajectory } = body as Record<string, unknown>;
  if (!Array.isArray(trajectory) || trajectory.length === 0) {
    return { error: 'trajectory must be a non-empty array' };
  }
  if (trajectory.length > MAX_STEPS) {
    return { error: `trajectory must not exceed ${MAX_STEPS} steps` };
  }

  const steps: TrajectoryLog[] = [];
  for (const [index, raw] of trajectory.entries()) {
    if (typeof raw !== 'object' || raw === null) {
      return { error: `trajectory[${index}] must be an object` };
    }
    const { step, command, stdout, stderr, exitCode, durationMs, timestamp } = raw as Record<string, unknown>;
    if (
      typeof step !== 'number' ||
      typeof command !== 'string' ||
      typeof stdout !== 'string' ||
      typeof stderr !== 'string' ||
      typeof exitCode !== 'number' ||
      typeof durationMs !== 'number' ||
      typeof timestamp !== 'number'
    ) {
      return { error: `trajectory[${index}] is missing or has malformed fields` };
    }
    steps.push({ step, command, stdout, stderr, exitCode, durationMs, timestamp });
  }

  return steps;
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON' }, { status: 400 });
  }

  const validated = validate(body);
  if (!Array.isArray(validated)) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  try {
    const detector = new AnomalyDetector();
    const verdicts = detector.evaluateTrajectory(validated);
    return NextResponse.json({ verdicts });
  } catch (error: unknown) {
    console.error('Anomaly analysis failed', error);
    return NextResponse.json({ error: 'Anomaly analysis failed' }, { status: 500 });
  }
}
