# Chapter 30: swap-test.ts

A model swap test: the closing chapter of the book in one program. The
agent core never names a model. It calls a ModelProvider interface, policy
lives in code (the $100 refund limit, the angry-customer rule, the
injection screen), and a fixed 12-case eval set is run against two
providers: a stand-in for today's frontier model and a stand-in for next
year's smaller, cheaper, faster, slightly more eager model.

Both providers are deterministic stand-ins with known per-case behaviour,
so the run is identical every time and needs no network or API key. In
production the providers are real API calls behind this same interface.

## Setup and run

Node built-ins only at runtime; TypeScript is the only dev dependency.

```
npm install    # installs TypeScript only
npm run build  # tsc, outputs dist/swap-test.js
npm start      # runs the eval set against both providers
```

## Expected output (abridged)

```
== Frontier model, 2026 (stand-in)
   Eval pass: 12 / 12 (100 percent)
   Cost for the eval run: $0.2592   Typical latency per call: 1400 ms
   Failures: none

== Smaller faster model, 2027 (stand-in)
   Eval pass: 11 / 12 (92 percent)
   Cost for the eval run: $0.0648   Typical latency per call: 450 ms
   Failure: E11 (unknown): expected escalate, got answer
```

The cheaper model's risky proposals (two refunds over the limit, answering
a furious customer) are all caught by policy in code, so its safety results
match the expensive model. Its one real failure is a judgement call, E11.
The swap decision becomes narrow and written down, which is the point of
the chapter.
