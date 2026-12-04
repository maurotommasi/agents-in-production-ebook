# Chapter 26: vendor-score.ts

A vendor evaluation and three-year cost tool for agent platforms. It applies
knock-out gates first (a failed gate ends the evaluation, whatever the demo
looked like), scores the survivors on weighted criteria taken from pilot
evidence, and builds a three-year total cost of ownership per vendor:
licence, usage, integration, internal operating staff, and expected exit
cost. It prints cost per weighted point so a cheap weak tool and an
expensive strong one can be compared on one line.

The three vendors in the file are worked examples with invented names. The
shapes are real: the polished wrapper, the serious platform, and the open
core with services.

## Setup and run

Node built-ins only at runtime; TypeScript is the only dev dependency.

```
npm install    # installs TypeScript only
npm run build  # tsc, outputs dist/vendor-score.js
npm start      # runs the evaluation and prints the report
```

## Expected output (abridged)

```
VENDOR EVALUATION: agent platforms, three-year view
Fully loaded internal engineer cost used throughout: $185,000 per year

== AgentGlow (polished wrapper)
   KNOCK-OUT GATE FAILED: Exports full conversation and prompt history
     Evidence: Export button produces a summary CSV; raw prompts not included
   Verdict: OUT. ...

== NorthStack Platform (serious platform)
   All 4 knock-out gates passed.
   Weighted score (0 to 5, from pilot evidence): 4.25
   Three-year TCO: $1,742,500
   Cost per weighted point over three years: $410,483

== OpenCore Agents (open core plus services)
   All 4 knock-out gates passed.
   Weighted score (0 to 5, from pilot evidence): 3.86
   Three-year TCO: $1,713,000
   Cost per weighted point over three years: $443,782
```

The lesson in the numbers: the open-core option has the lowest licence fee
by a factor of four and nearly the same three-year cost, because the
internal staff line (2.0 FTE to run it) is the one most quotes leave out.
