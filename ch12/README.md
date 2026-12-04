# Chapter 12 code: browser-agent.ts

A computer-use agent in one TypeScript file. It operates a small simulated web app (an expense form) through accessibility snapshots only: it grounds each action to a fresh element reference, verifies the effect of every action, and recovers from a blocking dialog and the re-render that follows it.

## Setup

You need Node.js 22 or newer (for built-in TypeScript support). No dependencies.

## Run

```
node browser-agent.ts
```

## What you should see

- The agent types 84.20 into Amount and selects Meals, each action verified against a fresh snapshot.
- The first Submit click raises a session dialog instead of submitting; verification reports the effect is not visible.
- The next attempt is blocked by the dialog; the agent dismisses it, which re-renders the form and invalidates every reference.
- The agent re-grounds Submit from a fresh snapshot, clicks, and verifies the confirmation: `Expense submitted: $84.20, Meals`.
- Recovery is bounded at 3 attempts per action, so a page that never settles produces an error, not a loop.

The page is simulated so the program runs offline. The agent only ever calls `snapshot()` and `act(ref, ...)`; replace `FakePage` with a Playwright or CDP driver exposing the same two operations and the agent code does not change.
