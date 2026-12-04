# Chapter 8 code: harness.ts

A complete agent harness in TypeScript: the layer around the model that makes
an agent safe to run.

What it does, in the order a request flows through it:

1. **Context assembly.** On every step the harness builds the prompt itself:
   stable instructions and policy first, tool list, session summary, recent
   turns. The model never assembles its own context.
2. **Schema validation.** Tool arguments are checked against each tool's JSON
   Schema subset (required fields, primitive types, enums) before anything
   runs. A bad call comes back to the model as an observation it can correct.
3. **Approval gate.** Tools marked `write: true` need approval. The demo
   policy auto-approves routine refunds up to $100 and holds larger ones,
   exactly the shape of a human approval card in production.
4. **Timeout and retry.** Every tool call races a timeout. Transient failures
   (timeout, connection reset, 503) retry up to 3 times; other failures do not.
5. **Sessions and budgets.** State lives in a `Session` object (summary plus
   recent turns), and a step budget stops runaway loops.
6. **Trace.** Every event is appended to `trace.jsonl` and printed: steps,
   tool calls, validation errors, approvals, retries.

The demo run exercises every path on purpose: the first order lookup times
out and is retried, the model then asks for a refund with a missing amount
(validation catches it), corrects itself, and the corrected $289 refund is
held by the approval gate because it is above the routine limit.

## Run

```bash
node harness.ts
```

Needs Node 22 or newer. No packages to install. The model is a scripted
stand-in so the program runs offline; replace `ScriptedModel` with a real
model client and the harness is unchanged.
