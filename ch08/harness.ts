// harness.ts
// A complete agent harness: everything around the model that makes an agent
// safe to run. Context assembly on every step, a tool registry with JSON
// Schema validation, timeouts, retries for transient failures, an approval
// gate for write tools, session state, budgets, and a trace of every event.
//
// The model is a scripted stand-in (same approach as Chapters 6 and 7) so the
// program runs offline. Replace ScriptedModel with a real model client and
// the harness does not change.
//
// Run:  node harness.ts

import { appendFileSync } from "node:fs";

// ---------------------------------------------------------------- types

interface ToolSpec {
  name: string;
  description: string;
  // A small JSON Schema: type "object", properties, required.
  parameters: {
    type: "object";
    properties: Record<string, { type: string; enum?: string[] }>;
    required: string[];
  };
  write: boolean; // true when the tool changes state in the world
  timeoutMs: number;
  run: (args: Record<string, unknown>) => Promise<string>;
}

type ModelDecision =
  | { kind: "tool"; name: string; args: Record<string, unknown> }
  | { kind: "final"; text: string };

interface TraceEvent {
  at: string;
  sessionId: string;
  type: "step" | "tool_call" | "tool_result" | "validation_error" | "approval" | "retry" | "finish";
  detail: string;
}

// ---------------------------------------------------------------- validation

// A deliberately small JSON Schema validator. It covers the subset agent
// tools actually use: required fields, primitive types, enums. Production
// systems use a full validator such as Ajv; the contract is the same.
function validateArgs(spec: ToolSpec, args: Record<string, unknown>): string | null {
  for (const field of spec.parameters.required) {
    if (args[field] === undefined || args[field] === null || args[field] === "") {
      return `missing required argument "${field}"`;
    }
  }
  for (const [field, rule] of Object.entries(spec.parameters.properties)) {
    const value = args[field];
    if (value === undefined) continue;
    if (rule.type === "string" && typeof value !== "string") return `argument "${field}" must be a string`;
    if (rule.type === "number" && typeof value !== "number") return `argument "${field}" must be a number`;
    if (rule.enum && !rule.enum.includes(String(value))) {
      return `argument "${field}" must be one of: ${rule.enum.join(", ")}`;
    }
  }
  return null;
}

// ---------------------------------------------------------------- context

interface Session {
  id: string;
  userId: string;
  summary: string; // compressed record of older turns
  turns: { role: string; content: string }[];
}

// Context assembly: the harness, not the model, decides what goes into each
// prompt. Order matters: stable instructions first, then the session summary,
// then recent turns, then the fresh tool results.
function assembleContext(session: Session, tools: ToolSpec[]): string {
  const toolList = tools.map((t) => `- ${t.name}: ${t.description}`).join("\n");
  const recent = session.turns.slice(-6).map((t) => `${t.role}: ${t.content}`).join("\n");
  return [
    "SYSTEM: You are a support agent for an office furniture store.",
    "Refund policy: refunds up to $100 are routine. Anything above $100 needs human approval.",
    `TOOLS:\n${toolList}`,
    `SESSION SUMMARY: ${session.summary || "(new session)"}`,
    `RECENT TURNS:\n${recent || "(none)"}`,
  ].join("\n\n");
}

// ---------------------------------------------------------------- model

// Scripted stand-in. It plays a realistic sequence, including one mistake the
// harness must catch: it first asks for a refund with a missing amount, gets
// the validation error back as an observation, and corrects itself.
class ScriptedModel {
  private calls = 0;
  decide(_context: string, lastObservation: string): ModelDecision {
    this.calls++;
    if (this.calls === 1) {
      return { kind: "tool", name: "lookup_order", args: { orderId: "1002" } };
    }
    if (this.calls === 2) {
      // Deliberate mistake: amount missing. The harness must reject this
      // before the tool runs and hand the error back as an observation.
      return { kind: "tool", name: "issue_refund", args: { orderId: "1002" } };
    }
    if (this.calls === 3 && lastObservation.includes("validation")) {
      return { kind: "tool", name: "issue_refund", args: { orderId: "1002", amount: 289 } };
    }
    return {
      kind: "final",
      text: "Order 1002 is an office chair, still processing. A refund of $289 was requested and is waiting for human approval, because it is above the $100 routine limit.",
    };
  }
}

// ---------------------------------------------------------------- harness

interface HarnessOptions {
  maxSteps: number;
  approve: (tool: ToolSpec, args: Record<string, unknown>) => Promise<boolean>;
  traceFile: string;
}

class Harness {
  private tools = new Map<string, ToolSpec>();
  private options: HarnessOptions;
  private trace: TraceEvent[] = [];

  constructor(options: HarnessOptions) {
    this.options = options;
  }

  register(tool: ToolSpec): void {
    this.tools.set(tool.name, tool);
  }

  private log(sessionId: string, type: TraceEvent["type"], detail: string): void {
    const event: TraceEvent = { at: new Date().toISOString(), sessionId, type, detail };
    this.trace.push(event);
    appendFileSync(this.options.traceFile, JSON.stringify(event) + "\n");
    console.log(`  [${type}] ${detail}`);
  }

  private async runTool(session: Session, spec: ToolSpec, args: Record<string, unknown>): Promise<string> {
    // Timeout: a hung tool must not hang the agent.
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`timed out after ${spec.timeoutMs}ms`)), spec.timeoutMs),
    );
    return Promise.race([spec.run(args), timeout]);
  }

  private async callWithRetry(session: Session, spec: ToolSpec, args: Record<string, unknown>): Promise<string> {
    let lastError = "";
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await this.runTool(session, spec, args);
      } catch (err) {
        lastError = String(err);
        const transient = lastError.includes("timed out") || lastError.includes("ECONNRESET") || lastError.includes("503");
        if (!transient || attempt === 3) throw err;
        this.log(session.id, "retry", `${spec.name} attempt ${attempt} failed transiently (${lastError}); retrying`);
        await new Promise((r) => setTimeout(r, 150 * attempt));
      }
    }
    throw new Error(lastError);
  }

  async run(session: Session, userText: string): Promise<string> {
    const model = new ScriptedModel();
    session.turns.push({ role: "user", content: userText });
    let lastObservation = "";

    for (let step = 1; step <= this.options.maxSteps; step++) {
      const context = assembleContext(session, [...this.tools.values()]);
      const decision = model.decide(context, lastObservation);
      this.log(session.id, "step", `step ${step}: model decided ${decision.kind === "final" ? "final answer" : "tool " + decision.name}`);

      if (decision.kind === "final") {
        session.turns.push({ role: "assistant", content: decision.text });
        this.log(session.id, "finish", `done in ${step} steps`);
        return decision.text;
      }

      const spec = this.tools.get(decision.name);
      if (!spec) {
        lastObservation = `Error: unknown tool ${decision.name}.`;
        session.turns.push({ role: "tool", content: lastObservation });
        continue;
      }

      // Gate 1: schema validation, before anything runs.
      const problem = validateArgs(spec, decision.args);
      if (problem) {
        lastObservation = `validation error: ${problem}. Fix the arguments and try again.`;
        this.log(session.id, "validation_error", `${spec.name}: ${problem}`);
        session.turns.push({ role: "tool", content: lastObservation });
        continue;
      }

      // Gate 2: human approval for write tools.
      if (spec.write) {
        const approved = await this.options.approve(spec, decision.args);
        this.log(session.id, "approval", `${spec.name} ${approved ? "approved" : "declined"} by policy`);
        if (!approved) {
          lastObservation = `${spec.name} was not approved, so it did not run. Tell the user it is waiting for approval.`;
          session.turns.push({ role: "tool", content: lastObservation });
          continue;
        }
      }

      // Execute, with timeout and retry handled inside callWithRetry.
      this.log(session.id, "tool_call", `${spec.name}(${JSON.stringify(decision.args)})`);
      try {
        lastObservation = await this.callWithRetry(session, spec, decision.args);
      } catch (err) {
        lastObservation = `Error: ${spec.name} failed after retries: ${String(err)}`;
      }
      this.log(session.id, "tool_result", lastObservation);
      session.turns.push({ role: "tool", content: lastObservation });
    }
    return "The agent reached its step budget and stopped. No further action was taken.";
  }
}

// ---------------------------------------------------------------- tools

let flakyCalls = 0;

function buildHarness(): Harness {
  const harness = new Harness({
    maxSteps: 8,
    traceFile: "trace.jsonl",
    // Demo approval policy: routine refunds pass, large ones wait. In
    // production this function shows a human an approval card instead.
    approve: async (tool, args) => {
      if (tool.name === "issue_refund") return Number(args.amount ?? 0) <= 100;
      return true;
    },
  });

  harness.register({
    name: "lookup_order",
    description: "Look up an order by id. Read-only.",
    parameters: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
    write: false,
    timeoutMs: 2000,
    run: async (args) => {
      // Flaky on purpose, once: the first call times out so the retry path
      // is exercised. Real tools do this without being asked.
      flakyCalls++;
      if (flakyCalls === 1) await new Promise((r) => setTimeout(r, 3000));
      if (String(args.orderId) === "1002") return "Order 1002: office chair, status processing, total $289.";
      return `No order found with id ${String(args.orderId)}.`;
    },
  });

  harness.register({
    name: "issue_refund",
    description: "Issue a refund for an order. This is a write and moves money.",
    parameters: {
      type: "object",
      properties: { orderId: { type: "string" }, amount: { type: "number" } },
      required: ["orderId", "amount"],
    },
    write: true,
    timeoutMs: 2000,
    run: async (args) => `Refund of $${Number(args.amount)} issued for order ${String(args.orderId)}.`,
  });

  return harness;
}

// ---------------------------------------------------------------- main

async function main(): Promise<void> {
  const session: Session = {
    id: "sess-2026-12-03-001",
    userId: "customer-4471",
    summary: "Customer asked about delivery times yesterday; told standard shipping is 3 to 5 days.",
    turns: [],
  };
  const harness = buildHarness();
  console.log("User: I want a refund for order 1002, the chair has not arrived.");
  const answer = await harness.run(session, "I want a refund for order 1002, the chair has not arrived.");
  console.log(`\nAgent: ${answer}`);
  console.log("\nFull trace written to trace.jsonl");
}

main().catch((err) => {
  console.error("Harness failed:", err);
  process.exit(1);
});
