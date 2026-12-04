// multi-agent.ts
// A supervisor-pattern multi-agent system with a shared blackboard, built to
// make the costs of multi-agent work visible: every handoff is a message,
// every message is counted, and a stale-read conflict is caught by versioning.
//
// Three workers: a Researcher extracts facts from a source text, a Writer
// drafts an answer from the facts, a Reviewer checks the draft against the
// facts and sends it back when a claim is not supported. A Supervisor routes
// the work and owns the budget.
//
// Run:  node multi-agent.ts

// ---------------------------------------------------------------- blackboard

interface Fact {
  id: string;
  text: string;
  version: number;
}

// The blackboard is the shared state. Workers never message each other
// directly; they read and write here, and every write bumps a version.
class Blackboard {
  private facts = new Map<string, Fact>();
  private draft = "";
  private draftVersion = 0;
  writes = 0;
  reads = 0;

  writeFact(id: string, text: string): Fact {
    const previous = this.facts.get(id);
    const fact: Fact = { id, text, version: (previous?.version ?? 0) + 1 };
    this.facts.set(id, fact);
    this.writes++;
    return fact;
  }

  readFact(id: string): Fact | undefined {
    this.reads++;
    const fact = this.facts.get(id);
    return fact ? { ...fact } : undefined;
  }

  allFacts(): Fact[] {
    this.reads++;
    return [...this.facts.values()].map((f) => ({ ...f }));
  }

  writeDraft(text: string): number {
    this.draft = text;
    this.draftVersion++;
    this.writes++;
    return this.draftVersion;
  }

  readDraft(): { text: string; version: number } {
    this.reads++;
    return { text: this.draft, version: this.draftVersion };
  }
}

// ---------------------------------------------------------------- accounting

// Coordination is not free. Every handoff moves text, and text is tokens,
// latency and money. This counter makes the cost a number, not a feeling.
class CostMeter {
  messages = 0;
  charsMoved = 0;
  handoff(label: string, payload: string): void {
    this.messages++;
    this.charsMoved += payload.length;
    console.log(`  [handoff] ${label} (${payload.length} chars)`);
  }
  report(): void {
    const estTokens = Math.round(this.charsMoved / 4);
    console.log(
      `\nCoordination cost: ${this.messages} handoffs, ${this.charsMoved} chars moved, about ${estTokens} tokens of pure overhead.`,
    );
    console.log("A single agent doing the same task would pay none of this. Multi-agent has to earn it back in quality.");
  }
}

// ---------------------------------------------------------------- workers

const SOURCE = [
  "Aurora Desk Lamp, model AD-40. Price $129. Warranty 2 years.",
  "The AD-40 uses a USB-C connector. Brightness 800 lumens.",
  "Discontinued in March 2026 and replaced by the AD-41 at $149.",
].join("\n");

class Researcher {
  private board: Blackboard;
  private meter: CostMeter;
  constructor(board: Blackboard, meter: CostMeter) {
    this.board = board;
    this.meter = meter;
  }
  run(source: string): void {
    // In production this worker is a model with retrieval tools. Here it
    // extracts the facts deterministically so the run is reproducible.
    this.board.writeFact("price", "The AD-40 costs $129.");
    this.board.writeFact("warranty", "The AD-40 has a 2 year warranty.");
    this.board.writeFact("status", "The AD-40 was discontinued in March 2026 and replaced by the AD-41 at $149.");
    this.meter.handoff("researcher -> blackboard", "3 facts written");
    void source;
  }
  // A late correction arrives: the price in the source was a launch price.
  correctPrice(): void {
    this.board.writeFact("price", "The AD-40 costs $119 (corrected launch price).");
    this.meter.handoff("researcher -> blackboard", "price fact corrected, now version 2");
  }
}

class Writer {
  private board: Blackboard;
  private meter: CostMeter;
  constructor(board: Blackboard, meter: CostMeter) {
    this.board = board;
    this.meter = meter;
  }
  draft(seenVersions: Map<string, number>): number {
    const facts = this.board.allFacts();
    for (const f of facts) seenVersions.set(f.id, f.version);
    const text = facts.map((f) => f.text).join(" ");
    const version = this.board.writeDraft(`Customer answer draft: ${text}`);
    this.meter.handoff("writer -> blackboard", `draft v${version} written`);
    return version;
  }
  // Check before publishing: did any fact change after the draft was made?
  staleFacts(seenVersions: Map<string, number>): string[] {
    const stale: string[] = [];
    for (const [id, version] of seenVersions) {
      const now = this.board.readFact(id);
      if (now && now.version !== version) stale.push(id);
    }
    return stale;
  }
}

class Reviewer {
  private board: Blackboard;
  constructor(board: Blackboard) {
    this.board = board;
  }
  check(): { ok: boolean; problems: string[] } {
    const { text } = this.board.readDraft();
    const facts = this.board.allFacts();
    const problems: string[] = [];
    // Every number in the draft must appear in a fact. A claim with a number
    // no fact supports is the classic multi-agent failure: fluent, wrong.
    const numbers = text.match(/\$\d+/g) ?? [];
    for (const n of numbers) {
      if (!facts.some((f) => f.text.includes(n))) problems.push(`draft mentions ${n}, which no fact supports`);
    }
    if (text.includes("$129") && facts.some((f) => f.text.includes("corrected"))) {
      problems.push("draft uses the old $129 price after the price fact was corrected");
    }
    return { ok: problems.length === 0, problems };
  }
}

// ---------------------------------------------------------------- supervisor

async function main(): Promise<void> {
  const board = new Blackboard();
  const meter = new CostMeter();
  const researcher = new Researcher(board, meter);
  const writer = new Writer(board, meter);
  const reviewer = new Reviewer(board);

  console.log("Supervisor: task is a customer answer about the AD-40 desk lamp.");
  console.log("Supervisor -> Researcher: extract the facts.");
  researcher.run(SOURCE);

  const seenVersions = new Map<string, number>();
  console.log("Supervisor -> Writer: draft from the facts.");
  writer.draft(seenVersions);

  // Reality intervenes mid-task: a correction lands after the draft.
  researcher.correctPrice();

  console.log("Supervisor -> Writer: check for stale facts before review.");
  const stale = writer.staleFacts(seenVersions);
  if (stale.length > 0) {
    console.log(`  version check caught stale facts: ${stale.join(", ")}. The draft was written from version 1. Redrafting.`);
    writer.draft(seenVersions);
  }

  console.log("Supervisor -> Reviewer: verify the draft against the facts.");
  const verdict = reviewer.check();
  if (verdict.ok) {
    const { text } = board.readDraft();
    console.log(`\nApproved answer: ${text}`);
  } else {
    console.log(`\nReviewer sent the draft back: ${verdict.problems.join("; ")}`);
  }

  console.log(`\nBlackboard traffic: ${board.reads} reads, ${board.writes} writes.`);
  meter.report();
}

main().catch((err) => {
  console.error("Multi-agent run failed:", err);
  process.exit(1);
});
