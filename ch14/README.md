# Chapter 14 code: voice-pipeline.ts

A real-time voice agent pipeline simulated on a virtual clock: audio framing, voice activity detection and endpointing, streaming speech recognition, the model, and streaming speech synthesis, each stage measured against a latency budget. The second turn demonstrates barge-in, the caller interrupting the agent mid-sentence.

## Setup

You need Node.js 22 or newer (for built-in TypeScript support). No dependencies, no audio hardware, no network: stage latencies are modelled deterministically from the text so every run prints the same table.

## Run

```
node voice-pipeline.ts
```

## What you should see

- Turn 1 (a flight change): 1,424 ms to first reply audio against a 1,410 ms budget. ASR finalisation (153 ms vs 120) and TTS first audio (182 ms vs 180) are flagged OVER BUDGET.
- Turn 2 (the caller corrects Denver to Dallas): 1,466 ms, with the model stage also over budget, then a barge-in 900 ms into playback: synthesis cancels within 40 ms, the unsaid text is discarded, and the transcript keeps only the part the caller actually heard.
- A closing note on reading the table: endpointing is the largest line and it is a tuning choice, not a fixed cost.

The stage figures are example numbers for a hosted pipeline. The habit the code teaches is the accounting: five separately measured stages, one budget, and an overrun you can point at.
