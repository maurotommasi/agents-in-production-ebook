// vendor-score.ts
// Chapter 26: a vendor evaluation and three-year cost tool for agent platforms.
// One file, Node built-ins only. Run: npm run build && npm start
//
// What it does, in order:
//   1. Applies knock-out gates. A vendor that fails a gate is out, whatever
//      its demo looked like. Gates are pass/fail facts, not opinions.
//   2. Scores the survivors on weighted criteria, each scored 0 to 5 from
//      evidence gathered in the pilot, never from the sales deck.
//   3. Builds a three-year total cost of ownership (TCO) per vendor:
//      licence, usage, integration, internal operating staff, and the
//      expected cost of leaving (exit cost weighted by the chance you leave).
//   4. Prints cost per weighted point, so a cheap weak tool and an expensive
//      strong one can be compared on one line.

type GateResult = { gate: string; pass: boolean; evidence: string };

type Vendor = {
  name: string;
  gates: GateResult[];
  scores: Record<string, number>; // criterion -> 0..5, from pilot evidence
  licencePerYear: number;         // dollars
  usagePerYear: number[];         // dollars, years 1..3 (volume grows)
  integrationOneOff: number;      // dollars, year 1
  internalFte: number;            // your staff needed to run it, FTE
  exitCost: number;               // dollars to migrate away, if you had to
  exitProbability: number;        // 0..1, honest chance of leaving in 3 years
};

const FULLY_LOADED_FTE = 185000; // dollars per year, engineer fully loaded

const WEIGHTS: Record<string, number> = {
  capabilityOnOurData: 25,  // scored on YOUR pilot tasks, not their demo
  wrapperDepth: 15,         // how much is theirs vs a thin layer on a model API
  operability: 15,          // tracing, eval hooks, logs you can actually read
  securityAndCompliance: 15,
  dataPortability: 10,      // can you get your data and prompts out, in full
  vendorViability: 10,      // funding, customer count, churn signals
  roadmapFit: 10,
};

// The three vendors below are worked examples. The names are invented; the
// shapes are the three shapes you will meet in every real evaluation: the
// polished wrapper, the serious platform, and the open core with services.
const VENDORS: Vendor[] = [
  {
    name: "AgentGlow (polished wrapper)",
    gates: [
      { gate: "Exports full conversation and prompt history", pass: false, evidence: "Export button produces a summary CSV; raw prompts not included" },
      { gate: "Your data is not used to train vendor models", pass: true, evidence: "DPA clause 4.2, confirmed in writing" },
      { gate: "Runs in your cloud region", pass: true, evidence: "US region available" },
      { gate: "SSO and audit log on the plan you would buy", pass: true, evidence: "Enterprise tier only, priced in" },
    ],
    scores: { capabilityOnOurData: 3.1, wrapperDepth: 1.5, operability: 2.0, securityAndCompliance: 3.0, dataPortability: 1.5, vendorViability: 2.5, roadmapFit: 3.0 },
    licencePerYear: 120000,
    usagePerYear: [40000, 75000, 120000],
    integrationOneOff: 30000,
    internalFte: 0.5,
    exitCost: 220000, // prompts and evals live in their UI; rebuild by hand
    exitProbability: 0.5,
  },
  {
    name: "NorthStack Platform (serious platform)",
    gates: [
      { gate: "Exports full conversation and prompt history", pass: true, evidence: "API and bulk export, tested during the pilot" },
      { gate: "Your data is not used to train vendor models", pass: true, evidence: "DPA clause 3.1, zero retention option" },
      { gate: "Runs in your cloud region", pass: true, evidence: "Deploys into our VPC" },
      { gate: "SSO and audit log on the plan you would buy", pass: true, evidence: "Included in platform tier" },
    ],
    scores: { capabilityOnOurData: 4.2, wrapperDepth: 4.0, operability: 4.5, securityAndCompliance: 4.4, dataPortability: 4.5, vendorViability: 4.0, roadmapFit: 4.1 },
    licencePerYear: 260000,
    usagePerYear: [60000, 95000, 140000],
    integrationOneOff: 90000,
    internalFte: 1.0,
    exitCost: 90000, // standard APIs, prompts stored as code in our repo
    exitProbability: 0.25,
  },
  {
    name: "OpenCore Agents (open core plus services)",
    gates: [
      { gate: "Exports full conversation and prompt history", pass: true, evidence: "It is our database; export is a SQL query" },
      { gate: "Your data is not used to train vendor models", pass: true, evidence: "Self-hosted, no data leaves" },
      { gate: "Runs in your cloud region", pass: true, evidence: "Self-hosted anywhere" },
      { gate: "SSO and audit log on the plan you would buy", pass: true, evidence: "SSO included; audit log is a paid module, priced in" },
    ],
    scores: { capabilityOnOurData: 3.8, wrapperDepth: 4.6, operability: 3.4, securityAndCompliance: 3.6, dataPortability: 5.0, vendorViability: 3.2, roadmapFit: 3.5 },
    licencePerYear: 60000,
    usagePerYear: [55000, 88000, 132000], // model usage only; we host the rest
    integrationOneOff: 140000,
    internalFte: 2.0, // the honest line most open-core quotes leave out
    exitCost: 40000,
    exitProbability: 0.2,
  },
];

function weightedScore(v: Vendor): number {
  let total = 0;
  for (const [criterion, weight] of Object.entries(WEIGHTS)) {
    total += (v.scores[criterion] ?? 0) * weight;
  }
  return total / 100; // 0..5
}

function threeYearTco(v: Vendor): { total: number; lines: Record<string, number> } {
  const usage = v.usagePerYear.reduce((a, b) => a + b, 0);
  const lines: Record<string, number> = {
    licence: v.licencePerYear * 3,
    usage,
    integration: v.integrationOneOff,
    internalStaff: Math.round(v.internalFte * FULLY_LOADED_FTE * 3),
    expectedExit: Math.round(v.exitCost * v.exitProbability),
  };
  const total = Object.values(lines).reduce((a, b) => a + b, 0);
  return { total, lines };
}

function money(n: number): string {
  return "$" + n.toLocaleString("en-US");
}

function main(): void {
  console.log("VENDOR EVALUATION: agent platforms, three-year view");
  console.log("Fully loaded internal engineer cost used throughout: " + money(FULLY_LOADED_FTE) + " per year");
  console.log("");

  const survivors: { v: Vendor; score: number; tco: number }[] = [];

  for (const v of VENDORS) {
    const failed = v.gates.filter((g) => !g.pass);
    console.log("== " + v.name);
    if (failed.length > 0) {
      for (const g of failed) {
        console.log("   KNOCK-OUT GATE FAILED: " + g.gate);
        console.log("     Evidence: " + g.evidence);
      }
      console.log("   Verdict: OUT. A failed gate ends the evaluation; the weighted");
      console.log("   score is not computed, because a demo cannot buy back a gate.");
      console.log("");
      continue;
    }
    const score = weightedScore(v);
    const { total, lines } = threeYearTco(v);
    console.log("   All " + v.gates.length + " knock-out gates passed.");
    console.log("   Weighted score (0 to 5, from pilot evidence): " + score.toFixed(2));
    for (const [label, amount] of Object.entries(lines)) {
      console.log("   TCO line " + label.padEnd(14) + " " + money(amount));
    }
    console.log("   Three-year TCO: " + money(total));
    console.log("   Cost per weighted point over three years: " + money(Math.round(total / score)));
    console.log("");
    survivors.push({ v, score, tco: total });
  }

  survivors.sort((a, b) => b.score - a.score);
  if (survivors.length > 0) {
    const best = survivors[0];
    console.log("RECOMMENDATION INPUT (the decision is still a human one):");
    console.log("   Highest weighted score: " + best.v.name + " at " + best.score.toFixed(2) + " / 5.");
    console.log("   Read cost per point before you read the ranking: the cheapest tool");
    console.log("   per point is not always the strongest, and the strongest is not");
    console.log("   always worth it. What this table kills is the two classic errors:");
    console.log("   comparing licence fees instead of three-year cost, and scoring a");
    console.log("   vendor on a demo your team did not write.");
  }
}

main();
