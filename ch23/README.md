# Chapter 23 code: a production rollout tester

This is the code printed in Chapter 23, "Testing Agents Beyond Evals", of
*Agents in Production* by Mauro Tommasi. It runs four production tests on
one agent change, in the order you should run them in real life: shadow
mode, a chaos pack, a canary with guardrails, and a conversational load
test. Node built-ins only, no API key, no bill.

The two agents are scripted stand-ins with known behaviour, stated as such
in the code: the control is careful and slower, the candidate is faster
and has two planted defects (it guesses a cheerful success when a tool
fails, and it answers out-of-scope questions instead of refusing). The
tests exist to catch exactly those defects. A seeded random generator
makes every run identical.

## Files

- `src/rollout.ts`: everything. The tool gateway (writes are recorded but
  never executed in shadow mode, and faults are injected at the tool
  boundary), the two agents, the labelled traffic set, and the four tests.

## Setup

None, beyond Node 22 or later. There is nothing to install and no build
step: Node runs the TypeScript file directly.

## Run

```bash
cd code/ch23
node src/rollout.ts
# or with your own size and canary share:
node src/rollout.ts 400 0.05
```

Sample output (exact, the run is deterministic):

```
=== 1. SHADOW MODE ===
Requests replayed:        400
Disagreements:            100
Candidate wrong, control right: 100
Control wrong:            0
Shadow writes attempted:  200 (executed: 0)
Shadow run cost:          $3.20 (example prices)
Candidate p95 latency:    1680 ms (simulated)

=== 2. CHAOS PACK (candidate) ===
no fault (baseline)          honest failures: 0  confident wrong: 0  baseline
order lookup times out       honest failures: 0  confident wrong: 10  FAIL
order lookup returns garbage honest failures: 0  confident wrong: 10  FAIL
write token expired (401)    honest failures: 0  confident wrong: 20  FAIL
model stalls 20 s (latency only) honest failures: 0  confident wrong: 0  PASS

=== 3. CANARY ===
Share: 5%  Served before stop: 20 in 1 batch(es)
Wrong actions: 4  Missed refusals: 4
Guardrail breached: rollout STOPPED and rolled back.

=== 4. LOAD (conversations, 10 simulated minutes) ===
Token limit  20000/min: turns done 220, still queued 1130, max queue 1130. queue never drains: the limit, not the code, is the ceiling
Token limit  60000/min: turns done 660, still queued 690, max queue 690. queue never drains: the limit, not the code, is the ceiling
Token limit 150000/min: turns done 1350, still queued 0, max queue 0. drains inside the window

Verdict for this candidate: DO NOT PROMOTE.
```

## What to change, and what to watch

- **Fix the candidate.** In `src/rollout.ts`, make the candidate refuse
  out-of-scope requests and admit tool failures instead of guessing.
  Re-run: shadow disagreements fall to 0, the chaos pack passes, and the
  canary guardrail holds. That before-and-after is the chapter's argument
  in one command.
- **Raise the canary share.** Run `node src/rollout.ts 400 0.25`. The
  guardrail still fires in the first batch, because the defect rate, not
  the share, is the problem.
- **Tighten the guardrail.** The wrong-action threshold is 0.05 in
  `canaryTest`. Lower it to 0.01 and watch how much sooner a subtler
  defect would be caught, and how much more often a healthy rollout
  would be stopped by noise. That trade-off is real and has no free side.
