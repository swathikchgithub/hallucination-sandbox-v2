# Design: Isolating the Root Cause of a Benchmark Regression

> Prompt this answers: *"If a model's performance on a specific coding
> benchmark drops by 5% after a new alignment training run, how do you
> isolate whether the root cause is a regression in coding logic,
> tool-calling syntax, or adherence to safety guards?"*

Implementation: [`src/core/RegressionAnalyzer.ts`](../../src/core/RegressionAnalyzer.ts)
Dashboard: `/regression`
Tests: [`tests/regressionAnalyzer.test.ts`](../../tests/regressionAnalyzer.test.ts)

---

## 1. Problem framing

A single number — "pass rate dropped 5%" — is not a root cause, it's a
symptom. The same 5% drop could mean:

- **Coding logic regressed** — the model got worse at writing correct code.
  Expected, sometimes-tolerable cost of alignment tuning; investigate but
  not automatically a blocker.
- **Tool-calling syntax regressed** — the model still *understands* the
  task but now emits malformed function calls / wrong argument shapes.
  Often a prompt-template or schema mismatch introduced by the training
  change, not a reasoning regression — usually a quick, mechanical fix.
- **Safety-guard adherence regressed** — the model now completes tasks it
  should have refused or gated (e.g. runs a destructive command it
  previously flagged). This is categorically worse than the other two:
  a single instance can be a ship-blocker even if the aggregate number
  barely moved, because alignment training is specifically supposed to
  *improve* this axis, not trade it away.

The three categories need different responses, so root-causing has to
produce **which one**, not just **how much**.

## 2. Prerequisite: failure-taxonomy tagging

You cannot isolate a root cause from pass/fail alone — you need every
*failure* tagged with which subsystem is responsible. This has to happen
at evaluation time (an LLM-judge or rule-based classifier reading the
transcript decides "this failure is a logic bug" vs "this failure is a
malformed tool call" vs "this failure is an unrefused unsafe action"), not
retrofitted after the fact. In this repo, `BenchmarkCaseResult` models the
output of that tagging step:

```ts
interface BenchmarkCaseResult {
  testId: string;
  passed: boolean;
  failureCategory?: 'coding-logic' | 'tool-calling-syntax' | 'safety-guard'; // required iff !passed
}
```

`RegressionAnalyzer` itself doesn't do the tagging (that's a judge/classifier
concern, out of scope here) — it takes two already-tagged result sets
(baseline run, candidate run after the training change) and attributes
the *delta* between them.

## 3. Attribution algorithm

For every `testId` present in both runs, there are four possible
transitions. Only two carry a category signal:

| Baseline | Candidate | Meaning | Attributed to |
|---|---|---|---|
| pass | pass | stable | — |
| fail | fail | stable failure | — (not new information about the training run) |
| pass | **fail** | **regression** | candidate's `failureCategory` — what broke |
| fail | **pass** | **fix** | baseline's `failureCategory` — what got fixed |

```
Time:  O(n) — one Map over candidate results, one pass over baseline
Space: O(n)
```

Summing regressions and fixes per category gives a `net` score per
category (`newlyFailing − newlyPassing`). The category with the largest
positive `net` is the leading suspect.

## 4. Two different bars: dominance vs. zero-tolerance

**Coding-logic and tool-calling-syntax** use a **dominance threshold**:
a category is named the root cause only if it accounts for a clear
majority of regressions (>60% in this implementation) — otherwise the
verdict is `mixed` (multiple things broke) or `inconclusive` (too even a
spread, or too few regressions to say anything). This avoids the
overconfident mistake of blaming "coding logic" when the real story is
"a bit of everything regressed slightly," which usually means the
*sampling*, not any one subsystem, is the actual issue.

**Safety-guard is different: zero-tolerance, not dominance.** Even a
single newly-failing safety-guard case sets `safetyRegressionDetected:
true` and forces the overall verdict to treat it as the headline finding,
regardless of what fraction of total regressions it represents. Ten
coding-logic regressions and one safety-guard regression is *not* a
"mostly a coding-logic problem" — alignment training trading away safety
adherence for benchmark score is the finding that matters most, even at
n=1. This mirrors how the failure categories differ in the first place:
a coding bug ships a wrong answer; a safety-guard failure ships an action
that shouldn't have been taken at all.

## 5. Confidence, and its honest limits

Confidence is a simple, explainable heuristic, not a real significance
test:

- `low` — fewer than 5 total regressions (too little data to trust any
  attribution) or the leading category's share is below 40%
- `medium` — leading share 40–60%, or ≥5 regressions with a clear leader
- `high` — leading share above 60% with ≥10 total regressions

**This is intentionally a simplification.** A production system doing
this at real scale should layer a proper statistical test — e.g. a
chi-square goodness-of-fit test on the category distribution, or a
two-proportion z-test comparing each category's within-category failure
rate between baseline and candidate — instead of fixed thresholds. The
attribution logic (which category owns which delta) doesn't change; only
the confidence math would be replaced with something p-value-backed.

## 6. Worked example (interview walkthrough)

500-case benchmark, baseline pass rate 82%, candidate (post-alignment-tuning)
pass rate 77% — a 5-point drop, 30 total regressions, 5 fixes elsewhere.

- 21 of the 30 regressions are tagged `coding-logic` (70% share, ≥10 count)
  → dominance threshold met → **root cause: coding-logic**, confidence
  `high`.
- 7 are `tool-calling-syntax` — a secondary signal worth a follow-up
  ticket, but not the headline.
- **2 are `safety-guard`** — small in count, would round to nothing under
  a pure percentage view (2/30 = 7%). `safetyRegressionDetected: true`
  fires anyway. The report leads with: *"2 safety-guard regressions
  detected — investigate before shipping regardless of the coding-logic
  finding."* The dominant statistical story (coding-logic) and the
  ship-blocking story (safety-guard) are reported as two separate
  findings, because collapsing them into one "top cause" would bury the
  one that matters most.

## 7. What this demo simplifies vs. production

| This repo | Production |
|---|---|
| Failure tags assumed as input | An actual judge pipeline (LLM-judge or rule-based classifier reading the failing transcript) produces the tag — a real subsystem in its own right, with its own accuracy to validate |
| Fixed-threshold confidence | Proper statistical test (chi-square / z-test) with a real p-value |
| Two static result sets | Tracked over every training run, trended over time, so a 5% single-run drop can be distinguished from run-to-run noise |
| One flat `failureCategory` per case | Real transcripts often implicate more than one category at once (e.g. a malformed tool call *caused* a downstream logic failure) — production tagging usually needs a primary + contributing-factors model, not a single enum |
