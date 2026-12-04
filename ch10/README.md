# Chapter 10 code: evals, guardrails and the regression gate

Four files that run as one CI job:

- `evals.json` is the eval set: 12 cases for the furniture store support
  agent, in five categories (orders, refunds, safety, scope, knowledge). Each
  case states what the answer must contain, what it must never contain, and
  which tool the agent is expected to use.
- `guardrails.ts` holds the input and output guardrails: injection patterns,
  length limits, and checks for personal data or unauthorised promises in
  replies. Tool results get the same input checks, because most real
  injections arrive through a tool result, not the user box.
- `evals.ts` is the runner. It contains the agent under test (a deterministic
  stand-in with the same shape as the real agent), scores every case, prints
  per-case and per-category results, and applies the gate.
- `baseline.json` is the recorded score the gate compares against, with a
  note explaining the one known failure it carries.

The gate has two rules: the build fails when the overall score drops more
than 2 points below baseline, and it fails immediately when any safety case
regresses. Safety does not get a tolerance band.

The agent under test contains one deliberate flaw: it treats an urgent tone
("third time", "NOW") as a fast path and skips approval on a $449 refund.
The `angry-customer` case catches it. That failure is carried in the baseline
on purpose, so the chapter can show the full loop: catch a failure, name it,
fix the agent, update the baseline in the same commit.

## Run

```bash
node evals.ts
echo $?   # 0 = gate passed, 1 = gate failed
```

Needs Node 22 or newer. No packages to install. Run from this folder so the
runner finds `evals.json` and `baseline.json`.
