import { NextResponse } from 'next/server';
import { RegressionAnalyzer, type BenchmarkCaseResult, type FailureCategory } from '../../../core/RegressionAnalyzer';

const MAX_CASES = 5000;
const CATEGORIES: FailureCategory[] = ['coding-logic', 'tool-calling-syntax', 'safety-guard'];

function validateCases(raw: unknown, field: string): BenchmarkCaseResult[] | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: `${field} must be a non-empty array` };
  }
  if (raw.length > MAX_CASES) {
    return { error: `${field} must not exceed ${MAX_CASES} cases` };
  }

  const cases: BenchmarkCaseResult[] = [];
  for (const [index, entry] of raw.entries()) {
    if (typeof entry !== 'object' || entry === null) {
      return { error: `${field}[${index}] must be an object` };
    }
    const { testId, passed, failureCategory } = entry as Record<string, unknown>;
    if (typeof testId !== 'string' || typeof passed !== 'boolean') {
      return { error: `${field}[${index}] must have a string testId and boolean passed` };
    }
    if (!passed) {
      if (typeof failureCategory !== 'string' || !CATEGORIES.includes(failureCategory as FailureCategory)) {
        return { error: `${field}[${index}] is failing and must have a valid failureCategory` };
      }
    }
    cases.push({ testId, passed, failureCategory: failureCategory as FailureCategory | undefined });
  }

  return cases;
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON' }, { status: 400 });
  }

  if (typeof body !== 'object' || body === null) {
    return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
  }

  const { baseline, candidate } = body as Record<string, unknown>;

  const validatedBaseline = validateCases(baseline, 'baseline');
  if (!Array.isArray(validatedBaseline)) {
    return NextResponse.json({ error: validatedBaseline.error }, { status: 400 });
  }
  const validatedCandidate = validateCases(candidate, 'candidate');
  if (!Array.isArray(validatedCandidate)) {
    return NextResponse.json({ error: validatedCandidate.error }, { status: 400 });
  }

  try {
    const analyzer = new RegressionAnalyzer();
    const report = analyzer.analyze(validatedBaseline, validatedCandidate);
    return NextResponse.json(report);
  } catch (error: unknown) {
    console.error('Regression analysis failed', error);
    return NextResponse.json({ error: 'Regression analysis failed' }, { status: 500 });
  }
}
