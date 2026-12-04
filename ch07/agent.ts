// agent.ts
// A single-agent system that gets its tools from an MCP server (mcp-server.ts)
// instead of hard-coding them. It starts the server as a subprocess, performs
// the MCP handshake, discovers the tools, and runs a task through a small
// agent loop. Write tools need human approval before they run. Tool calls are
// retried with backoff when the transport fails.
//
// Run:  node agent.ts
// Auto-approve writes (for scripts and tests):  APPROVE_WRITES=1 node agent.ts
//
// The model is a scripted stand-in, as in Chapter 6, so this runs offline.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface, type Interface } from "node:readline";

// ---------------------------------------------------------------- MCP client

interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface Pending {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

class McpClient {
  private proc: ChildProcessWithoutNullStreams;
  private rl: Interface;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor(command: string, args: string[]) {
    this.proc = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
    this.rl = createInterface({ input: this.proc.stdout });
    this.rl.on("line", (line) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return; // Not protocol traffic; ignore.
      }
      const id = msg.id as number;
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (msg.error) entry.reject(new Error(JSON.stringify(msg.error)));
      else entry.resolve(msg.result as Record<string, unknown>);
    });
  }

  private request(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(payload);
    });
  }

  private notify(method: string): void {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");
  }

  async connect(): Promise<McpTool[]> {
    await this.request("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "chapter7-agent", version: "1.0.0" },
    });
    this.notify("notifications/initialized");
    const listed = await this.request("tools/list");
    return (listed.tools as McpTool[]) ?? [];
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    const result = await this.request("tools/call", { name, arguments: args });
    const content = result.content as { type: string; text: string }[];
    const text = content?.map((c) => c.text).join(" ") ?? "";
    if (result.isError) throw new Error(text);
    return text;
  }

  close(): void {
    this.proc.stdin.end();
    this.proc.kill();
  }
}

// ---------------------------------------------------------------- retry

async function withRetry<T>(label: string, fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < attempts) {
        const waitMs = 200 * 2 ** (attempt - 1); // 200ms, then 400ms
        console.log(`  ${label} failed (attempt ${attempt}/${attempts}), retrying in ${waitMs}ms: ${String(err)}`);
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------- approval

const autoApprove = process.env.APPROVE_WRITES === "1";

async function askApproval(toolName: string, args: Record<string, unknown>): Promise<boolean> {
  if (autoApprove) {
    console.log(`  [approval] auto-approved ${toolName} (APPROVE_WRITES=1)`);
    return true;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((resolve) => {
    rl.question(`  Approve write tool ${toolName} with args ${JSON.stringify(args)}? [y/N] `, resolve);
  });
  rl.close();
  return answer.trim().toLowerCase() === "y";
}

// Tools that change the world need a human yes. Read-only tools do not.
const WRITE_TOOLS = new Set(["create_ticket"]);

// ---------------------------------------------------------------- agent

async function main(): Promise<void> {
  const client = new McpClient("node", ["mcp-server.ts"]);
  try {
    const discovered = await client.connect();
    console.log("Discovered tools from MCP server:");
    for (const t of discovered) console.log(`  - ${t.name}: ${t.description}`);

    // The task, and the scripted plan a model would produce for it:
    // check the weather for the office trip, then file a ticket about it.
    const plan: { tool: string; args: Record<string, unknown> }[] = [
      { tool: "get_weather", args: { city: "London" } },
      { tool: "create_ticket", args: { title: "Book rain cover for the London office trip", priority: "normal" } },
    ];

    const observations: string[] = [];
    for (const step of plan) {
      if (WRITE_TOOLS.has(step.tool)) {
        const approved = await askApproval(step.tool, step.args);
        if (!approved) {
          observations.push(`${step.tool}: skipped, the human declined.`);
          console.log(`  ${step.tool}: declined by human, skipping.`);
          continue;
        }
      }
      const text = await withRetry(step.tool, () => client.callTool(step.tool, step.args));
      console.log(`  ${step.tool} -> ${text}`);
      observations.push(text);
    }

    console.log(`\nFinal answer: ${observations.join(" ")} A ticket was filed only if you approved it.`);
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error("Agent failed:", err);
  process.exit(1);
});
