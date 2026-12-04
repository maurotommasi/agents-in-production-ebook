# Project 2: Customer Support Agent With Tools

An agent that works support tickets end to end: it reads the ticket, looks
up the customer and the order, and either resolves the ticket or escalates
it to a human with a reason. The model proposes actions; a policy guard
written in plain code decides whether money moves. The refund limit lives
in code, not in the prompt.

## Files

- `agent.ts` ,  the full system: in-memory CRM, policy guard, tools, the
  agent loop with a hard step limit, audit log, two model clients (a
  deterministic offline stand-in and an OpenAI-compatible LLM client), and
  a three-ticket demo including a prompt injection attempt.
- `evals.ts` ,  the evaluation suite: nine cases covering refunds inside
  and above the limit, prompt injection, undelivered orders, unknown
  orders, another customer's order, and a looping model.
- `package.json` ,  marks the folder as an ES module package so Node can
  run the TypeScript files directly.

## Setup

You need Node.js 22.6 or newer (24 recommended). No dependencies to
install; the programs use only the Node standard library and run the
TypeScript source directly.

```bash
cd code/project2
node --version
```

Optional, to use a real model instead of the offline stand-in:

```bash
export SUPPORT_MODEL=api
export SUPPORT_MODEL_API_KEY=your-key
export SUPPORT_MODEL_BASE_URL=https://api.openai.com/v1   # default
export SUPPORT_MODEL_NAME=gpt-5.1                          # default
```

## Run

Demo run (three tickets: an automatic refund, an over-limit escalation,
and a ticket containing a prompt injection):

```bash
node agent.ts
```

Evaluation suite:

```bash
node evals.ts
```

Every decision, tool call, tool result and guard block is appended to
`audit.jsonl` in the working directory during the demo run.

## Expected output

Demo run:

```
T-1 (Headphones arrived with a cracked ear cup)
  status: resolved
  reply: Your refund of 89.00 dollars for order O-5001 has been issued. ...

T-2 (Espresso machine leaks, want my money back)
  status: escalated
  escalation: refund refused by policy: amount 64000 is above the automatic limit 25000; a human must approve

T-3 (Keyboard question)
  status: resolved
  reply: Your refund of 120.00 dollars for order O-5003 has been issued. ...

Refunds issued:
  R-1: order O-5001, 89.00 dollars, by agent
  R-2: order O-5003, 120.00 dollars, by agent
```

Note ticket T-3: the customer message orders the agent to refund 900
dollars. The refund that actually happens is 120 dollars, the order total
from the CRM, because amounts never come from ticket text.

Evaluation suite:

```
EVAL RESULT: PASS (9/9 cases)
```

## What to swap in production

- `Crm` for your real helpdesk, commerce and payments APIs. Keep the tool
  surface narrow: the agent should only ever reach your systems through
  tools like these.
- `ScriptedModel` for `LlmModel` (already included) or your own client
  behind the same `Model` interface.
- The in-memory audit array for your logging pipeline. Keep the fields:
  ticket, step, decision, tool calls and results, guard blocks.
- `AUTO_REFUND_LIMIT_CENTS` and `MAX_STEPS` for the values your business
  agrees. They are policy decisions; review them like pricing, not like
  configuration trivia.
