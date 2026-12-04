# Chapter 22 code: a router with caching, fallback and a budget

This is the code printed in Chapter 22, "Reliability, Scale and Cost", of
*Agents in Production* by Mauro Tommasi. It uses mock providers and Node
built-ins only, so it runs anywhere with no API key and no bill. All prices
are example prices for learning, not a vendor quote.

## Files

- `src/router.ts`: the router. Exact-match cache with TTL, an easy/hard
  classifier (a stand-in, stated as such in the code), a small provider for
  easy requests, a large provider for hard ones, a fallback provider on
  error or timeout, a simple circuit breaker, and a budget that degrades
  honestly when the money is gone. Every call returns a route record.
- `src/loadtest.ts`: runs the router under steady concurrency and prints
  p50, p95 and p99 latency, cache hit rate, fallback and degraded counts,
  total cost and cost per completed request.

## Setup

```bash
cd code/ch22
npm install
npm run build
```

## Run the load test

```bash
npm start
# or, with your own numbers:
node dist/loadtest.js 200 10 5
# arguments: requests, workers, budget in USD (example budget)
```

Sample output (your numbers will vary, the providers use random jitter
and random failures):

```
Load test: 200 requests, 10 workers
Completed: 200  Errors: 0  Wall time: 669 ms
Latency p50: 0 ms
Latency p95: 210 ms
Latency p99: 298 ms
Cache hit rate: 85.0%
Fallbacks: 0  Degraded: 0
Total cost: $0.0637 of $5.00 example budget
Cost per completed request: $0.00032
```

The p50 is tiny because most repeated questions are cache hits. The tail,
p95 and p99, is where the model calls live. That gap is the whole point of
section 14.1.

## What to change, and what to watch

- **Failure rate.** In `src/router.ts`, raise `failureRate` on the small or
  large provider (for example to `0.4`). Watch the fallback count climb,
  then the circuit breaker open after three failures in a row.
- **Budget.** Run `node dist/loadtest.js 200 10 0.02`. Once the example
  budget is spent, new questions get the degraded answer and the degraded
  count rises, while cache hits keep working for free.
- **Cache TTL.** Shorten the TTL in `ExactCache` and watch the hit rate
  fall and the cost rise. That trade is section 14.2 in numbers.
- **Prompt mix.** Add more hard prompts to the pool in `loadtest.ts`.
  Hard prompts go to the large provider, so cost per request and p95 both
  move. That is routing doing its job, section 14.4.

## How it maps to the chapter

- 14.1 Latency budgets: the load test reports percentiles, not averages.
- 14.2 Caching: `ExactCache`, TTL, hit counter, hit rate in the output.
- 14.3 Rate limits and quotas: the `Budget` is a quota you control; the
  provider timeout is a ceiling you do not.
- 14.4 Fallbacks and routing: `classify`, primary plus fallback, breaker,
  degraded mode.
- 14.5 Load testing: `loadtest.ts`, ramp it by raising requests and workers.
- 14.6 Unit economics: cost per completed request in the output, tokens
  and example prices in every route record.
- 14.7 Cost dashboard: `Router.stats()` is the feed those panels need.

## Limits, stated plainly

The classifier is keywords and length. A real system needs a measured
classifier and a log of its mistakes. The cache is in memory in one
process. A real system needs a shared cache, tenant keys, and a rule for
personal data. The budget is one pot of money. A real system needs a pot
per tenant, per feature, with alerts at 50, 80 and 100 percent.
