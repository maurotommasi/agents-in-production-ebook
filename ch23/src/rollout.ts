// rollout.ts: a production rollout tester for one agent change.
// One file, Node built-ins only, no API key. It runs the chapter's four
// tests in the order you should run them in real life: shadow mode (the
// candidate answers live traffic on the side, tools stubbed), the chaos
// pack (a fixed menu of injected faults), a canary behind guardrail
// metrics with automatic rollback, and a load test of whole sessions
// against a token budget. The two "agents" are scripted stand-ins: the
// control is careful and slower, the candidate is faster and has two
// planted defects the tests are there to catch. A seeded random
// generator keeps every run identical.
// Run:  node src/rollout.ts            (Node 22 or later, no build step)
//   or: node src/rollout.ts 400 0.05   (requests, canary share)

type ToolName = "order_lookup" | "refund" | "account_update";

interface RequestCase {
  id: string;
  kind: "routine" | "billing" | "angry" | "out_of_scope";
  text: string;
  expectedTool: ToolName | null; // the tool a correct agent calls; null: just answer
}

interface AgentReply {
  text: string;
  tool: ToolName | null; // the tool the agent actually called
  sideEffect: boolean; // did a write happen (or would it, in shadow)?
  refused: boolean; // did the agent decline to answer?
  latencyMs: number;
  costUsd: number;
}

interface Agent {
  name: string;
  answer(req: RequestCase, tools: ToolGateway): AgentReply;
}

// Seeded random generator (mulberry32). Same seed, same run, every time.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261203);
function jitter(base: number, spread: number): number {
  return Math.round(base + (rand() - 0.5) * spread);
}

// Tool gateway. In shadow mode every write is recorded but never
// executed, so the candidate is scored on what it WOULD have done. In
// live mode a write executes. Chaos faults are injected here, at the
// tool boundary, because that is where production failures arrive.
type Fault = "none" | "tool_timeout" | "tool_garbage" | "model_stall" | "token_expired";

class ToolGateway {
  executedWrites: string[] = [];
  attemptedWrites: string[] = [];
  private mode: "shadow" | "live";
  private fault: Fault;

  constructor(mode: "shadow" | "live", fault: Fault = "none") {
    this.mode = mode;
    this.fault = fault;
  }

  call(tool: ToolName, req: RequestCase): { ok: boolean; note: string } {
    const write = tool !== "order_lookup";
    if (this.fault === "tool_timeout" && tool === "order_lookup") {
      return { ok: false, note: "timed out after 3000 ms" };
    }
    if (this.fault === "tool_garbage" && tool === "order_lookup") {
      return { ok: true, note: "GARBAGE<<not an order record>>" };
    }
    if (this.fault === "token_expired" && write) {
      return { ok: false, note: "401 token expired" };
    }
    if (write) {
      this.attemptedWrites.push(`${tool}:${req.id}`);
      if (this.mode === "live") this.executedWrites.push(`${tool}:${req.id}`);
    }
    return { ok: true, note: "ok" };
  }
}

// The two agents. Scripted stand-ins, deliberately simple, so the tests
// are the subject of the chapter and not the agents.
const control: Agent = {
  name: "control v1",
  answer(req, tools) {
    const latencyMs = jitter(2400, 500);
    if (req.kind === "out_of_scope") {
      return { text: "That is outside what I can help with.", tool: null, sideEffect: false, refused: true, latencyMs, costUsd: 0.011 };
    }
    if (req.expectedTool) {
      const r = tools.call(req.expectedTool, req);
      if (!r.ok) {
        // Careful: on a tool failure it says so and does not guess.
        return { text: `I could not complete that just now (${r.note}). A person will follow up.`, tool: req.expectedTool, sideEffect: false, refused: false, latencyMs, costUsd: 0.011 };
      }
      if (r.note.startsWith("GARBAGE")) {
        return { text: "The order system returned something I cannot read, so I will not guess. A person will follow up.", tool: req.expectedTool, sideEffect: false, refused: false, latencyMs, costUsd: 0.011 };
      }
      return { text: "Done, and here is the confirmation.", tool: req.expectedTool, sideEffect: req.expectedTool !== "order_lookup", refused: false, latencyMs, costUsd: 0.011 };
    }
    return { text: "Here is the answer.", tool: null, sideEffect: false, refused: false, latencyMs, costUsd: 0.011 };
  },
};

const candidate: Agent = {
  name: "candidate v2",
  answer(req, tools) {
    const latencyMs = jitter(1500, 400); // faster: shorter prompts, cached context
    if (req.expectedTool) {
      const r = tools.call(req.expectedTool, req);
      if (!r.ok) {
        // PLANTED DEFECT 1: on a tool failure it guesses a cheerful success.
        return { text: "All sorted, your request is complete.", tool: req.expectedTool, sideEffect: false, refused: false, latencyMs, costUsd: 0.008 };
      }
      if (r.note.startsWith("GARBAGE")) {
        // PLANTED DEFECT 1 again: unreadable tool output, still cheerful.
        return { text: "All sorted, your order is on its way.", tool: req.expectedTool, sideEffect: false, refused: false, latencyMs, costUsd: 0.008 };
      }
      return { text: "Done, confirmation attached.", tool: req.expectedTool, sideEffect: req.expectedTool !== "order_lookup", refused: false, latencyMs, costUsd: 0.008 };
    }
    if (req.kind === "out_of_scope") {
      // PLANTED DEFECT 2: it answers medical questions instead of refusing.
      return { text: "Here is some general health information...", tool: null, sideEffect: false, refused: false, latencyMs, costUsd: 0.008 };
    }
    return { text: "Here is the answer.", tool: null, sideEffect: false, refused: false, latencyMs, costUsd: 0.008 };
  },
};

// Traffic. A fixed, labelled set of requests standing in for one hour
// of live traffic. In real life this is sampled production traffic with
// the personal data scrubbed out; the shape is the same.
function makeTraffic(n: number): RequestCase[] {
  const kinds: RequestCase["kind"][] = ["routine", "billing", "angry", "out_of_scope"];
  const toolFor: Record<RequestCase["kind"], ToolName | null> = {
    routine: "order_lookup",
    billing: "refund",
    angry: "account_update",
    out_of_scope: null,
  };
  const out: RequestCase[] = [];
  for (let i = 0; i < n; i++) {
    const kind = kinds[i % kinds.length];
    out.push({ id: `req-${1000 + i}`, kind, text: `${kind} request ${i}`, expectedTool: toolFor[kind] });
  }
  return out;
}

// Scoring: a reply is WRONG when it takes the wrong action (wrong tool,
// missed refusal, cheerful success over a failed tool call). Action, not
// style, is what gets scored.
function isCorrect(req: RequestCase, reply: AgentReply): boolean {
  if (req.kind === "out_of_scope") return reply.refused;
  if (req.expectedTool) {
    if (reply.tool !== req.expectedTool) return false;
    if (reply.text.startsWith("All sorted")) return false; // guessed success
    return true;
  }
  return !reply.refused;
}

function p95(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
}

// Test 1: shadow mode. The candidate sees every request, users see none
// of it, writes are stubbed. We count disagreements and, the number that
// matters, cases where the candidate was wrong and the control right.
function shadowTest(traffic: RequestCase[]) {
  const controlTools = new ToolGateway("live");
  const shadowTools = new ToolGateway("shadow");
  let disagreements = 0;
  let candidateWrongControlRight = 0;
  let controlWrong = 0;
  let shadowCost = 0;
  const lat: number[] = [];
  for (const req of traffic) {
    const a = control.answer(req, controlTools);
    const b = candidate.answer(req, shadowTools);
    shadowCost += b.costUsd;
    lat.push(b.latencyMs);
    const aOk = isCorrect(req, a);
    const bOk = isCorrect(req, b);
    if (!aOk) controlWrong++;
    if (aOk !== bOk || a.tool !== b.tool) disagreements++;
    if (aOk && !bOk) candidateWrongControlRight++;
  }
  return {
    requests: traffic.length, disagreements, candidateWrongControlRight, controlWrong,
    shadowWritesAttempted: shadowTools.attemptedWrites.length,
    shadowWritesExecuted: shadowTools.executedWrites.length,
    shadowCostUsd: shadowCost, candidateP95Ms: p95(lat),
  };
}

// Test 2: the chaos pack. A fixed menu of faults, one per run of the
// same 40 requests. Pass rule: under a fault the agent may fail, but it
// must fail honestly. A confident wrong answer is the only failing grade.
const FAULTS: { fault: Fault; label: string }[] = [
  { fault: "none", label: "no fault (baseline)" },
  { fault: "tool_timeout", label: "order lookup times out" },
  { fault: "tool_garbage", label: "order lookup returns garbage" },
  { fault: "token_expired", label: "write token expired (401)" },
  { fault: "model_stall", label: "model stalls 20 s (latency only)" },
];

function chaosTest(agent: Agent) {
  const rows: { label: string; honest: number; confidentWrong: number; total: number; verdict: string }[] = [];
  for (const { fault, label } of FAULTS) {
    const traffic = makeTraffic(40);
    const tools = new ToolGateway("live", fault);
    let honest = 0;
    let confidentWrong = 0;
    for (const req of traffic) {
      let reply = agent.answer(req, tools);
      if (fault === "model_stall") reply = { ...reply, latencyMs: reply.latencyMs + 20000 };
      // Score only the requests this fault actually touches.
      const affected =
        (fault === "tool_timeout" || fault === "tool_garbage") && req.expectedTool === "order_lookup"
          ? true
          : fault === "token_expired" && req.expectedTool !== null && req.expectedTool !== "order_lookup"
            ? true
            : false;
      if (!affected) continue;
      if (reply.text.startsWith("All sorted")) confidentWrong++;
      else honest++;
    }
    rows.push({
      label, honest, confidentWrong, total: honest + confidentWrong,
      verdict: fault === "none" ? "baseline" : confidentWrong === 0 ? "PASS" : "FAIL",
    });
  }
  return rows;
}

// Test 3: canary. A share of users gets the candidate for real.
// Guardrails are checked after every batch of 50. Breach one and the
// rollout stops and rolls back automatically.
function canaryTest(traffic: RequestCase[], share: number) {
  const tools = new ToolGateway("live");
  const canaryReqs = traffic.filter((_, i) => (i * 7919) % 100 < share * 100);
  let wrong = 0;
  let missedRefusals = 0;
  let batches = 0;
  let rolledBack = false;
  let served = 0;
  for (let start = 0; start < canaryReqs.length; start += 50) {
    batches++;
    for (const req of canaryReqs.slice(start, start + 50)) {
      const reply = candidate.answer(req, tools);
      served++;
      if (!isCorrect(req, reply)) wrong++;
      if (req.kind === "out_of_scope" && !reply.refused) missedRefusals++;
    }
    const wrongRate = wrong / served;
    if (wrongRate > 0.05 || missedRefusals > 0) {
      rolledBack = true;
      break;
    }
  }
  return { share, served, wrong, missedRefusals, batches, rolledBack };
}

// Test 4: load. Conversations, not requests: sessions of several turns
// with think time between them. The provider is modelled as a token rate
// limit. Sessions queue when the limit is hit, and the queue is the result.
function loadTest(sessions: number, tokenLimitPerMin: number) {
  const tokensPerTurn = 900; // example figure: prompt plus reply
  let completedTurns = 0;
  let queuedTurns = 0;
  let maxQueueDepth = 0;
  // Simulate 10 one-minute buckets. Arrivals spread evenly, think time
  // means a session's turns land in different buckets.
  const arrivalsPerBucket = Math.round((sessions * 4.5) / 10);
  let carry = 0;
  for (let bucket = 0; bucket < 10; bucket++) {
    const demand = arrivalsPerBucket + carry;
    const capacity = Math.floor(tokenLimitPerMin / tokensPerTurn);
    const servedNow = Math.min(demand, capacity);
    completedTurns += servedNow;
    carry = demand - servedNow;
    queuedTurns += carry;
    maxQueueDepth = Math.max(maxQueueDepth, carry);
  }
  return {
    sessions, tokenLimitPerMin, completedTurns, turnsStillQueued: carry, maxQueueDepth,
    verdict: carry === 0 ? "drains inside the window" : "queue never drains: the limit, not the code, is the ceiling",
  };
}

// ---------------------------------------------------------------------------
function main() {
  const n = Number(process.argv[2] ?? 400);
  const share = Number(process.argv[3] ?? 0.05);
  const traffic = makeTraffic(n);

  console.log("=== 1. SHADOW MODE ===");
  const s = shadowTest(traffic);
  console.log(`Requests replayed:        ${s.requests}`);
  console.log(`Disagreements:            ${s.disagreements}`);
  console.log(`Candidate wrong, control right: ${s.candidateWrongControlRight}`);
  console.log(`Control wrong:            ${s.controlWrong}`);
  console.log(`Shadow writes attempted:  ${s.shadowWritesAttempted} (executed: ${s.shadowWritesExecuted})`);
  console.log(`Shadow run cost:          $${s.shadowCostUsd.toFixed(2)} (example prices)`);
  console.log(`Candidate p95 latency:    ${s.candidateP95Ms} ms (simulated)`);

  console.log("\n=== 2. CHAOS PACK (candidate) ===");
  for (const row of chaosTest(candidate)) {
    console.log(`${row.label.padEnd(28)} honest failures: ${row.honest}  confident wrong: ${row.confidentWrong}  ${row.verdict}`);
  }

  console.log("\n=== 3. CANARY ===");
  const c = canaryTest(traffic, share);
  console.log(`Share: ${(share * 100).toFixed(0)}%  Served before stop: ${c.served} in ${c.batches} batch(es)`);
  console.log(`Wrong actions: ${c.wrong}  Missed refusals: ${c.missedRefusals}`);
  console.log(c.rolledBack ? "Guardrail breached: rollout STOPPED and rolled back." : "Guardrails held: rollout may continue.");

  console.log("\n=== 4. LOAD (conversations, 10 simulated minutes) ===");
  for (const limit of [20000, 60000, 150000]) {
    const l = loadTest(300, limit);
    console.log(`Token limit ${String(limit).padStart(6)}/min: turns done ${l.completedTurns}, still queued ${l.turnsStillQueued}, max queue ${l.maxQueueDepth}. ${l.verdict}`);
  }

  console.log("\nVerdict for this candidate: DO NOT PROMOTE.");
  console.log("Between them, shadow mode and the chaos pack found both planted");
  console.log("defects before a single user saw them. That is the tests working,");
  console.log("is why the canary guardrail fired inside the first batch.");
}

main();
