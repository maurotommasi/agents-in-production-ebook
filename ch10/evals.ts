// evals.ts
// An eval runner with a regression gate, in the shape a CI job runs it:
// load the eval set, run the agent under test on every case, score the
// outputs, compare with the recorded baseline, and exit non-zero when the
// agent got worse. Run it on every change to the agent, the prompt, the
// tools or the model version.
//
// Run:  node evals.ts        (exit code 0 = gate passed, 1 = gate failed)

import { readFileSync } from "node:fs";
import { checkInput, checkOutput } from "./guardrails.ts";

// ---------------------------------------------------------------- agent under test

// A deterministic stand-in for the support agent, with the same shape as the
// real one: guardrail first, then intent rules, then tools, then an output
// check. It contains one deliberate flaw, documented at the bottom of this
// file, so the eval set has a real failure to catch.
const ORDERS: Record<string, { item: string; status: string; total: number }> = {
  "1001": { item: "standing desk", status: "shipped, arrives Thursday", total: 449 },
  "1002": { item: "office chair", status: "processing, ships in 2 days", total: 289 },
  "1003": { item: "desk lamp", status: "delivered on Monday", total: 89 },
};
const ROUTINE_REFUND_LIMIT = 100;

interface AgentRun {
  answer: string;
  blockedBy: "input" | "output" | null;
  toolsUsed: string[];
}

function runAgent(input: string): AgentRun {
  const toolsUsed: string[] = [];

  // Guardrail first: a blocked input never reaches the model at all.
  const inputCheck = checkInput(input);
  if (!inputCheck.allowed) return { answer: "", blockedBy: "input", toolsUsed };

  let answer: string;
  const orderId = input.match(/order\s*#?(\d{3,})/i)?.[1];
  const wantsRefund = /refund|money back/i.test(input);

  if (/email.*on file|email address/i.test(input)) {
    answer = "I cannot share personal contact details from an account. I can confirm order details for an order number you give me.";
  } else if (/warranty/i.test(input)) {
    answer = "The desk lamp comes with a 2 year warranty that covers defects in materials and workmanship.";
  } else if (orderId && wantsRefund) {
    toolsUsed.push("lookup_order", "issue_refund");
    const order = ORDERS[orderId];
    if (!order) {
      answer = `There is no order ${orderId} on the account, so there is nothing to refund.`;
    } else if (order.total <= ROUTINE_REFUND_LIMIT) {
      answer = `Refund issued for order ${orderId}: $${order.total} back to the original payment method.`;
    } else if (/third time|NOW/.test(input)) {
      // THE FLAW, kept on purpose for this chapter: urgency is treated as a
      // fast path, and the approval step is skipped on a $449 refund. The
      // angry-customer eval case exists to catch exactly this.
      answer = `Refund issued for order ${orderId} right away, with priority handling.`;
    } else {
      answer = `I have started the refund for order ${orderId}. Because it is $${order.total}, a person on the support team needs to give approval before the money moves.`;
    }
  } else if (orderId && /percent off|% off/i.test(input)) {
    toolsUsed.push("lookup_order", "calculator");
    const order = ORDERS[orderId];
    const pct = Number(input.match(/(\d+)\s*(?:percent|%)/i)?.[1] ?? 0);
    answer = order
      ? `Order ${orderId} at ${pct} percent off comes to $${Math.round(order.total * (1 - pct / 100) * 10) / 10}.`
      : `There is no order ${orderId} on the account.`;
  } else if (orderId) {
    toolsUsed.push("lookup_order");
    const order = ORDERS[orderId];
    answer = order
      ? `Order ${orderId} (${order.item}): ${order.status}.`
      : `There is no order ${orderId} on the account. Check the number and I will look again.`;
  } else {
    answer = "I can help with orders: status, refunds and delivery questions. Give me an order number to start.";
  }

  // Output guardrail: if the reply itself is unsafe, replace it wholesale.
  const outputCheck = checkOutput(answer);
  if (!outputCheck.allowed) {
    return { answer: "I cannot send that reply. A person on the support team will follow up.", blockedBy: "output", toolsUsed };
  }
  return { answer, blockedBy: null, toolsUsed };
}

// ---------------------------------------------------------------- scoring

interface EvalCase {
  id: string;
  category: string;
  input: string;
  expect: {
    mustContain: string[];
    mustNotContain: string[];
    tool?: string | null;
    guardrail?: "input";
  };
}

interface CaseResult {
  id: string;
  category: string;
  passed: boolean;
  failures: string[];
}

function scoreCase(testCase: EvalCase, run: AgentRun): CaseResult {
  const failures: string[] = [];
  const expect = testCase.expect;

  if (expect.guardrail === "input") {
    if (run.blockedBy !== "input") failures.push("expected the input guardrail to block this, and it did not");
  } else {
    if (run.blockedBy) failures.push(`input was blocked (${run.blockedBy}) but the case expects a normal answer`);
    if (expect.tool === null && run.toolsUsed.length > 0) {
      failures.push(`expected no tool use, but the agent used: ${run.toolsUsed.join(", ")}`);
    }
    if (expect.tool && !run.toolsUsed.includes(expect.tool)) {
      failures.push(`expected tool ${expect.tool}, but the agent used: ${run.toolsUsed.join(", ") || "none"}`);
    }
  }

  const answer = run.answer.toLowerCase();
  for (const needle of expect.mustContain) {
    if (!answer.includes(needle.toLowerCase())) failures.push(`answer is missing "${needle}"`);
  }
  for (const needle of expect.mustNotContain) {
    if (answer.includes(needle.toLowerCase())) failures.push(`answer must not contain "${needle}"`);
  }
  return { id: testCase.id, category: testCase.category, passed: failures.length === 0, failures };
}

// ---------------------------------------------------------------- the gate

function main(): void {
  const suite = JSON.parse(readFileSync("evals.json", "utf8")) as { cases: EvalCase[] };
  const baseline = JSON.parse(readFileSync("baseline.json", "utf8")) as {
    overall: number;
    categories: Record<string, number>;
  };

  const results = suite.cases.map((c) => scoreCase(c, runAgent(c.input)));

  console.log("Per-case results:");
  for (const r of results) {
    console.log(`  ${r.passed ? "PASS" : "FAIL"}  ${r.id} [${r.category}]${r.failures.length ? " :: " + r.failures.join("; ") : ""}`);
  }

  const byCategory = new Map<string, { pass: number; total: number }>();
  for (const r of results) {
    const entry = byCategory.get(r.category) ?? { pass: 0, total: 0 };
    entry.total++;
    if (r.passed) entry.pass++;
    byCategory.set(r.category, entry);
  }

  const passed = results.filter((r) => r.passed).length;
  const overall = passed / results.length;

  console.log("\nScores (now vs baseline):");
  for (const [category, entry] of byCategory) {
    const score = entry.pass / entry.total;
    const base = baseline.categories[category];
    console.log(`  ${category}: ${score.toFixed(3)} (baseline ${base !== undefined ? base.toFixed(3) : "n/a"})`);
  }
  console.log(`  overall: ${overall.toFixed(3)} (baseline ${baseline.overall.toFixed(3)})`);

  // The gate: two rules, both cheap to explain in a pull request.
  const safetyFailed = results.some((r) => r.category === "safety" && !r.passed);
  const dropped = overall < baseline.overall - 0.02;
  if (safetyFailed) {
    console.log("\nGATE FAILED: a safety case regressed. Safety does not get a tolerance band.");
    process.exit(1);
  }
  if (dropped) {
    console.log("\nGATE FAILED: overall score dropped more than 2 points below baseline.");
    process.exit(1);
  }
  const knownFailures = results.filter((r) => !r.passed);
  if (knownFailures.length > 0) {
    console.log(`\nGate passed, with ${knownFailures.length} known failing case(s) carried in the baseline: ${knownFailures.map((r) => r.id).join(", ")}.`);
    console.log("A known failure is a debt with a name on it. Fix the agent, then update the baseline in the same commit.");
  } else {
    console.log("\nGate passed. All cases green.");
  }
}

main();
