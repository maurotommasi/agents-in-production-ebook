// Chapter 22 load test: run the router under steady concurrency.
// Usage: node dist/loadtest.js [requests] [workers] [budgetUsd]
// Defaults: 200 requests, 10 workers, 5.00 USD example budget.
import { Budget, ExactCache, Router } from "./router";

// Minimal declaration so this file needs no extra type packages.
declare const process: { argv: string[]; exit: (code: number) => never };

const EASY = [
  "What are your opening hours on Saturday?",
  "Where is my order 4815?",
  "Do you deliver to Portland?",
  "How do I reset my password?",
  "Is the blue jacket in stock in medium?",
  "What is the return window for shoes?",
  "Can I change the address on my order?",
  "Do you have a size guide?",
  "How long does standard shipping take?",
  "Where do I find my invoice?",
];
const HARD = [
  "Compare these two jackets and explain in detail which suits wet weather",
  "Please analyse the root cause of three failed deliveries this month",
  "Explain in detail the refund exception in our contract for bulk orders",
  "Forecast demand for winter coats and explain the trade-off in stock levels",
];
const POOL = [...EASY, ...EASY, ...HARD]; // easy questions repeat, so the cache can work

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function main(): Promise<void> {
  const total = Number(process.argv[2] ?? 200);
  const workers = Number(process.argv[3] ?? 10);
  const budgetUsd = Number(process.argv[4] ?? 5);
  const router = new Router(new ExactCache(60000), new Budget(budgetUsd));
  const latencies: number[] = [];
  let errors = 0;
  let next = 0;

  async function worker(): Promise<void> {
    while (true) {
      const i = next;
      next += 1;
      if (i >= total) return;
      const prompt = POOL[i % POOL.length];
      try {
        const { record } = await router.route(prompt);
        latencies.push(record.latencyMs);
      } catch {
        errors += 1;
      }
    }
  }

  const started = Date.now();
  await Promise.all(Array.from({ length: workers }, () => worker()));
  const wallMs = Date.now() - started;
  const sorted = [...latencies].sort((a, b) => a - b);
  const stats = router.stats();
  const done = latencies.length;

  console.log("Load test: " + total + " requests, " + workers + " workers");
  console.log("Completed: " + done + "  Errors: " + errors + "  Wall time: " + wallMs + " ms");
  console.log("Latency p50: " + percentile(sorted, 50) + " ms");
  console.log("Latency p95: " + percentile(sorted, 95) + " ms");
  console.log("Latency p99: " + percentile(sorted, 99) + " ms");
  console.log("Cache hit rate: " + (stats.cacheHitRate * 100).toFixed(1) + "%");
  console.log("Fallbacks: " + stats.fallbacks + "  Degraded: " + stats.degraded);
  console.log("Total cost: $" + stats.spentUsd.toFixed(4) +
    " of $" + budgetUsd.toFixed(2) + " example budget");
  if (done > 0) {
    console.log("Cost per completed request: $" + (stats.spentUsd / done).toFixed(5));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
