# Project 5: Voice Support Agent

The real-time core of a phone support agent, in TypeScript, with zero
dependencies. It runs fully offline: the phone line, the caller, the speech
recogniser and the speech synthesiser are deterministic stand-ins, so every
latency number printed is reproducible. What is real is the part that makes
voice agents hard: the turn manager, voice activity detection, endpointing,
barge-in handling, the latency budget ledger, policy-guarded tools and the
human fallback.

## Run

Requires Node 22.6 or newer (the runtime strips the TypeScript types
itself; there is nothing to install and nothing to build).

    node voice-agent.ts    # three simulated calls with full transcripts
    node evals.ts          # the conversation eval suite (8 scripted calls)

## What the demo shows

- Rosa: a clean order status call, including a 4.6 second thinking silence
  that triggers the gentle prompt instead of a hang-up.
- Ben: a refund where the caller barges in over a long explanation. The
  audio stops in 120 ms, the unsaid remainder is discarded, and the refund
  still completes.
- Priya: a noisy line (recogniser confidence 0.41), a clarification turn, a
  filler line while the order system hangs, a tool timeout at 2,000 ms, and
  a transfer to a human with a written summary.

Every call ends with a latency report that breaks the response gap into its
stages: endpointing, recogniser finalisation, model, tools, first audio.
The eval suite scores whole conversations: resolution, handoff precision,
turn counts, barge-in recovery and the caller-perceived response gap.
