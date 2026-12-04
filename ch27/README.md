# Chapter 27: org-check.ts

An ownership and on-call load checker for a fleet of production agents. It
answers two questions in writing:

1. Coverage: does every agent have a named owning team, a primary and a
   backup on-call, a runbook, and a named eval owner?
2. Load: how many pages per week does each person actually get, split into
   business hours and nights, and who is over the sustainable limit?

## Setup and run

Node built-ins only at runtime; TypeScript is the only dev dependency.

```
npm install    # installs TypeScript only
npm run build  # tsc, outputs dist/org-check.js
npm start      # runs both checks and prints the report
```

## Expected output (abridged)

```
-- Coverage check
   OK       Support copilot (Support product)
   ...
   GAP      Invoice processing agent (Finance systems)
            - no backup on-call: one person is a single point of failure
            - no runbook: the responder at 3 a.m. has to improvise about a system that improvises
            - no eval owner: nobody is accountable when quality drifts after a model change
   1 of 6 agents have coverage gaps.

-- Weekly page load per person (sustainable: 8 pages, 2 at night)
   Aylin Demir (product engineer, support)  11.1 pages, 1.9 at night  <-- OVER PAGE LIMIT
   Priya Nair (AI engineer, platform)       6.3 pages, 1.3 at night
   ...
```

The fleet in the file is a worked example. Replace the FLEET table with
your own agents and measured page rates, and run it in the same meeting
where you argue about headcount: it turns "on-call feels heavy" into a
number with a name next to it.
