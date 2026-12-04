# Project 3: Incident Response Agent

Reference implementation for Project 3 of *Agents in Production* (Part IV).
The agent receives alerts, removes duplicates, groups related alerts into
incidents, gathers evidence with tools, drafts a diagnosis and a fix, asks a
human before changing production, executes only approved steps, verifies the
result, and writes an audit record for everything it does.

## Files

- `incident-agent.ts`, the whole system in one file: intake, dedup and
  grouping, tools, planner interface, approval gate, executor with an
  allowlist, verifier, audit trail, and a demo run with three incidents.

## Setup

You need Node.js 22 or newer. There are no dependencies to install: the
program uses only TypeScript types that Node can strip natively.

```bash
node --version   # should print v22 or higher
```

If you prefer a compiler workflow, `npx tsx incident-agent.ts` also works,
and `tsc` will compile the file without changes.

## Run

```bash
node incident-agent.ts
```

## Expected output

The demo feeds the agent 7 alerts and prints an incident summary followed
by the full audit trail. The summary looks like this:

```
--- Incident summary ---
INC-2401  payments-api   alerts attached: 5  final status: closed
INC-2402  cache-cluster  alerts attached: 1  final status: closed
INC-2403  orders-db      alerts attached: 1  final status: escalated
```

What to look for in the audit trail:

- Five payments-api alerts (three duplicates of one rule, plus two related
  alerts) become a single incident, INC-2401.
- The planner's evidence includes a log line whose API token has been
  masked as `***REDACTED***` by the redaction step.
- The rollback for INC-2401 is a production change, so it waits for the
  named on-call approver before the executor runs it.
- The cache restart for INC-2402 is on the safe list, so policy approves it
  automatically and every step is still logged.
- INC-2403 (a filling disk) matches no runbook with enough confidence, so
  the agent escalates to humans with the evidence attached instead of
  inventing a fix.
- The run ends with 27 audit entries.

## Swapping in a real model

The planner is behind the `Planner` interface. `DemoPlanner` is a
deterministic stand-in so the program runs offline. A production
implementation sends the incident and tool results to a hosted LLM with
tool calling and parses the structured answer into the same `DraftFix`
type. The harness, approval gate, executor allowlist and audit trail do
not change.
