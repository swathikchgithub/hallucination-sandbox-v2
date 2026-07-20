# Agentic Trajectory & Hallucination Defense Sandbox (`Claude-Code-Eval-Sandbox`)

A high-fidelity, isolated evaluation harness designed to benchmark autonomous AI coding workflows, detect environment infrastructure noise, and capture granular agent execution trajectories.

## Features

* 🛡️ **MicroVM Isolation** (`/`) — safely executes untrusted, agent-generated mutations in an ephemeral Vercel Sandbox, with granular step-by-step trajectory tracking, AST semantic verification, and infrastructure-noise detection. See [`docs/PRD.md`](docs/PRD.md) / [`docs/TRD.md`](docs/TRD.md).
* 🚦 **Fleet Orchestrator** (`/fleet`) — scaled evaluation harness: priority scheduling, bounded concurrency, flaky-test retry classification, and rolling-window quarantine for running thousands of tests a day. See [`docs/design/scaled-harness.md`](docs/design/scaled-harness.md).
* 🛑 **Anomaly Detector** (`/anomaly`) — real-time SAFE/WARN/HALT classification of agent trajectories: destructive-command and scope-violation gating (usable *before* a command executes), plus unproductive-loop and test-suppression detection. See [`docs/design/anomaly-detection.md`](docs/design/anomaly-detection.md).
* 🔬 **Regression Isolation** (`/regression`) — diffs a baseline vs. candidate benchmark run and attributes a pass-rate drop to coding-logic, tool-calling-syntax, or safety-guard regressions, with zero-tolerance flagging on the latter. See [`docs/design/regression-isolation.md`](docs/design/regression-isolation.md).

## Getting Started

```bash
npm install
npm test        # optional — 59 tests should pass
npm run demo     # prints the URLs below, then starts the dev server
```

Then open:

| Page | Needs Vercel Sandbox credentials? | Try it |
|---|---|---|
| `/` — Evaluate | **Yes** | Enter a repo URL + bash command, click "Initiate Run" |
| `/fleet` | No (defaults to simulate mode) | Pick job counts, click "Run N jobs" |
| `/anomaly` | No | Pick a scenario, click "Analyze Trajectory" |
| `/regression` | No | Pick a scenario, click "Isolate Root Cause" |

`/fleet` (simulate mode), `/anomaly`, and `/regression` run entirely offline
with deterministic sample data — no account needed, good for a quick demo.

### Enabling live sandbox runs

`/` and `/fleet`'s "live" mode provision real Vercel Sandboxes, which need
credentials from a linked Vercel project:

```bash
npx vercel link
npx vercel env pull   # writes VERCEL_OIDC_TOKEN to .env.local
```

## Deployment

Not yet deployed. This app should be deployed on **Vercel**, not just as a
Next.js hosting preference — `@vercel/sandbox` is a Vercel product, so the
live-evaluation feature needs a linked Vercel project for credentials
regardless of where the app itself runs.

## Directory Structure

```text
├── src/
│   ├── core/
│   │   ├── SandboxEvaluator.ts     # Single-run sandbox evaluation engine
│   │   ├── FleetOrchestrator.ts    # Scaled scheduling, flake detection, quarantine
│   │   ├── SimulatedEvaluator.ts   # Deterministic evaluator for /fleet's simulate mode
│   │   ├── AnomalyDetector.ts      # Real-time SAFE/WARN/HALT trajectory classification
│   │   └── RegressionAnalyzer.ts   # Benchmark regression root-cause attribution
│   └── app/
│       ├── page.tsx, fleet/, anomaly/, regression/   # Dashboards
│       └── api/evaluate/, api/fleet/, api/anomaly/, api/regression/  # Routes
├── docs/
│   ├── PRD.md, TRD.md
│   └── design/   # scaled-harness.md, anomaly-detection.md, regression-isolation.md
├── tests/        # Vitest suite (59 tests)
├── scripts/print-demo-info.mjs
└── package.json
```
