// Chapter 22: a router with caching, fallback and a budget.
// Mock providers only, Node built-ins only, so this runs anywhere.
// Prices are example prices for learning, not a vendor quote.
//
// Flow for one request:
//   1. Check the exact-match cache. A hit costs nothing and is fast.
//   2. Classify the request as easy or hard.
//   3. Check the budget before spending anything.
//   4. Call the chosen provider, with a timeout.
//   5. On error or timeout, fall back once to the fallback provider.
//   6. If the budget is gone, degrade honestly instead of failing.
// Every call returns a route record, so cost and latency are never
// a guess later. The dashboard in section 14.7 is built from these.
export interface Provider {
  name: string;
  pricePer1kTokens: number; // example price, USD per 1,000 tokens
  baseLatencyMs: number;
  jitterMs: number;
  failureRate: number; // 0 to 1, raise it to watch the fallback work
  timeoutMs: number;
  replyTokens: number;
}
export interface RouteRecord {
  provider: string; cacheHit: boolean; degraded: boolean;
  fallbackUsed: boolean; difficulty: "easy" | "hard";
  tokens: number; costUsd: number; latencyMs: number;
}
interface CacheEntry { answer: string; provider: string; tokens: number; expiresAt: number; }
interface CallResult { text: string; tokens: number; latencyMs: number; }
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class MockProvider implements Provider {
  consecutiveFailures = 0;
  breakerOpenUntil = 0;
  constructor(
    public name: string, public pricePer1kTokens: number,
    public baseLatencyMs: number, public jitterMs: number,
    public failureRate: number, public timeoutMs: number,
    public replyTokens: number,
  ) {}
  get breakerOpen(): boolean { return Date.now() < this.breakerOpenUntil; }
  async call(prompt: string): Promise<CallResult> {
    const started = Date.now();
    const latency = this.baseLatencyMs + Math.floor(Math.random() * this.jitterMs);
    const work = (async (): Promise<CallResult> => {
      await sleep(latency);
      if (Math.random() < this.failureRate) throw new Error(this.name + " returned a provider error");
      const promptTokens = Math.max(8, Math.round(prompt.length / 4));
      return { text: "[" + this.name + "] Answer to: " + prompt.slice(0, 60),
        tokens: promptTokens + this.replyTokens, latencyMs: Date.now() - started };
    })();
    const timeout = sleep(this.timeoutMs).then((): never => {
      throw new Error(this.name + " timed out after " + this.timeoutMs + " ms"); });
    try {
      const result = await Promise.race([work, timeout]);
      this.consecutiveFailures = 0;
      return result;
    } catch (err) {
      this.consecutiveFailures += 1;
      if (this.consecutiveFailures >= 3) {
        // Circuit breaker: stop hammering a sick provider for 5 seconds.
        this.breakerOpenUntil = Date.now() + 5000;
        this.consecutiveFailures = 0;
      }
      throw err;
    }
  }
}
// Example prices and timings. Change them and rerun the load test.
export const smallProvider = new MockProvider("small-model", 0.0015, 45, 40, 0.02, 800, 120);
export const largeProvider = new MockProvider("large-model", 0.012, 170, 120, 0.03, 1500, 320);
export const fallbackProvider = new MockProvider("fallback-provider", 0.008, 110, 80, 0.01, 1200, 260);

const HARD_SIGNALS = ["compare", "analyse", "analyze", "explain in detail", "legal",
  "contract", "refund exception", "policy exception", "forecast", "root cause", "trade-off", "tradeoff"];
// A stand-in classifier: length plus keyword signals. In production this
// would be a small trained classifier or a cheap model call, and you
// would measure its mistakes like any other component.
export function classify(prompt: string): "easy" | "hard" {
  const text = prompt.toLowerCase();
  if (prompt.length > 280) return "hard";
  return HARD_SIGNALS.some((s) => text.includes(s)) ? "hard" : "easy";
}
export class ExactCache {
  hits = 0; misses = 0;
  private store = new Map<string, CacheEntry>();
  constructor(private ttlMs: number = 60000) {}
  private key(prompt: string): string { return prompt.trim().toLowerCase().replace(/\s+/g, " "); }
  get(prompt: string): CacheEntry | null {
    const entry = this.store.get(this.key(prompt));
    if (!entry || entry.expiresAt < Date.now()) {
      this.misses += 1;
      if (entry) this.store.delete(this.key(prompt));
      return null;
    }
    this.hits += 1;
    return entry;
  }
  set(prompt: string, entry: Omit<CacheEntry, "expiresAt">): void {
    this.store.set(this.key(prompt), { ...entry, expiresAt: Date.now() + this.ttlMs });
  }
  get size(): number { return this.store.size; }
}
export class Budget {
  spentUsd = 0;
  constructor(public limitUsd: number) {}
  get remainingUsd(): number { return Math.max(0, this.limitUsd - this.spentUsd); }
  get exhausted(): boolean { return this.spentUsd >= this.limitUsd; }
  canAfford(estimateUsd: number): boolean { return this.spentUsd + estimateUsd <= this.limitUsd; }
  record(costUsd: number): void { this.spentUsd += costUsd; }
  // Reserve the estimate before the call, in the same synchronous
  // step as the check. Without this, ten workers at once can all pass
  // the check before any of them records spend, and the budget leaks.
  reserve(estimateUsd: number): boolean {
    if (!this.canAfford(estimateUsd)) return false;
    this.spentUsd += estimateUsd;
    return true;
  }
}
export class Router {
  fallbackCount = 0; degradedCount = 0;
  constructor(
    public cache: ExactCache, public budget: Budget,
    private small: MockProvider = smallProvider,
    private large: MockProvider = largeProvider,
    private fallback: MockProvider = fallbackProvider,
  ) {}
  private estimate(p: Provider, prompt: string): number {
    return ((Math.round(prompt.length / 4) + p.replyTokens) / 1000) * p.pricePer1kTokens;
  }
  private cost(p: Provider, tokens: number): number { return (tokens / 1000) * p.pricePer1kTokens; }
  async route(prompt: string): Promise<{ answer: string; record: RouteRecord }> {
    const started = Date.now();
    const difficulty = classify(prompt);
    const cached = this.cache.get(prompt);
    if (cached) {
      return { answer: cached.answer, record: { provider: cached.provider, cacheHit: true,
        degraded: false, fallbackUsed: false, difficulty, tokens: 0, costUsd: 0,
        latencyMs: Date.now() - started } };
    }
    const primary = difficulty === "hard" ? this.large : this.small;
    const estimate = this.estimate(primary, prompt);
    if (this.budget.exhausted || !this.budget.reserve(estimate)) {
      // Degraded mode: answer honestly, spend nothing, log the event.
      this.degradedCount += 1;
      return { answer: "We are at today's usage limit, so I can only offer a short " +
          "answer right now. Please try again later for a full reply.",
        record: { provider: "none (degraded)", cacheHit: false, degraded: true,
          fallbackUsed: false, difficulty, tokens: 0, costUsd: 0, latencyMs: Date.now() - started } };
    }
    const providers = primary.breakerOpen ? [this.fallback] : [primary, this.fallback];
    let lastError: unknown = null;
    for (const provider of providers) {
      try {
        const result = await provider.call(prompt);
        const costUsd = this.cost(provider, result.tokens);
        // Settle the reservation: keep the estimate already booked,
        // then record only the difference from the real cost.
        this.budget.record(costUsd - estimate);
        const usedFallback = provider !== primary;
        if (usedFallback) this.fallbackCount += 1;
        this.cache.set(prompt, { answer: result.text, provider: provider.name, tokens: result.tokens });
        return { answer: result.text, record: { provider: provider.name, cacheHit: false,
          degraded: false, fallbackUsed: usedFallback, difficulty, tokens: result.tokens,
          costUsd, latencyMs: Date.now() - started } };
      } catch (err) { lastError = err; }
    }
    this.budget.record(-estimate); // both providers failed: release the hold
    throw lastError instanceof Error ? lastError : new Error("All providers failed");
  }
  // One snapshot for the dashboard and the load test. Requests counts
  // every lookup against the cache, so the hit rate here matches the
  // cache counters exactly and cannot drift from them.
  stats(): { requests: number; cacheHitRate: number; fallbacks: number; degraded: number; spentUsd: number } {
    const requests = this.cache.hits + this.cache.misses;
    return {
      requests,
      cacheHitRate: requests === 0 ? 0 : this.cache.hits / requests,
      fallbacks: this.fallbackCount,
      degraded: this.degradedCount,
      spentUsd: this.budget.spentUsd,
    };
  }
}
