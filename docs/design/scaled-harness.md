# Design: Evaluation Harness for 10,000 Daily Multi-Step Integration Tests

> Prompt this answers: *"Design an evaluation harness for an agentic coding
> assistant that needs to run 10,000 multi-step integration tests daily. How
> do you manage sandbox isolation, flaky tests, and compute bottlenecks?"*

Implementation: [`src/core/FleetOrchestrator.ts`](../../src/core/FleetOrchestrator.ts)
Dashboard: `/fleet`
Tests: [`tests/fleetOrchestrator.test.ts`](../../tests/fleetOrchestrator.test.ts)

---

## 1. Problem framing

10,000 tests/day is ~7 tests/minute sustained, but real traffic is bursty —
a batch of PRs lands, or a nightly full-suite run kicks off, and you need
hundreds of tests to start within seconds of each other. Three failure modes
show up at this scale that never show up at 10 tests/day:

1. **Sandbox isolation** — you cannot boot 10,000 concurrent microVMs. Cost
   and provider rate limits force bounded concurrency, which means a
   *scheduler*, not just a for-loop.
2. **Flaky tests** — at low volume, a nondeterministic test is a curiosity.
   At 10,000/day, even a 1% flake rate is 100 false signals daily, enough to
   erode trust in the whole gate and cause engineers to ignore failures.
3. **Compute bottlenecks** — flat concurrency wastes budget (idle workers
   waiting on I/O-bound git clones) and unbounded concurrency starves
   critical-path jobs (a release-blocking test queued behind 500 nightly
   regression jobs).

The rest of this doc is organized around those three.

## 2. Architecture

```
                 ┌─────────────────┐
  submit jobs →  │  Admission Ctrl  │  reject if queue is over capacity (backpressure)
                 └────────┬─────────┘
                          ▼
                 ┌─────────────────┐
                 │  Priority Queue  │  binary min-heap, O(log n) push/pop
                 │  (min = highest) │
                 └────────┬─────────┘
                          ▼
                 ┌─────────────────┐
                 │    Semaphore     │  caps concurrent sandbox executions
                 │ (maxConcurrency) │
                 └────────┬─────────┘
                          ▼
              ┌───────────────────────┐
              │   Evaluator.run(job)  │  ← SandboxEvaluator (this repo) or
              └───────────┬───────────┘    any implementation of Evaluator
                          ▼
              ┌───────────────────────┐
              │  Flake Classifier      │  retries failures up to N times;
              │  (retry-on-fail)       │  pass-after-fail ⇒ flaky, not broken
              └───────────┬───────────┘
                          ▼
              ┌───────────────────────┐
              │  Quarantine Tracker    │  rolling per-test flake-rate window;
              │  (rolling window)      │  over threshold ⇒ non-blocking
              └───────────┬───────────┘
                          ▼
                 aggregate metrics (throughput, p50/p95, flake rate)
```

### 2.1 Sandbox isolation at scale

Isolation itself is already solved per-job: `SandboxEvaluator` gives every
job its own ephemeral Firecracker microVM (see
[`SandboxEvaluator.ts`](../../src/core/SandboxEvaluator.ts)) with a hard
30s deadline and guaranteed `sandbox.stop()` cleanup. The problem at scale
isn't *whether* jobs are isolated — it's *how many can be provisioning at
once* without exhausting quota or making cost unpredictable.

**Answer: bounded concurrency via a semaphore, not a queue depth limit on
the provider.** `FleetOrchestrator` accepts a `maxConcurrency` parameter;
a `Semaphore` (`acquire()`/`release()`, O(1) amortized) ensures no more than
that many `evaluateAgentAction` calls are in flight at once, regardless of
how many jobs are queued. This turns "10,000 microVMs" into "N microVMs,
10,000 times," which is the only version of this that has a bounded cost
envelope.

Sizing `maxConcurrency` in production: `vCPU budget / vCPUs per sandbox`,
with headroom subtracted for the provider's own rate limit. This repo's
demo defaults to a small number (≤20) since it's not economical to actually
provision that many real sandboxes from a dashboard click — see §5.

### 2.2 Flaky test management

**The core insight: only failures need to be re-run.** A test that passes
on the first try gives you no signal either way about flakiness — rerunning
it just burns compute. A test that *fails* needs exactly one more data
point to distinguish two hypotheses:

- **Regression** — fails consistently. Every rerun fails the same way.
- **Flake** — nondeterministic. It fails, then passes, on the identical
  input and command.

```
Time:  O(k) sandbox runs per job, k = min(attempts until pass, maxRetries+1)
Space: O(k) — one EvaluationResult retained per attempt
```

`FleetOrchestrator.runJob` retries a failing job up to `maxRetries` (default
2) and stops as soon as one attempt passes. A job is classified `flaky` iff
`attempts.length > 1 && attempts.some(passed) && !attempts[0].passed` —
i.e., it eventually passed, but not on the first try. A job that fails every
attempt is `failed` (a real regression), not `flaky`.

**Why this isn't enough on its own:** a single flaky *result* just tells you
this run was noisy. What you actually want to gate CI on is *which tests are
chronically unreliable*, so you can stop letting them block merges without
silently deleting their signal. That's the quarantine tracker:

- Each job carries a stable `testId` (independent of the run — the same
  integration test run tomorrow has the same `testId`).
- `QuarantineTracker` keeps a rolling window (default: last 20 runs) of
  `wasFlaky` booleans per `testId`.
- `flakeRate = flakyCount / windowSize`. Above `quarantineThreshold`
  (default 20%), the test is auto-quarantined: it still runs every day (so
  you keep collecting signal and can un-quarantine it if it stabilizes),
  but its result no longer blocks the fleet-level pass/fail gate.

```
Time:  O(1) amortized per update (fixed-size ring buffer, evict oldest)
Space: O(w) per tracked test, w = window size — bounded regardless of
       total run history, which matters when testId cardinality is large
```

This is the standard shape used by large CI systems (bounded per-test
history, not "store everything forever") — it caps memory at
`O(distinct tests × window size)` instead of `O(total runs ever)`.

### 2.3 Compute bottlenecks

Two distinct bottleneck shapes, two distinct mechanisms:

**Priority inversion** — a release-blocking smoke test queued behind 500
low-priority nightly jobs. Fixed by the binary min-heap: every job carries
a numeric `priority` (lower = runs sooner), and the heap gives O(log n)
insert/extract instead of the O(n log n) you'd pay re-sorting an array on
every admission, or the O(n) you'd pay scanning a plain array for the
next-lowest-priority job on every pop.

```
Time:  O(log n) push, O(log n) pop  — n = jobs currently queued
Space: O(n)
```

**Unbounded admission** — if nothing caps how many jobs can be *queued*
(not just how many run concurrently), a burst of 50,000 submitted jobs
still consumes unbounded memory and gives no backpressure signal to the
caller. `FleetOrchestrator` enforces `maxQueueDepth`: `submit()` rejects
outright (fail-fast, not silently drop) once the queue is at capacity, so
the caller finds out immediately rather than after a timeout.

## 3. What this demo simplifies vs. production

| This repo (in-process demo) | Production at 10K/day |
|---|---|
| In-memory `MinHeap` queue | Durable queue (SQS, Kafka, or a DB-backed job table) so a process restart doesn't lose queued jobs |
| In-process `Semaphore` | Horizontal worker pool (k8s Deployment + HPA, or a fleet of Lambda/Vercel Functions) — the semaphore concept is the same, just distributed |
| In-memory `QuarantineTracker` (`Map`) | Persistent store (Postgres/Redis) so quarantine state survives restarts and is visible across all workers |
| Single-process metrics object | Metrics pushed to a time-series store (Prometheus/Datadog) for alerting and historical trend dashboards |
| Synchronous `runFleet()` returning a summary | Async job submission + webhook/SSE for completion, since a 10K-job run takes far longer than one HTTP request |

None of the *policies* change between these two columns — retry-on-fail
flake detection, rolling-window quarantine, and priority + bounded
concurrency scheduling are exactly the same logic either way. Only the
storage/transport layer swaps from in-memory to distributed, which is why
`FleetOrchestrator` depends on an `Evaluator` interface (dependency
inversion) rather than concretely on `SandboxEvaluator` — swapping the
execution layer for a distributed worker doesn't touch the scheduling
logic at all.

## 4. Worked example (interview walkthrough)

Say a nightly run submits 10,000 jobs, `maxConcurrency = 200`,
`maxRetries = 2`, quarantine window = 20, threshold = 20%.

1. **Admission.** All 10,000 jobs are pushed onto the min-heap in one
   batch. A hotfix job with `priority: 0` is submitted mid-run; it jumps to
   the front of 8,000 still-queued jobs in O(log n), not O(n).
2. **Scheduling.** 200 jobs acquire the semaphore and start running; the
   other 9,800 wait. As each finishes, `release()` wakes the next
   highest-priority waiter.
3. **A job fails.** `test-payment-flow` fails on attempt 1. The orchestrator
   reruns it (attempt 2) — it passes. Classified `flaky`, not `failed`.
   `test-payment-flow`'s rolling window now shows 5 flaky results out of
   its last 20 runs → 25% flake rate → **quarantined**. It keeps running
   every night (so a real fix is still visible), but a flaky result from it
   no longer fails the nightly gate.
4. **A different job fails consistently.** `test-auth-redirect` fails on
   both attempt 1 and attempt 2, with the same stderr both times. Classified
   `failed` — a real regression, and it *does* block the gate.
5. **Backpressure.** A second submission arrives mid-run with 3,000 more
   jobs while the queue still has 6,000 pending and `maxQueueDepth = 8,000`.
   1,000 of the new jobs are admitted; the remaining 2,000 are rejected
   immediately with a clear "queue at capacity" error, so the caller can
   retry later instead of the process silently falling further behind.
6. **Summary.** At completion: `passed: 9,412`, `failed: 340` (real
   regressions — these block), `flaky: 248` (quarantined subset excluded
   from the gate), `throughputPerMinute` and `p95DurationMs` computed from
   the recorded per-job timings, ready to feed a dashboard trend line.

## 5. Demo mode in this repo

Provisioning thousands of real Vercel sandboxes from a browser click isn't
economical for a demo, so the `/fleet` dashboard and `POST /api/fleet` route
support two modes:

- **`simulate`** — a deterministic `SimulatedEvaluator` (seeded by job id,
  no network calls) exercises the exact same scheduling/flake/quarantine
  code path at full scale (thousands of jobs) instantly and for free.
- **`live`** — delegates to the real `SandboxEvaluator`, capped at a small
  job count for cost/time safety.

Both modes run through the identical `FleetOrchestrator`; only the
`Evaluator` implementation passed in differs (dependency inversion in
action).
