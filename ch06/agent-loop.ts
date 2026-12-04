// agent-loop.ts
// A complete agent loop with tools, short-term memory and long-term memory.
// The model is a small scripted stand-in so the program runs offline with no
// API key. In production the ScriptedModel is replaced by one API call to a
// language model. Everything around it (the loop, the tools, the memory, the
// stop conditions) stays exactly the same.
//
// Run:  node agent-loop.ts

import { readFileSync, writeFileSync, existsSync } from "node:fs";

// ---------------------------------------------------------------- types

type Role = "system" | "user" | "assistant" | "tool";

interface Message {
  role: Role;
  content: string;
  toolName?: string; // set on role "tool" messages
}

interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

// A model either asks to call a tool or gives a final answer. Nothing else.
type ModelDecision =
  | { kind: "tool"; call: ToolCall }
  | { kind: "final"; text: string };

interface Tool {
  name: string;
  description: string;
  run: (args: Record<string, unknown>) => string;
}

// ---------------------------------------------------------------- tools

const ORDERS: Record<string, { item: string; status: string; total: number }> = {
  "1001": { item: "standing desk", status: "shipped, arrives Thursday", total: 449 },
  "1002": { item: "office chair", status: "processing, ships in 2 days", total: 289 },
};

const tools: Tool[] = [
  {
    name: "lookup_order",
    description: "Look up an order by its numeric id. Returns item, status, total.",
    run: (args) => {
      const id = String(args.orderId ?? "");
      const order = ORDERS[id];
      if (!order) return `Error: no order with id ${id}. Tell the user and ask them to check the number.`;
      return `Order ${id}: ${order.item}, status: ${order.status}, total $${order.total}.`;
    },
  },
  {
    name: "calculator",
    description: "Evaluate a basic arithmetic expression like '449 * 0.9'.",
    run: (args) => {
      const expr = String(args.expression ?? "");
      // Only digits, spaces, parentheses and + - * / % are allowed through.
      if (!/^[0-9+\-*/(). %]+$/.test(expr)) return "Error: expression contains characters that are not allowed.";
      const value = Function(`"use strict"; return (${expr});`)() as number;
      if (typeof value !== "number" || !Number.isFinite(value)) return "Error: expression did not produce a number.";
      return `${expr} = ${Math.round(value * 100) / 100}`;
    },
  },
];

// ---------------------------------------------------------------- memory

// Short-term memory: the messages of this one conversation, trimmed to a
// budget so the context window never overflows silently.
class ShortTermMemory {
  private messages: Message[] = [];
  private maxChars: number;
  constructor(maxChars = 6000) {
    this.maxChars = maxChars;
  }

  add(message: Message): void {
    this.messages.push(message);
    // Drop the oldest non-system messages first when over budget.
    let size = this.messages.reduce((n, m) => n + m.content.length, 0);
    while (size > this.maxChars && this.messages.length > 2) {
      const idx = this.messages.findIndex((m) => m.role !== "system");
      if (idx === -1) break;
      size -= this.messages[idx].content.length;
      this.messages.splice(idx, 1);
    }
  }

  all(): Message[] {
    return [...this.messages];
  }
}

// Long-term memory: facts that survive across conversations, stored in a
// plain JSON file. Deliberately boring. Boring is what you want here.
class LongTermMemory {
  private file: string;
  constructor(file = "memory.json") {
    this.file = file;
  }

  private read(): Record<string, string> {
    if (!existsSync(this.file)) return {};
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as Record<string, string>;
    } catch {
      return {};
    }
  }

  get(key: string): string | undefined {
    return this.read()[key];
  }

  set(key: string, value: string): void {
    const data = this.read();
    data[key] = value;
    writeFileSync(this.file, JSON.stringify(data, null, 2));
  }

  summary(): string {
    const entries = Object.entries(this.read());
    if (entries.length === 0) return "No stored facts about this user yet.";
    return "Stored facts: " + entries.map(([k, v]) => `${k} = ${v}`).join("; ") + ".";
  }
}

// ---------------------------------------------------------------- model

// Scripted stand-in for a language model. It reads the conversation and
// decides the next step with simple rules, the same shape of decision a real
// model returns: call a tool, or answer.
class ScriptedModel {
  decide(messages: Message[]): ModelDecision {
    // Work on the current task only: everything since the last user message.
    // A real model sees the whole conversation and weighs it; this stand-in
    // keeps its rules simple by looking at the current turn.
    let start = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") { start = i; break; }
    }
    const turn = messages.slice(start);
    const lastUser = turn[0]?.content ?? "";
    const toolResults = turn.filter((m) => m.role === "tool");

    // Remember a stated preference. This is the write path into long-term memory.
    const pref = lastUser.match(/remember that I prefer (.+)\./i);
    if (pref && !toolResults.some((m) => m.content.includes("Preference saved"))) {
      return { kind: "tool", call: { name: "remember_preference", args: { value: pref[1] } } };
    }

    const orderMatch = lastUser.match(/order\s*#?(\d{3,})/i);
    if (orderMatch && !toolResults.some((m) => m.content.includes(`Order ${orderMatch[1]}`))) {
      return { kind: "tool", call: { name: "lookup_order", args: { orderId: orderMatch[1] } } };
    }

    const discount = lastUser.match(/(\d+)\s*%\s*off/i);
    const orderResult = toolResults.find((m) => m.content.includes("total $"));
    if (discount && orderResult) {
      const total = Number(orderResult.content.match(/total \$(\d+)/)?.[1] ?? 0);
      const alreadyCalculated = toolResults.some((m) => m.content.includes(" = "));
      if (total > 0 && !alreadyCalculated) {
        const keep = 1 - Number(discount[1]) / 100;
        return { kind: "tool", call: { name: "calculator", args: { expression: `${total} * ${keep}` } } };
      }
    }

    // Nothing left to fetch: compose the final answer from what we observed.
    if (toolResults.length > 0) {
      const facts = toolResults.map((m) => m.content).join(" ");
      return { kind: "final", text: `Here is what I found. ${facts}` };
    }
    return { kind: "final", text: "I can look up orders and do arithmetic. Tell me an order number to start." };
  }
}

// ---------------------------------------------------------------- the loop

interface AgentResult {
  answer: string;
  steps: number;
  stoppedBecause: "final answer" | "step budget" | "repeated tool call";
}

class Agent {
  private model: ScriptedModel;
  private toolList: Tool[];
  private memory: ShortTermMemory;
  private maxSteps: number;
  constructor(model: ScriptedModel, toolList: Tool[], memory: ShortTermMemory, maxSteps = 8) {
    this.model = model;
    this.toolList = toolList;
    this.memory = memory;
    this.maxSteps = maxSteps;
  }

  run(userText: string): AgentResult {
    this.memory.add({ role: "user", content: userText });
    const seenCalls = new Set<string>();

    for (let step = 1; step <= this.maxSteps; step++) {
      const decision = this.model.decide(this.memory.all());

      if (decision.kind === "final") {
        this.memory.add({ role: "assistant", content: decision.text });
        return { answer: decision.text, steps: step, stoppedBecause: "final answer" };
      }

      // Loop guard: the same call with the same args twice means the agent
      // is stuck. Stop instead of burning budget.
      const signature = decision.call.name + JSON.stringify(decision.call.args);
      if (seenCalls.has(signature)) {
        const text = "I got stuck repeating the same step, so I stopped. Here is what I had found so far.";
        return { answer: text, steps: step, stoppedBecause: "repeated tool call" };
      }
      seenCalls.add(signature);

      const tool = this.toolList.find((t) => t.name === decision.call.name);
      let observation: string;
      if (!tool) {
        observation = `Error: tool ${decision.call.name} does not exist.`;
      } else {
        try {
          observation = tool.run(decision.call.args);
        } catch (err) {
          // A tool failure becomes an observation, not a crash. The model
          // gets to see the error and choose a different path.
          observation = `Error: tool ${tool.name} failed with ${String(err)}.`;
        }
      }
      console.log(`  step ${step}: ${decision.call.name}(${JSON.stringify(decision.call.args)}) -> ${observation}`);
      this.memory.add({ role: "assistant", content: `Calling ${decision.call.name}` });
      this.memory.add({ role: "tool", toolName: decision.call.name, content: observation });
    }
    return { answer: "I reached my step budget and stopped.", steps: this.maxSteps, stoppedBecause: "step budget" };
  }
}

// ---------------------------------------------------------------- main

function main(): void {
  const longTerm = new LongTermMemory();
  const memory = new ShortTermMemory();
  memory.add({
    role: "system",
    content: "You are a support agent for an office furniture store. " + longTerm.summary(),
  });

  // The remember_preference tool writes into long-term memory.
  const allTools: Tool[] = [
    ...tools,
    {
      name: "remember_preference",
      description: "Save a user preference to long-term memory.",
      run: (args) => {
        longTerm.set("contact preference", String(args.value ?? ""));
        return "Preference saved to long-term memory.";
      },
    },
  ];

  const agent = new Agent(new ScriptedModel(), allTools, memory, 8);

  const tasks = [
    "Where is my order 1001?",
    "Please remember that I prefer email updates.",
    "What is the price of order 1002 with 10% off?",
  ];
  for (const task of tasks) {
    console.log(`\nUser: ${task}`);
    const result = agent.run(task);
    console.log(`Agent (${result.stoppedBecause}, ${result.steps} steps): ${result.answer}`);
  }
}

main();
