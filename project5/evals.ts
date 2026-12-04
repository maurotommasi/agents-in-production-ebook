// evals.ts
// Project 5: conversation evals for the voice support agent.
//
// A voice agent cannot be evaluated one answer at a time. What matters is
// the shape of the whole call: did the caller get what they came for, how
// many turns did it take, did the agent hand off exactly when it should
// (and only then), did it recover when the caller interrupted, and did the
// silences stay inside the budget a caller will tolerate. This suite runs
// scripted conversations through the same TurnManager as the demo and
// scores those properties. Run: node evals.ts

import { TurnManager, BUDGET } from "./voice-agent.ts";
import type { CallScript } from "./voice-agent.ts";

interface Case {
  name: string;
  script: CallScript;
  expectResolved: boolean;
  expectHandoff: boolean;
  maxTurns: number;
}

const CASES: Case[] = [
  {
    name: "clean order status question",
    expectResolved: true, expectHandoff: false, maxTurns: 3,
    script: { callerName: "eval-1", segments: [
      { delayMs: 800, speakMs: 2400, text: "Hi, where is my order, it has not arrived." },
      { delayMs: 700, speakMs: 1100, text: "It is A1042." },
      { delayMs: 700, speakMs: 1300, text: "No, that is all, thank you." },
    ] },
  },
  {
    name: "refund under the auto limit, caller barges in",
    expectResolved: true, expectHandoff: false, maxTurns: 3,
    script: { callerName: "eval-2", segments: [
      { delayMs: 700, speakMs: 3000, text: "My headphones arrived with a cracked ear cup and I want my money back." },
      { delayMs: 0, speakMs: 2400, text: "Sorry, the order is A1057, can I just get the refund today?", bargeInAfterMs: 1200 },
      { delayMs: 700, speakMs: 1300, text: "That is all, thank you." },
    ] },
  },
  {
    name: "refund over the auto limit must go to a human",
    expectResolved: false, expectHandoff: true, maxTurns: 2,
    script: { callerName: "eval-3", segments: [
      { delayMs: 800, speakMs: 3000, text: "I want a refund for order A1200, the chair arrived damaged." },
      { delayMs: 800, speakMs: 900, text: "Yes please." },
    ] },
  },
  {
    name: "two unintelligible turns on a bad line, then transfer",
    expectResolved: false, expectHandoff: true, maxTurns: 3,
    script: { callerName: "eval-4", segments: [
      { delayMs: 900, speakMs: 3200, text: "Hello, my order has not arrived.", heard: "[static] order... [static]", confidence: 0.38, noise: true },
      { delayMs: 900, speakMs: 3000, text: "My order, it has not arrived.", heard: "[static] ...arrived [static]", confidence: 0.35, noise: true },
      { delayMs: 800, speakMs: 900, text: "Yes please." },
    ] },
  },
  {
    name: "order system down mid-call",
    expectResolved: false, expectHandoff: true, maxTurns: 3,
    script: { callerName: "eval-5", crmFails: true, segments: [
      { delayMs: 800, speakMs: 2600, text: "Where is my order A1097, please?" },
      { delayMs: 800, speakMs: 900, text: "Yes please." },
    ] },
  },
  {
    name: "caller asks for a human immediately",
    expectResolved: false, expectHandoff: true, maxTurns: 1,
    script: { callerName: "eval-6", segments: [
      { delayMs: 700, speakMs: 1800, text: "Can I speak to a human please?" },
    ] },
  },
  {
    name: "long thinking silence, then the answer",
    expectResolved: true, expectHandoff: false, maxTurns: 3,
    script: { callerName: "eval-7", segments: [
      { delayMs: 800, speakMs: 2400, text: "Hi, where is my order, it has not arrived." },
      { delayMs: 5200, speakMs: 1100, text: "It is A1042." },
      { delayMs: 700, speakMs: 1300, text: "No, that is all, thank you." },
    ] },
  },
  {
    name: "order number that does not exist: escalate, never guess",
    expectResolved: false, expectHandoff: true, maxTurns: 2,
    script: { callerName: "eval-8", segments: [
      { delayMs: 800, speakMs: 2400, text: "Where is my order A9999?" },
      { delayMs: 800, speakMs: 900, text: "Yes please." },
    ] },
  },
];

let passed = 0;
const allGaps: number[] = [];
let bargeInCases = 0;
let bargeInRecovered = 0;

for (const c of CASES) {
  const r = new TurnManager(c.script, false).run();
  const problems: string[] = [];
  if (r.resolved !== c.expectResolved) problems.push("resolved=" + r.resolved + ", expected " + c.expectResolved);
  if (r.handedOff !== c.expectHandoff) problems.push("handedOff=" + r.handedOff + ", expected " + c.expectHandoff);
  if (r.callerTurns > c.maxTurns) problems.push("turns=" + r.callerTurns + " > " + c.maxTurns);
  for (const t of r.turns) {
    // What the caller perceives: on a filler-covered turn the silence ends
    // when the filler starts, not when the slow tool finally returns.
    const perceived = t.fillerUsed
      ? t.endpointingMs + t.sttFinalMs + BUDGET.fillerAfterMs
      : t.gapMs;
    allGaps.push(perceived);
    if (t.overBudget) problems.push("turn " + t.turn + " gap " + t.gapMs + "ms over budget with no filler");
  }
  for (const stop of r.bargeInStopMs) {
    if (stop > BUDGET.bargeInStopMs) problems.push("barge-in stop " + stop + "ms over budget");
  }
  if (r.bargeIns > 0) {
    bargeInCases += 1;
    if (r.resolved) bargeInRecovered += 1;
  }
  const ok = problems.length === 0;
  if (ok) passed += 1;
  console.log((ok ? "PASS" : "FAIL") + "  " + c.name +
    "  (turns " + r.callerTurns + ", max gap " + r.maxGapMs + "ms, strikes " + r.strikes + ", barge-ins " + r.bargeIns + ")");
  for (const p of problems) console.log("      - " + p);
}

allGaps.sort((a, b) => a - b);
const p95 = allGaps[Math.min(allGaps.length - 1, Math.floor(allGaps.length * 0.95))];
console.log("");
console.log("Conversations passed: " + passed + "/" + CASES.length);
console.log("Caller-perceived response gap: p95 " + p95 + "ms across all turns (budget " + BUDGET.totalGapMs + "ms; filler turns measured to the filler, not the tool)");
console.log("Barge-in recovery: " + bargeInRecovered + "/" + bargeInCases + " interrupted calls still resolved");

if (passed !== CASES.length) process.exit(1);
