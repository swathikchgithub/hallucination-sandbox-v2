import { NextResponse } from 'next/server';
import { SandboxEvaluator } from '../../../core/SandboxEvaluator';

const MAX_COMMAND_LENGTH = 10000;

function validate(body: unknown): { repoUrl: string; agentCommand: string } | { error: string } {
  if (typeof body !== 'object' || body === null) {
    return { error: 'Request body must be a JSON object' };
  }

  const { repoUrl, agentCommand } = body as { repoUrl?: unknown; agentCommand?: unknown };

  if (typeof repoUrl !== 'string' || typeof agentCommand !== 'string') {
    return { error: 'repoUrl and agentCommand are required string fields' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(repoUrl);
  } catch {
    return { error: 'repoUrl must be a valid URL' };
  }
  if (parsedUrl.protocol !== 'https:') {
    return { error: 'repoUrl must use https://' };
  }

  if (!agentCommand.trim()) {
    return { error: 'agentCommand must not be empty' };
  }
  if (agentCommand.length > MAX_COMMAND_LENGTH) {
    return { error: `agentCommand must not exceed ${MAX_COMMAND_LENGTH} characters` };
  }

  return { repoUrl, agentCommand };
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

  try {
    const evaluator = new SandboxEvaluator();
    const result = await evaluator.evaluateAgentAction(validated.repoUrl, validated.agentCommand);
    return NextResponse.json(result);
  } catch (error: unknown) {
    console.error('Evaluation failed', error);
    return NextResponse.json({ error: 'Evaluation failed' }, { status: 500 });
  }
}
