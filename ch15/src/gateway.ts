// gateway.ts: a small model gateway you can run. One HTTP endpoint,
// POST /chat. Requests route to the tenant's primary provider, fall back
// to a second provider on error or timeout, and charge a token budget.

import { createServer, IncomingMessage, ServerResponse } from "node:http";

export interface ChatRequest { tenantId: string; prompt: string; }
export interface ChatResult { text: string; inputTokens: number; outputTokens: number; }
export interface Provider {
  name: string;
  complete(req: ChatRequest, signal: AbortSignal): Promise<ChatResult>;
}

// Rough token estimate: about four characters per token. Good enough for
// budgeting demos; a real gateway uses the provider's reported usage.
function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
// A delay that stops waiting as soon as the caller aborts.
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(new Error("aborted")); };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
// Mock provider. If failMarker appears in the prompt it throws, which is
// how the demo forces the fallback path without any network calls.
class MockProvider implements Provider {
  constructor(public name: string, private latencyMs: number, private failMarker: string | null) {}
  async complete(req: ChatRequest, signal: AbortSignal): Promise<ChatResult> {
    await sleep(this.latencyMs, signal);
    if (this.failMarker && req.prompt.includes(this.failMarker)) {
      throw new Error(this.name + ": simulated provider failure");
    }
    const text = "[" + this.name + "] Answer to: " + req.prompt;
    return { text, inputTokens: estimateTokens(req.prompt), outputTokens: estimateTokens(text) };
  }
}
const fastProvider = new MockProvider("mock-fast", 120, null);
const flakyProvider = new MockProvider("mock-flaky", 150, "FORCE_FAIL");

interface TenantConfig {
  primary: Provider;
  fallback: Provider;
  monthlyBudgetTokens: number;
  usedTokens: number; // month to date, seeded for the demo
}
const tenants = new Map<string, TenantConfig>([
  ["acme", { primary: flakyProvider, fallback: fastProvider, monthlyBudgetTokens: 1000000, usedTokens: 0 }],
  ["globex", { primary: fastProvider, fallback: flakyProvider, monthlyBudgetTokens: 250000, usedTokens: 0 }],
  ["pilot", { primary: fastProvider, fallback: flakyProvider, monthlyBudgetTokens: 500, usedTokens: 500 }],
]);
const REQUEST_TIMEOUT_MS = 800;

function logLine(record: Record<string, unknown>): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...record }));
}
function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
// Try one provider with a hard timeout: resolves with the result, or
// rejects on provider error, abort, or timeout.
async function callWithTimeout(provider: Provider, req: ChatRequest): Promise<ChatResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await provider.complete(req, controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
async function handleChat(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const started = Date.now();
  let body: ChatRequest;
  try {
    body = JSON.parse(await readBody(req)) as ChatRequest;
  } catch {
    sendJson(res, 400, { error: "request body must be JSON" });
    return;
  }
  if (!body.tenantId || !body.prompt) {
    sendJson(res, 400, { error: "tenantId and prompt are required" });
    return;
  }
  const tenant = tenants.get(body.tenantId);
  if (!tenant) {
    sendJson(res, 404, { error: "unknown tenant: " + body.tenantId });
    return;
  }
  if (tenant.usedTokens >= tenant.monthlyBudgetTokens) {
    logLine({ tenantId: body.tenantId, status: "rejected_budget", usedTokens: tenant.usedTokens });
    sendJson(res, 429, { error: "monthly token budget exhausted for tenant " + body.tenantId });
    return;
  }
  let result: ChatResult;
  let providerUsed = tenant.primary.name;
  let fallbackUsed = false;
  try {
    result = await callWithTimeout(tenant.primary, body);
  } catch {
    fallbackUsed = true;
    providerUsed = tenant.fallback.name;
    try {
      result = await callWithTimeout(tenant.fallback, body);
    } catch (fallbackError) {
      logLine({ tenantId: body.tenantId, status: "failed", error: String(fallbackError) });
      sendJson(res, 502, { error: "both providers failed" });
      return;
    }
  }
  const totalTokens = result.inputTokens + result.outputTokens;
  tenant.usedTokens += totalTokens;
  logLine({
    tenantId: body.tenantId, provider: providerUsed, fallbackUsed,
    latencyMs: Date.now() - started, inputTokens: result.inputTokens,
    outputTokens: result.outputTokens, usedTokens: tenant.usedTokens, status: "ok",
  });
  sendJson(res, 200, {
    text: result.text, provider: providerUsed, fallbackUsed,
    tokensUsed: totalTokens, tenantTokensMonthToDate: tenant.usedTokens,
  });
}
export function startGateway(port: number) {
  const server = createServer((req, res) => {
    if (req.method === "POST" && req.url === "/chat") {
      void handleChat(req, res);
    } else if (req.method === "GET" && req.url === "/health") {
      sendJson(res, 200, { status: "ok" });
    } else {
      sendJson(res, 404, { error: "not found" });
    }
  });
  server.listen(port);
  return server;
}
if (require.main === module) {
  const port = Number(process.env.PORT ?? 8787);
  startGateway(port);
  console.log("model gateway listening on port " + port);
}
