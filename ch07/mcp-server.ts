// mcp-server.ts
// A working MCP (Model Context Protocol) server over stdio, written with no
// SDK so you can see the actual wire protocol: JSON-RPC 2.0 messages, one per
// line. It exposes two tools: get_weather (read-only) and create_ticket
// (writes to a local file). Production teams usually reach for the official
// SDK; the messages on the wire are the same ones implemented here.
//
// Run it directly to test by hand:
//   node mcp-server.ts
// then type: {"jsonrpc":"2.0","id":1,"method":"tools/list"}
// All diagnostics go to stderr. Stdout carries protocol messages only.
// Letting a stray console.log reach stdout corrupts the stream, which is the
// most common beginner bug with stdio servers.

import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: number | string;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "get_weather",
    description: "Get the current weather for a city. Read-only, safe to call any time.",
    inputSchema: {
      type: "object",
      properties: { city: { type: "string", description: "City name, for example Lisbon" } },
      required: ["city"],
    },
  },
  {
    name: "create_ticket",
    description: "Create a support ticket in the helpdesk. This changes state, so callers should treat it as a write.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        priority: { type: "string", enum: ["low", "normal", "high"] },
      },
      required: ["title", "priority"],
    },
  },
];

const WEATHER: Record<string, string> = {
  lisbon: "21C, clear sky, light wind",
  london: "13C, rain until 18:00",
  "los angeles": "26C, sunny",
};

function callTool(name: string, args: Record<string, unknown>): { text: string; isError: boolean } {
  if (name === "get_weather") {
    const city = String(args.city ?? "").toLowerCase();
    const found = WEATHER[city];
    if (!found) return { text: `No weather data for "${args.city}". Known cities: Lisbon, London, Los Angeles.`, isError: true };
    return { text: `Weather in ${args.city}: ${found}.`, isError: false };
  }
  if (name === "create_ticket") {
    const id = "T-" + Math.floor(1000 + Math.random() * 9000);
    const record = { id, title: String(args.title ?? ""), priority: String(args.priority ?? "normal"), createdAt: new Date().toISOString() };
    appendFileSync("tickets.jsonl", JSON.stringify(record) + "\n");
    return { text: `Ticket ${id} created with priority ${record.priority}.`, isError: false };
  }
  return { text: `Unknown tool: ${name}`, isError: true };
}

function send(message: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function handle(request: JsonRpcRequest): void {
  const { id, method, params } = request;
  // Notifications have no id and expect no reply.
  if (id === undefined) {
    process.stderr.write(`[server] notification: ${method}\n`);
    return;
  }
  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "chapter7-demo-server", version: "1.0.0" },
      },
    });
    return;
  }
  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }
  if (method === "tools/call") {
    const name = String(params?.name ?? "");
    const args = (params?.arguments ?? {}) as Record<string, unknown>;
    const outcome = callTool(name, args);
    send({
      jsonrpc: "2.0",
      id,
      result: { content: [{ type: "text", text: outcome.text }], isError: outcome.isError },
    });
    return;
  }
  if (method === "ping") {
    send({ jsonrpc: "2.0", id, result: {} });
    return;
  }
  send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    handle(JSON.parse(trimmed) as JsonRpcRequest);
  } catch (err) {
    process.stderr.write(`[server] bad message ignored: ${String(err)}\n`);
  }
});
process.stderr.write("[server] chapter7-demo-server ready on stdio\n");
