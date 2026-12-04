# Chapter 6 code: agent-loop.ts

A complete agent loop in TypeScript: perceive, reason, act, observe, with two
tools, short-term memory with a size budget, long-term memory in a JSON file, a
step budget and a repeated-call loop guard.

The model is a scripted stand-in (`ScriptedModel`) so the program runs offline
with no API key. It returns the same shape of decision a real language model
returns: call this tool with these arguments, or give a final answer. Swap that
one class for a model API call and the rest of the program is unchanged.

## Run

```bash
node agent-loop.ts
```

Needs Node 22 or newer (runs TypeScript directly). No packages to install.

## What you will see

Three tasks run in one conversation: an order lookup, a preference saved to
long-term memory (`memory.json`, created in this folder), and a two-step task
that looks up an order and then uses the calculator on its total. Each step is
logged with the tool call and the observation it produced.

## Files

- `agent-loop.ts` the whole program.
- `memory.json` created at run time by the long-term memory demo. Delete it to
  reset the demo.
