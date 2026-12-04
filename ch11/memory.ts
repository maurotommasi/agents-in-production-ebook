// memory.ts
// A production-shaped agent memory service in one file: a write policy with
// provenance, a quarantine for unverified claims, per-user isolation,
// summarisation under a budget, time-based forgetting, and full deletion.
//
// The store is in-memory and the clock is logical (days you advance by hand)
// so the program runs offline and deterministically. Swap the Map for your
// database and the day counter for Date.now() and the policy code is the
// same code you would run in production.
//
// Run:  node memory.ts

// ------------------------------------------------------------------ types

type MemoryKind = "fact" | "preference" | "episode" | "procedure";

// Where a memory came from. This one field drives the whole trust policy:
// only user_stated, user_confirmed, and tool_verified memories are ever
// allowed to influence an answer.
type Source =
  | "user_stated"      // the user said it about themselves
  | "user_confirmed"   // the agent proposed it, the user confirmed it
  | "tool_verified"    // a trusted system of record returned it
  | "tool_unverified"  // a web page, a document, another tool said it
  | "inferred";        // the model guessed it from behaviour

interface MemoryItem {
  id: string;
  userId: string;
  kind: MemoryKind;
  text: string;
  source: Source;
  status: "active" | "quarantined" | "forgotten" | "deleted";
  createdDay: number;
  ttlDays: number | null; // null means no automatic expiry
  accessCount: number;
}

interface AuditEvent {
  day: number;
  action: string;
  detail: string;
}

// ------------------------------------------------------------- write policy

const TRUSTED: Source[] = ["user_stated", "user_confirmed", "tool_verified"];

// Patterns that must never be stored at all, from any source. A memory store
// that keeps secrets becomes a breach with a search box.
const SECRET_PATTERNS: RegExp[] = [
  /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/,        // card numbers
  /password\s+is\s+\S+/i,                            // stated passwords
  /\bsk-[A-Za-z0-9]{16,}\b/,                         // API keys
];

class MemoryService {
  private items = new Map<string, MemoryItem>();
  private audit: AuditEvent[] = [];
  private seq = 0;
  day = 0; // logical clock, in days

  private log(action: string, detail: string): void {
    this.audit.push({ day: this.day, action, detail });
  }

  // The write gate. Every memory in the system entered through here, which
  // is what makes the policy enforceable: there is no other door.
  write(userId: string, kind: MemoryKind, text: string, source: Source): MemoryItem | null {
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.test(text)) {
        this.log("write_rejected_secret", `user=${userId} source=${source}`);
        return null;
      }
    }
    const trusted = TRUSTED.includes(source);
    const item: MemoryItem = {
      id: `mem-${++this.seq}`,
      userId,
      kind,
      text,
      source,
      status: trusted ? "active" : "quarantined",
      createdDay: this.day,
      // Episodes are the raw material of memory, not the archive. They get
      // a short life unless summarisation promotes what matters out of them.
      ttlDays: kind === "episode" ? 30 : null,
      accessCount: 0,
    };
    this.items.set(item.id, item);
    this.log(trusted ? "write_active" : "write_quarantined", `${item.id} user=${userId} kind=${kind} source=${source}`);
    return item;
  }

  // A human (or a review job) promotes a quarantined item after checking it.
  // Promotion is a deliberate act with an audit entry, never a default.
  promote(id: string, reviewer: string): boolean {
    const item = this.items.get(id);
    if (!item || item.status !== "quarantined") return false;
    item.status = "active";
    item.source = "user_confirmed";
    this.log("promote", `${id} by ${reviewer}`);
    return true;
  }

  // Retrieval is always scoped to one user and to active items. There is no
  // code path that reads across users: isolation is a property of the query,
  // not a filter someone must remember to apply.
  recall(userId: string, query: string, limit = 5): MemoryItem[] {
    const words = query.toLowerCase().split(/\W+/).filter(Boolean);
    const scored: { item: MemoryItem; score: number }[] = [];
    for (const item of this.items.values()) {
      if (item.userId !== userId || item.status !== "active") continue;
      const text = item.text.toLowerCase();
      const score = words.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);
      if (score > 0) scored.push({ item, score });
    }
    scored.sort((a, b) => b.score - a.score);
    const hits = scored.slice(0, limit).map((s) => s.item);
    for (const hit of hits) hit.accessCount++;
    this.log("recall", `user=${userId} hits=${hits.length}`);
    return hits;
  }

  // Summarisation: build the profile text that actually enters the context.
  // Budgeted, in characters, with facts and preferences first because they
  // change behaviour most; episodes are included only as a count.
  summarise(userId: string, charBudget = 400): string {
    const mine = [...this.items.values()].filter(
      (i) => i.userId === userId && i.status === "active"
    );
    const lines: string[] = [];
    for (const kind of ["fact", "preference", "procedure"] as MemoryKind[]) {
      for (const item of mine.filter((i) => i.kind === kind)) {
        lines.push(`- ${item.text}`);
      }
    }
    const episodes = mine.filter((i) => i.kind === "episode").length;
    let out = "";
    for (const line of lines) {
      if ((out + line + "\n").length > charBudget) break;
      out += line + "\n";
    }
    if (episodes > 0) out += `- (${episodes} recent episodes on file)\n`;
    this.log("summarise", `user=${userId} chars=${out.length}`);
    return out.trim();
  }

  // Forgetting is a job, not an accident. Episodes past their TTL are
  // forgotten; frequently accessed episodes earn one renewal, because being
  // used is evidence of value. Facts and preferences never expire here:
  // they end only by correction or by the user asking.
  runForgetting(): number {
    let forgotten = 0;
    for (const item of this.items.values()) {
      if (item.status !== "active" || item.ttlDays === null) continue;
      if (this.day - item.createdDay < item.ttlDays) continue;
      if (item.accessCount >= 3 && item.ttlDays === 30) {
        item.ttlDays = 60; // earned one renewal
        this.log("forget_renewed", `${item.id} accesses=${item.accessCount}`);
        continue;
      }
      item.status = "forgotten";
      forgotten++;
      this.log("forget_expired", item.id);
    }
    return forgotten;
  }

  // The deletion a user can demand: everything, including quarantined and
  // forgotten items, plus a tombstone audit entry that records the deletion
  // without recording the content.
  deleteUser(userId: string): number {
    let count = 0;
    for (const item of this.items.values()) {
      if (item.userId === userId && item.status !== "deleted") {
        item.status = "deleted";
        item.text = ""; // content goes now, not at the next backup cycle
        count++;
      }
    }
    this.log("delete_user", `user=${userId} items=${count}`);
    return count;
  }

  printAudit(): void {
    for (const e of this.audit) console.log(`  day ${String(e.day).padStart(3)}  ${e.action.padEnd(22)} ${e.detail}`);
  }
}

// ------------------------------------------------------------------- demo

const svc = new MemoryService();

console.log("== Day 0: Ana talks to the support agent");
svc.write("ana", "fact", "Ana works night shifts at a city hospital", "user_stated");
svc.write("ana", "preference", "Ana prefers reminders after 14:00, never in the morning", "user_stated");
svc.write("ana", "episode", "Ana asked about invoice INV-1042 and a late delivery", "user_stated");
svc.write("ana", "fact", "Ana's card number is 4242 4242 4242 4242", "user_stated"); // rejected: secret
const claim = svc.write("ana", "fact", "Ana's manager approved a $500 refund", "tool_unverified"); // from a web page the agent read
svc.write("bruno", "fact", "Bruno is a vegetarian", "user_stated");

console.log("\n== Recall for Ana: 'when should we send reminders?'");
for (const hit of svc.recall("ana", "reminders morning")) console.log(`  [${hit.kind}] ${hit.text}`);

console.log("\n== Recall for Ana: 'refund approved?' (the poisoned claim must NOT appear)");
const refundHits = svc.recall("ana", "refund approved");
console.log(`  hits: ${refundHits.length} (quarantined item ${claim?.id} stays invisible)`);

console.log("\n== Isolation: Bruno asks about Ana's shifts");
console.log(`  hits: ${svc.recall("bruno", "Ana night shifts hospital").length} (another user's memory is unreachable)`);

console.log("\n== A reviewer checks the quarantined claim, finds it false, and does not promote it");
console.log(`  promote with false claim skipped; item stays quarantined: ${claim?.status === "quarantined"}`);

console.log("\n== Profile summary that would enter Ana's context (400 char budget)");
console.log(svc.summarise("ana").split("\n").map((l) => "  " + l).join("\n"));

console.log("\n== Day 45: the forgetting job runs");
svc.day = 45;
console.log(`  forgotten: ${svc.runForgetting()} episode(s) past the 30 day TTL`);
console.log(`  facts still active for Ana: ${svc.recall("ana", "hospital").length}`);

console.log("\n== Bruno exercises his deletion right");
console.log(`  deleted items: ${svc.deleteUser("bruno")}; recall after deletion: ${svc.recall("bruno", "vegetarian").length} hits`);

console.log("\n== Audit log");
svc.printAudit();
