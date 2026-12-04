# Chapter 24 code: a two-tier agent, small model first

This is the code printed in Chapter 24, "Small Models and Agents at the
Edge", of *Agents in Production* by Mauro Tommasi. A small model on the
device answers what it can, a frontier model in the cloud takes the rest,
and an offline queue holds whatever arrives while the device has no
signal. Node built-ins only, no API key, no bill.

The small model is a keyword scoring stand-in, stated plainly in the code:
it stands in for a small neural model so the routing, confidence and
queue behaviour can be run and measured anywhere. Swap the `LocalModel`
class for a real on-device model and the harness around it does not
change. The frontier model is a mock that always answers correctly,
slowly, at an example price. All prices in the code are example prices.

## Files

- `src/edge-agent.ts`: everything. The two models behind one interface,
  the confidence margin, the accept threshold, the escalation rule, the
  offline queue and its sync drain, and a 300-task workload in five
  shapes: easy, medium, hard, misleading and open.

## Setup

None, beyond Node 22 or later. Nothing to install, no build step.

## Run

```bash
cd code/ch24
node src/edge-agent.ts
# or with a bigger workload:
node src/edge-agent.ts 600
```

Sample output (exact, the workload is deterministic):

```
Workload: 300 tasks (easy, medium, hard, misleading, open)
Answered by the small model on device: 240 (80%)
Escalated to the frontier model:       52
Queued offline, answered at sync:      8
Correct overall:                       270/300 (90.0%)
Confident local errors (misleading):   30, all accepted at confidence 0.75
Average latency, hybrid:               321 ms (frontier alone: 1400 ms)
Cost of this run (example prices):     $0.732
Same run, frontier for everything:     $3.60
Cost per 1,000 tasks, hybrid:          $2.44
Cost per 1,000 tasks, frontier only:   $12.00
Cost per 1,000 tasks, local tier only: $0.04
```

## What to change, and what to watch

- **Move the threshold.** `ACCEPT_THRESHOLD` is 0.75. Raise it to 0.9:
  the medium shape now escalates too, accuracy climbs, and so does the
  bill. Lower it to 0.5: the hard shape gets answered locally and the
  error count jumps. There is no right number, only a priced one.
- **Notice what the threshold cannot do.** The 30 confident local errors
  survive every threshold at or below 0.75, because the misleading shape
  produces a genuinely high margin for the wrong answer. That is the
  chapter's honest limit: routing confidence is not correctness, and
  only evals on real traffic find the difference.
- **Move the dead zone.** The offline window is tasks 210 to 249 in
  `run`. Widen it and watch the sync queue grow; the design question is
  how long a user waits for an answer that arrives after reconnection.
