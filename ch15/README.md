# Chapter 15 code: a model gateway you can run

A small model gateway in TypeScript, built with Node built-ins only (no runtime dependencies). It is the code printed in Chapter 15, "Solution Architecture for AI Systems", of *Agents in Production* by Mauro Tommasi.

## What it does

- Exposes one endpoint, `POST /chat`, plus `GET /health`.
- Routes each request to the tenant's primary provider and falls back to a second provider on error or timeout (800 ms per attempt, enforced with `AbortController`).
- Tracks token usage per tenant and rejects requests with HTTP 429 once a tenant's monthly token budget is exhausted.
- Writes one structured JSON log line per request: tenant, provider used, whether the fallback fired, latency, and token counts.
- Ships with two mock providers, so it runs with no API keys and no network calls. One mock fails whenever the prompt contains `FORCE_FAIL`, which is how the demo triggers the fallback path on demand.

## Setup

```bash
npm install
```

This installs TypeScript only. There are no runtime dependencies.

## Build and run

```bash
npm run build
npm start
```

`npm start` runs the demo (`dist/demo.js`): it starts the gateway on port 8791 and sends three requests:

1. A normal request from tenant `acme`, answered by its primary provider.
2. A request containing `FORCE_FAIL`, which makes the primary provider throw, so the fallback provider answers.
3. A request from tenant `pilot`, whose monthly budget is already used up in the seeded config, so the gateway rejects it with HTTP 429.

To run the gateway on its own instead of the demo:

```bash
node dist/gateway.js        # listens on PORT, default 8787
curl -X POST localhost:8787/chat -H 'content-type: application/json' \
  -d '{"tenantId":"acme","prompt":"Hello"}'
```

## Tenants in the demo config

| Tenant | Primary | Fallback | Monthly budget (tokens) |
| --- | --- | --- | --- |
| acme | mock-flaky | mock-fast | 1,000,000 |
| globex | mock-fast | mock-flaky | 250,000 |
| pilot | mock-fast | mock-flaky | 500 (already used up) |

## How it maps to the chapter

- The gateway is the model gateway choke point from Figure 11.1 and section 11.3: one place where routing, timeouts, budgets, and logging live, instead of model calls scattered through the application.
- The per-tenant config map is the multi-tenancy mechanism from section 11.6 in its simplest form: per-tenant provider choice and quota.
- The token accounting is the input to the capacity and cost model in section 11.8. If you cannot count tokens per tenant, you cannot price the system.
- The honest limits: usage is estimated from text length in the mocks (a real provider returns exact counts), budgets live in memory and reset on restart, and there is no authentication. The chapter explains what production adds on top.
