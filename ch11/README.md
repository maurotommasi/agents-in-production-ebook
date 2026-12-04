# Chapter 11 code: memory.ts

A production-shaped agent memory service in one TypeScript file: a write gate with provenance and secret checks, a quarantine for unverified claims, per-user isolation, budgeted summarisation, time-based forgetting, and full user deletion with an audit log.

## Setup

You need Node.js 22 or newer (for built-in TypeScript support). No dependencies.

## Run

```
node memory.ts
```

## What you should see

- Ana's card number is rejected at the write gate as a secret, even though the user stated it.
- A refund claim that a web page asserted is written to quarantine and never appears in recall.
- Bruno's recall for Ana's facts returns zero hits: isolation is a property of the query.
- After the clock advances to day 45, the forgetting job expires Ana's episode (30 day TTL) and keeps her facts.
- Bruno's deletion removes his items and writes a tombstone audit entry.
- The full audit log prints at the end, one line per policy decision.

State from test runs: none. The store is in-memory and the clock is logical, so every run is identical. In production, swap the Map for your database and the day counter for real time; the policy code does not change.
