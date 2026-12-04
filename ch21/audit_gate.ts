// audit_gate.ts: an audit evidence and approval layer for an agent
// in a regulated setting. An append-only audit log where every entry
// carries the hash of the entry before it, so tampering is detectable;
// an approval gate that routes actions by impact tier under hard
// per-tool limits; and a verify function that walks the chain.
// No external dependencies. Timestamps come from a logical clock so
// the demo output is identical on every run; in production, stamp
// entries with the real clock and write to append-only storage.
import { createHash } from "node:crypto";

type ImpactTier = "low" | "medium" | "high";

interface ActionRequest {
  id: string; kind: string; // the tool the agent wants to call
  description: string;      // plain words, for the human approver
  tier: ImpactTier; amount: number; // money involved, 0 when none
  requestedBy: string;      // the agent identity asking
}

interface AuditEntry {
  seq: number;      // 1, 2, 3, ... never reused, never edited
  time: string;     // ISO timestamp from the logical clock
  type: string;     // ACTION_REQUESTED, APPROVED, EXECUTED, ...
  actor: string;    // agent id, or the named human approver
  detail: string;   // what happened, in plain words
  prevHash: string; // hash of the previous entry
  hash: string;     // hash of this entry
}

interface VerifyResult {
  ok: boolean; checked: number; // how many entries were walked
  firstBadSeq: number;          // first broken entry, 0 if none
  reason: string;
}

function hashEntry(e: Omit<AuditEntry, "hash">): string {
  const payload = [e.seq, e.time, e.type, e.actor, e.detail, e.prevHash].join("|");
  return createHash("sha256").update(payload).digest("hex");
}

class AuditLog {
  entries: AuditEntry[] = [];
  private tick = 0;
  private base = Date.parse("2026-11-02T09:00:00Z");
  private now(): string {
    this.tick += 1;
    return new Date(this.base + this.tick * 60_000).toISOString();
  }
  append(type: string, actor: string, detail: string): AuditEntry {
    const prevHash = this.entries.length === 0 ? "GENESIS" : this.entries[this.entries.length - 1].hash;
    const partial: Omit<AuditEntry, "hash"> = { seq: this.entries.length + 1, time: this.now(), type, actor, detail, prevHash };
    const entry: AuditEntry = { ...partial, hash: hashEntry(partial) };
    this.entries.push(entry);
    return entry;
  }
}

// Walks the chain from the first entry, recomputing every hash and
// checking every link. Any edit to a stored entry changes its
// recomputed hash and fails here.
function verifyLog(entries: AuditEntry[]): VerifyResult {
  let prevHash = "GENESIS";
  for (const e of entries) {
    if (e.prevHash !== prevHash) {
      return { ok: false, checked: e.seq, firstBadSeq: e.seq, reason: "prevHash link broken: entry does not point at the entry before it" };
    }
    const recomputed = hashEntry({ seq: e.seq, time: e.time, type: e.type, actor: e.actor, detail: e.detail, prevHash: e.prevHash });
    if (recomputed !== e.hash) {
      return { ok: false, checked: e.seq, firstBadSeq: e.seq, reason: "hash mismatch: the stored entry no longer matches its own hash" };
    }
    prevHash = e.hash;
  }
  return { ok: true, checked: entries.length, firstBadSeq: 0, reason: "chain intact, every hash and every link checks out" };
}

// Hard per-action limits, enforced by code, not by the prompt.
const LIMITS: Record<string, number> = {
  account_lookup: 0,          // reads only, no money moves
  record_update: 0,           // changes a record, no money moves
  payment_instruction: 10000, // one payment may not exceed this
};

// Human decisions for this demo, keyed by action id. In production
// these arrive from an approval queue where a named person decides;
// a missing entry means nobody approved, treated as a no.
const HUMAN_DECISIONS: Record<string, { approver: string; approved: boolean }> = {
  "act-102": { approver: "Maria Okafor, Support Operations Lead", approved: true },
  "act-103": { approver: "Daniel Osei, Payments Manager", approved: true },
  "act-104": { approver: "Daniel Osei, Payments Manager", approved: true },
};

interface GateResult { decision: "EXECUTED" | "BLOCKED"; reason: string; }

class ApprovalGate {
  private log: AuditLog;
  constructor(log: AuditLog) { this.log = log; }
  process(action: ActionRequest): GateResult {
    this.log.append("ACTION_REQUESTED", action.requestedBy,
      `${action.id} ${action.kind} tier=${action.tier} amount=${action.amount} : ${action.description}`);
    const limit = LIMITS[action.kind] ?? 0; // limit check first, all tiers
    if (action.amount > limit) {
      const reason = `amount ${action.amount} exceeds the hard limit ${limit} for ${action.kind}`;
      this.log.append("BLOCKED", "approval-gate", `${action.id} blocked: ${reason}`);
      return { decision: "BLOCKED", reason };
    }
    if (action.tier === "low") { // read-only work runs at once, still logged
      this.log.append("AUTO_APPROVED", "approval-gate", `${action.id} low impact, no human approval needed`);
      return this.execute(action, "auto-approved, low impact");
    }
    const decision = HUMAN_DECISIONS[action.id]; // medium and high need a human
    if (!decision || !decision.approved) {
      const reason = "no named human approval on record";
      this.log.append("BLOCKED", "approval-gate", `${action.id} blocked: ${reason}`);
      return { decision: "BLOCKED", reason };
    }
    this.log.append("HUMAN_APPROVED", decision.approver, `${action.id} approved by ${decision.approver}`);
    return this.execute(action, `approved by ${decision.approver}`);
  }
  private execute(action: ActionRequest, how: string): GateResult {
    // A real system calls the tool here, through the tool gateway.
    this.log.append("EXECUTED", action.requestedBy, `${action.id} ${action.kind} executed (${how})`);
    return { decision: "EXECUTED", reason: how };
  }
}

// Demo run
const log = new AuditLog();
log.append("SYSTEM_START", "audit-gate", "agent session started, policy pack v14, model pinned support-llm-2026-09");
const gate = new ApprovalGate(log);
const actions: ActionRequest[] = [
  { id: "act-101", kind: "account_lookup", tier: "low", amount: 0, requestedBy: "payments-support-agent", description: "Look up the status of payment PAY-8841 for a customer query" },
  { id: "act-102", kind: "record_update", tier: "medium", amount: 0, requestedBy: "payments-support-agent", description: "Correct the beneficiary name spelling on account record C-2210" },
  { id: "act-103", kind: "payment_instruction", tier: "high", amount: 4500, requestedBy: "payments-support-agent", description: "Release a held payment of 4500 to a verified beneficiary" },
  { id: "act-104", kind: "payment_instruction", tier: "high", amount: 12000, requestedBy: "payments-support-agent", description: "Release a held payment of 12000 to a verified beneficiary" },
];
console.log("=== Approval decisions ===");
for (const action of actions) {
  const result = gate.process(action);
  console.log(`${action.id} ${action.kind} [${action.tier}] -> ${result.decision} (${result.reason})`);
}
console.log("\n=== Audit log ===");
for (const e of log.entries) {
  console.log(`#${e.seq} ${e.time} ${e.type} by ${e.actor}`);
  console.log(`    ${e.detail}`);
  console.log(`    hash ${e.hash.slice(0, 16)}... prev ${e.prevHash.slice(0, 16)}...`);
}
console.log("\n=== Verification of the evidence log ===");
const good = verifyLog(log.entries);
console.log(`intact log: ok=${good.ok}, entries checked=${good.checked}, ${good.reason}`);
console.log("\n=== Tamper test ===");
console.log("An entry is quietly edited after the fact: the 4500 payment becomes 9500.");
const tampered: AuditEntry[] = log.entries.map((e) => ({ ...e }));
const target = tampered.find((e) => e.detail.includes("amount=4500"));
if (target) { target.detail = target.detail.replace("amount=4500", "amount=9500"); }
const bad = verifyLog(tampered);
console.log(`tampered log: ok=${bad.ok}, first bad entry=#${bad.firstBadSeq}, ${bad.reason}`);
console.log("The edit is caught without reading a single business record: the hashes no longer agree.");
