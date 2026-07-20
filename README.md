# Agentic Trajectory & Hallucination Defense Sandbox (`Claude-Code-Eval-Sandbox`)

A high-fidelity, isolated evaluation harness designed to benchmark autonomous AI coding workflows, detect environment infrastructure noise, and capture granular agent execution trajectories.

## Features
* 🛡️ **MicroVM Isolation**: Safely executes untrusted, agent-generated mutations in an ephemeral sandbox.
* 📈 **Granular Trajectory Tracking**: Logs step-by-step stdout, stderr, execution durations, and historical states.
* 🛑 **Infrastructure Noise Invariant**: Automatic detection of host-level CPU/resource jitter to keep ML evaluation scores clean.
* 🌳 **AST Semantic Verification**: Uses Abstract Syntax Tree parsing to catch structural and syntax failures immediately.

## Directory Structure
```text
├── src/
│   ├── core/
│   │   └── SandboxEvaluator.ts    # Core orchestration logic
│   └── index.ts                   # Application entry point
├── tests/
│   └── evaluator.test.ts          # Vitest suite
├── package.json
└── README.md
