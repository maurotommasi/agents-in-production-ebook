# Chapter 7 code: an agent that gets its tools over MCP

Two programs that run together:

- `mcp-server.ts` is a working MCP (Model Context Protocol) server on stdio,
  written with no SDK so the JSON-RPC messages are visible. It exposes
  `get_weather` (read-only) and `create_ticket` (a write; it appends to
  `tickets.jsonl` in this folder).
- `agent.ts` starts the server as a subprocess, performs the MCP handshake,
  discovers the tools, and runs a two-step task. The write tool needs human
  approval first. Tool calls are retried with backoff (200ms, then 400ms) when
  the transport fails.

Production teams normally use the official MCP SDK instead of hand-writing the
protocol. The messages on the wire are the ones this server implements.

## Run

```bash
node agent.ts                      # asks before the write tool runs
APPROVE_WRITES=1 node agent.ts     # auto-approves, for scripts and tests
```

Needs Node 22 or newer. No packages to install. Run from this folder so the
agent finds `mcp-server.ts` and writes `tickets.jsonl` here.

## Try the server by hand

```bash
node mcp-server.ts
{"jsonrpc":"2.0","id":1,"method":"tools/list"}
```

Diagnostics go to stderr; stdout carries protocol messages only. A stray
`console.log` on stdout corrupts the stream and is the most common beginner
bug with stdio servers.
