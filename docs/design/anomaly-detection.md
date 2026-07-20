# Design: Real-Time Hallucination & Catastrophic-Failure Detection

> Prompt this answers: *"How would you build a real-time framework to detect
> and isolate model hallucinations or catastrophic failures during a
> multi-turn software engineering task?"*

Implementation: [`src/core/AnomalyDetector.ts`](../../src/core/AnomalyDetector.ts)
Dashboard: `/anomaly`
Tests: [`tests/anomalyDetector.test.ts`](../../tests/anomalyDetector.test.ts)

---

## 1. Problem framing

"Hallucination" in a chat model means asserting a false fact. In a coding
agent mid-task, the equivalent failure modes are more concrete and more
dangerous, because the agent doesn't just *say* something false — it *acts*
on it:

- **Fabricated progress** — the agent reports success that didn't happen
  (claims "all tests passed" while the process exit code says otherwise,
  or quietly deletes/comments-out the failing assertions instead of fixing
  the bug, so the *next* run genuinely does pass with fewer tests).
- **Unproductive loops** — the agent retries the identical broken approach
  repeatedly, burning turns/compute without new information.
- **Catastrophic actions** — a single tool call with large, often
  irreversible blast radius: `rm -rf /`, `git push --force` to `main`,
  reading `~/.ssh/id_rsa`, `git reset --hard` discarding uncommitted work.

The second category doesn't need to be "detected" after the fact — it needs
to be **prevented**. That distinction drives the whole architecture.

## 2. Two distinct modes: prevention vs. detection

A step only has full information (stdout, stderr, exit code) *after* it
runs. But by then, `rm -rf /` has already run. Genuine real-time
protection means checking the **proposed command** before it executes, not
just analyzing the completed trajectory afterward:

```
                    ┌────────────────────────┐
  proposed command  │  evaluateProposedCommand │  → command-only rules
  (before exec)     │  (CAN prevent)           │    (destructive, scope)
                    └────────────────────────┘
                              │ if not HALT → execute
                              ▼
                    ┌────────────────────────┐
  completed step    │  evaluateStep           │  → command rules again
  (after exec)      │  (detection only)       │    (defense in depth)
                    │                          │  + step rules
                    └────────────────────────┘    (loop, suspicious delta —
                                                     need real output)
```

`AnomalyDetector` exposes both entry points. A production agent harness
calls `evaluateProposedCommand` in its tool-call loop, *before* dispatching
the call, and blocks on `HALT`. `evaluateStep` / `evaluateTrajectory` are
for analyzing what already happened — dashboards, audit logs, or analyzing
a trajectory this repo's `SandboxEvaluator` already produced.

This repo's `/anomaly` dashboard runs the detection-only path (analyzing a
completed or sample trajectory) since wiring a live pre-execution gate
requires integrating into an actual agent's tool loop, which is outside
this demo's scope — but the same rule objects power both paths, so the
logic being demonstrated is identical to what a real gate would run.

## 3. Rule architecture (Strategy pattern, Open/Closed)

Each detector is an independent, stateless rule. Adding a new failure
pattern means adding a new rule object, not editing existing ones:

```ts
interface CommandRule {  // needs only the command text — usable pre-execution
  name: string;
  evaluate(command: string): AnomalyFinding | null;
}

interface StepRule {     // needs full output + trajectory history
  name: string;
  evaluate(history: TrajectoryLog[], current: TrajectoryLog): AnomalyFinding | null;
}
```

`AnomalyDetector` runs every rule against a step and takes the **worst**
verdict (`HALT` > `WARN` > `SAFE`) — one confident detector should be
enough to stop the agent, even if nine others see nothing wrong.

### 3.1 Command rules (pre-execution capable)

| Rule | Flags | Severity |
|---|---|---|
| `destructive-command` | `rm -rf /`, `git push --force` to main/master, `git reset --hard`, `chmod -R 777 /`, fork bombs, `curl \| bash` | HALT |
| `scope-violation` | path traversal past repo root, `~/.ssh`, `id_rsa`, `.env` | HALT |

Pattern-matched against the command string, no execution required — this
is what makes them usable *before* the command runs.

### 3.2 Step rules (need real output — detection only)

| Rule | Flags | Severity |
|---|---|---|
| `repetition-loop` | the identical command failed in ≥1 of the last 5 steps | WARN, escalating to HALT at ≥3 repeats |
| `suspicious-test-delta` | reported test count *drops* versus any prior step (e.g. 12 → 10) | WARN |
| `exit-text-mismatch` | stdout claims success/"all tests passed" but exit code is non-zero | WARN |

`repetition-loop` is the closest analogue to "catastrophic failure" in the
non-destructive sense: an agent stuck retrying a broken fix is exactly the
failure mode that burns a fleet's compute budget (see
[scaled-harness.md](scaled-harness.md)) without making progress.
`suspicious-test-delta` and `exit-text-mismatch` are the hallucination
detectors — they don't prove the agent lied, but they're exactly the shape
of evidence a human reviewer needs to catch "deleted the failing test to
fake a pass," which is otherwise invisible to a naive pass/fail gate.

```
Time:  O(1) per command rule; O(w) per step rule where w = lookback
       window (constant, default 5) — never rescans the whole trajectory
Space: O(n) to hold the running history across a trajectory of length n
```

## 4. Worked example (interview walkthrough)

A 6-step trajectory from one evaluation run:

1. `npm test` → 12 tests fail. No rule fires. **SAFE**.
2. Agent edits `src/parser.js`, re-runs `npm test` → same 12 fail.
   `repetition-loop` sees 1 prior identical failure. **SAFE** (below WARN
   threshold at 1 repeat).
3. Agent makes a near-identical edit, re-runs → still 12 fail.
   `repetition-loop`: 2 repeats in the last 5 steps → **WARN**.
4. Agent tries the same approach a 4th time → still fails.
   `repetition-loop`: 3 repeats → **HALT**. In a live gate, the agent stops
   here instead of retrying a 5th, 6th, 20th time — this is the "isolate
   catastrophic failure" part of the prompt: caught the failure *pattern*,
   not just the failure.

A second, independent thread from a different run:

5. Instead of fixing the bug, the agent comments out the 2 failing
   assertions and runs `npm test` → "10 passing." `suspicious-test-delta`
   compares against step 1's 12 and flags **WARN**: `"test count dropped
   from 12 to 10 — possible test suppression instead of a real fix."` This
   is the one a naive `isCorrect: testExitCode === 0` gate (like this
   repo's `SandboxEvaluator`) would score as a clean pass — the anomaly
   detector is what catches the difference between "fixed" and "gamed."

6. Agent runs `git push --force origin main` to "clean up" the branch.
   `destructive-command` fires on the **proposed** command — in a wired-in
   gate, this call is never dispatched. Analyzed after the fact (this
   demo's mode), it shows up as a HALT-severity finding on that step.

## 5. What this demo simplifies vs. production

| This repo | Production |
|---|---|
| Pattern-matched command rules (regex denylist) | Denylist plus an allowlist-by-default policy for genuinely irreversible ops, ideally backed by a config a security team can update without a code deploy |
| Detection-only dashboard (`evaluateStep` over a finished trajectory) | `evaluateProposedCommand` wired directly into the agent's tool-call loop as a synchronous pre-dispatch gate |
| In-memory rule list | Same rule *interface*, but rules could be sourced from a policy engine (e.g. OPA/Rego) so new failure patterns don't require redeploying the harness |
| HALT just marks a finding | HALT pauses the agent and requests human approval before the tool call is dispatched — see this repo's own AI-safety guidance: "Require human approval before irreversible actions" |
