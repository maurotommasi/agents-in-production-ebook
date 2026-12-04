// audit.ts
// Append-only audit log with a hash chain. Every entry stores the
// SHA-256 hash of the previous entry plus its own content, so editing,
// deleting or reordering a stored line breaks every later hash and
// verify() reports the first broken entry. It does not stop an
// attacker who rewrites the whole file and recomputes the chain,
// which is why production systems also ship each hash to storage
// the agent cannot reach.
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
export interface AuditEvent {
  actor: string;    // who acted: a user id, a service name, "agent:refunds"
  action: string;   // what happened: "refund.approved", "tool.call"
  target: string;   // what it acted on: an order id, a ticket id
  details?: string; // short context, already redacted before it gets here
}
export interface AuditEntry extends AuditEvent {
  ts: string;       // ISO timestamp, set by the log, not the caller
  prevHash: string; // hash of the previous entry, "GENESIS" for the first
  hash: string;     // hash of prevHash + this entry's content
}
const GENESIS = "GENESIS";
function hashEntry(e: Omit<AuditEntry, "hash">): string {
  const parts = [e.prevHash, e.ts, e.actor, e.action, e.target, e.details ?? ""];
  return createHash("sha256").update(parts.join("|")).digest("hex");
}
export class AuditLog {
  private lastHash: string = GENESIS;
  constructor(private readonly filePath: string) {
    // Resume the chain if the file already has entries, so a restart
    // continues the same chain instead of forking a second one.
    try {
      const lines = readFileSync(filePath, "utf8").trim().split("\n").filter(Boolean);
      if (lines.length > 0) {
        const last = JSON.parse(lines[lines.length - 1]) as AuditEntry;
        this.lastHash = last.hash;
      }
    } catch {
      this.lastHash = GENESIS; // no file yet: start a fresh chain
    }
  }
  append(event: AuditEvent): AuditEntry {
    const base: Omit<AuditEntry, "hash"> = {
      ts: new Date().toISOString(),
      actor: event.actor,
      action: event.action,
      target: event.target,
      details: event.details,
      prevHash: this.lastHash,
    };
    const entry: AuditEntry = { ...base, hash: hashEntry(base) };
    appendFileSync(this.filePath, JSON.stringify(entry) + "\n");
    this.lastHash = entry.hash;
    return entry;
  }
}
// Replay a log file and check every link in the chain. Returns
// ok: true when the whole file checks out, or the index and reason
// of the first entry that does not.
export interface VerifyResult {
  ok: boolean;
  checked: number;
  brokenAt?: number;
  reason?: string;
}
export function verify(filePath: string): VerifyResult {
  const lines = readFileSync(filePath, "utf8").trim().split("\n").filter(Boolean);
  let prevHash = GENESIS;
  for (let i = 0; i < lines.length; i++) {
    let entry: AuditEntry;
    try {
      entry = JSON.parse(lines[i]) as AuditEntry;
    } catch {
      return { ok: false, checked: i, brokenAt: i, reason: "line is not valid JSON" };
    }
    if (entry.prevHash !== prevHash) {
      return { ok: false, checked: i, brokenAt: i, reason: "prevHash does not match the previous entry" };
    }
    const { hash, ...rest } = entry;
    if (hashEntry(rest) !== hash) {
      return { ok: false, checked: i, brokenAt: i, reason: "entry content does not match its stored hash" };
    }
    prevHash = hash;
  }
  return { ok: true, checked: lines.length };
}
