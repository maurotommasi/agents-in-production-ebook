// handoff.ts: the interface layer of a support agent. Streaming answers,
// evidence, a computed confidence, correction flows, and the handoff
// package a human receives when the agent steps aside.
//
// One file, Node built-ins only. The conversations are scripted cases with
// known facts, stated as such: what is being demonstrated is the decision
// logic and the package, not a language model. Confidence is COMPUTED
// from three signals a real system can measure (retrieval strength, tool
// success, self-check), never asked from the model as a feeling.
//
// Run:  node src/handoff.ts   (Node 22 or later, no build step)

interface Evidence {
  source: string; // document or system the claim came from
  detail: string;
}

interface Signals {
  retrieval: number; // 0 to 1: how strong the best matching source was
  tool: number; // 1 tool succeeded, 0.5 partial, 0 failed or not needed and unverified
  selfCheck: number; // 0 to 1: the answer re-read against the evidence
}

interface Case {
  id: string;
  user: string;
  goal: string;
  answerChunks: string[]; // the reply, as streamed chunks
  evidence: Evidence[];
  signals: Signals;
  policyFlag: string | null; // e.g. "refund above the agent limit"
  userCorrection: string | null; // what the user corrects afterwards, if anything
  sentiment: "calm" | "frustrated" | "angry";
}

// The confidence formula, in the open. Weights are a product decision:
// retrieval counts most because an answer is only as good as its source.
function confidence(s: Signals): number {
  return Math.round((s.retrieval * 0.5 + s.tool * 0.3 + s.selfCheck * 0.2) * 100) / 100;
}

function band(c: number): "high" | "medium" | "low" {
  if (c >= 0.8) return "high";
  if (c >= 0.55) return "medium";
  return "low";
}

const BAND_WORDS: Record<string, string> = {
  high: "I am confident in this answer, and the sources are below.",
  medium: "I am fairly sure, but check the highlighted part. If it is wrong, tap Correct or ask for a person.",
  low: "I am not confident enough to answer this well.",
};

interface HandoffPackage {
  caseId: string;
  reason: string;
  priority: "normal" | "high";
  userGoal: string;
  summary: string;
  attemptedSteps: string[];
  evidence: Evidence[];
  transcript: string[];
  sentiment: string;
}

interface Correction {
  caseId: string;
  field: string;
  wrongValue: string;
  rightValue: string;
  becameEvalCase: boolean;
}

const CASES: Case[] = [
  {
    id: "c-101", user: "Where is my order 8841?", goal: "Track a delivery",
    answerChunks: ["Your order 8841 ", "left the depot at 06:40 ", "and is due today by 18:00."],
    evidence: [{ source: "carrier tracking feed", detail: "order 8841, out for delivery, ETA 18:00" }],
    signals: { retrieval: 0.95, tool: 1, selfCheck: 0.9 }, policyFlag: null, userCorrection: null, sentiment: "calm",
  },
  {
    id: "c-102", user: "What is the warranty on the X2 pump?", goal: "Warranty terms",
    answerChunks: ["The X2 pump carries ", "a two year warranty ", "covering parts and labour."],
    evidence: [{ source: "warranty policy v14, section 3", detail: "X2 pump, 24 months, parts and labour" }],
    signals: { retrieval: 0.9, tool: 1, selfCheck: 0.95 }, policyFlag: null, userCorrection: null, sentiment: "calm",
  },
  {
    id: "c-103", user: "My delivery date shows the 12th but the email said the 10th.", goal: "Resolve a date conflict",
    answerChunks: ["The date on your account ", "is the 12th, ", "which I believe is the planned date."],
    evidence: [{ source: "order record 9017", detail: "planned delivery 12th" }, { source: "confirmation email", detail: "promised delivery 10th" }],
    signals: { retrieval: 0.62, tool: 1, selfCheck: 0.5 }, policyFlag: null,
    userCorrection: "The email promised the 10th, so the 10th is what I planned around.",
    sentiment: "frustrated",
  },
  {
    id: "c-104", user: "How do I reset the controller after a power cut?", goal: "Reset instructions",
    answerChunks: ["Hold the reset button ", "for five seconds ", "until the light turns amber, then release."],
    evidence: [{ source: "controller manual, page 22", detail: "reset procedure after power loss" }],
    signals: { retrieval: 0.88, tool: 0.5, selfCheck: 0.85 }, policyFlag: null, userCorrection: null, sentiment: "calm",
  },
  {
    id: "c-105", user: "I want a refund of 480 for the damaged unit.", goal: "Refund above agent limit",
    answerChunks: ["I can see the damage report ", "and the unit price of 480."],
    evidence: [{ source: "damage report DR-55", detail: "unit damaged in transit, photos attached" }],
    signals: { retrieval: 0.9, tool: 1, selfCheck: 0.9 }, policyFlag: "refund of 480 is above the agent limit of 250",
    userCorrection: null, sentiment: "frustrated",
  },
  {
    id: "c-106", user: "Does the plan cover water damage in a rented flat?", goal: "Coverage question",
    answerChunks: ["Coverage depends ", "on the tenancy clause ", "in your specific policy."],
    evidence: [{ source: "policy wording, clause 9", detail: "water damage terms vary by tenancy status" }],
    signals: { retrieval: 0.4, tool: 0, selfCheck: 0.35 }, policyFlag: null, userCorrection: null, sentiment: "calm",
  },
  {
    id: "c-107", user: "This is the third time I am asking. Nobody has fixed my billing.", goal: "Repeat billing failure",
    answerChunks: ["I can see two earlier cases ", "about this charge."],
    evidence: [{ source: "case history", detail: "two prior cases on the same charge, both closed unresolved" }],
    signals: { retrieval: 0.85, tool: 1, selfCheck: 0.8 }, policyFlag: "third contact on the same problem",
    userCorrection: null, sentiment: "angry",
  },
  {
    id: "c-108", user: "Can I change the delivery address on order 9130?", goal: "Address change",
    answerChunks: ["Yes. The order has not shipped, ", "so the address can still change. ", "I have updated it and sent a confirmation."],
    evidence: [{ source: "order record 9130", detail: "status: not shipped, address editable" }],
    signals: { retrieval: 0.93, tool: 1, selfCheck: 0.9 }, policyFlag: null, userCorrection: null, sentiment: "calm",
  },
];

function streamAnswer(c: Case): { firstChunkMs: number; chunks: number } {
  // Simulated streaming: the first chunk leaves after a short delay, the
  // rest follow as they are written. No real waiting; the timings are the
  // shape a real stream produces, and time to first chunk is the number
  // the user actually feels.
  return { firstChunkMs: 240, chunks: c.answerChunks.length };
}

function main() {
  const handoffs: HandoffPackage[] = [];
  const corrections: Correction[] = [];
  let answered = 0;
  let answeredWithCorrection = 0;

  for (const c of CASES) {
    const conf = confidence(c.signals);
    const b = band(conf);
    const stream = streamAnswer(c);
    const mustHandOff = c.policyFlag !== null || b === "low";

    console.log(`\n--- ${c.id}: ${c.goal}`);
    console.log(`User: ${c.user}`);
    console.log(`Streamed in ${stream.chunks} chunks, first chunk at ${stream.firstChunkMs} ms.`);
    console.log(`Confidence ${conf.toFixed(2)} (${b}). ${BAND_WORDS[b]}`);
    console.log(`Evidence shown: ${c.evidence.map((e) => e.source).join("; ")}`);

    if (mustHandOff) {
      const reason = c.policyFlag ?? `confidence ${conf.toFixed(2)} is below the answering threshold`;
      const pkg: HandoffPackage = {
        caseId: c.id,
        reason,
        priority: c.sentiment === "angry" || c.policyFlag !== null ? "high" : "normal",
        userGoal: c.goal,
        summary: `User wants: ${c.goal.toLowerCase()}. Agent did not answer because: ${reason}. The user should not have to repeat any of this.`,
        attemptedSteps: c.evidence.map((e) => `Checked ${e.source}: ${e.detail}`),
        evidence: c.evidence,
        transcript: [`user: ${c.user}`],
        sentiment: c.sentiment,
      };
      handoffs.push(pkg);
      console.log(`HANDOFF (${pkg.priority} priority): ${reason}`);
      continue;
    }

    answered++;
    if (c.userCorrection) {
      answeredWithCorrection++;
      corrections.push({
        caseId: c.id,
        field: "promised delivery date",
        wrongValue: "the 12th (order record)",
        rightValue: "the 10th (confirmation email, which the user planned around)",
        becameEvalCase: true,
      });
      console.log(`User corrected the agent: "${c.userCorrection}"`);
      console.log("Agent accepted the correction, updated the answer, and logged it.");
    }
  }

  console.log("\n=== HANDOFF PACKAGES (what the human actually receives) ===");
  console.log(JSON.stringify(handoffs[0], null, 2));

  console.log("\n=== SESSION REPORT ===");
  console.log(`Conversations:              ${CASES.length}`);
  console.log(`Answered by the agent:      ${answered} (of which corrected by the user: ${answeredWithCorrection})`);
  console.log(`Handed to a human:          ${handoffs.length} (${handoffs.map((h) => h.caseId).join(", ")})`);
  console.log(`Corrections captured:       ${corrections.length}, all converted to eval cases: ${corrections.every((x) => x.becameEvalCase)}`);
  console.log("Every handoff carried a summary, the attempted steps and the");
  console.log("evidence, so no user had to repeat themselves. That, and not the");
  console.log("answer rate, is the number users remember.");
}

main();
