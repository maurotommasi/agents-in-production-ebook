// demo.ts
// A fake agent action, end to end: redact the note before it is stored
// or sent anywhere, write audit entries for the action, verify the
// chain, then tamper with a copy of the log and watch verify catch it.
//
// Run: npm install && npm run build && npm start

import { copyFileSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { redactPII } from "./redact";
import { AuditLog, verify } from "./audit";

const LOG = "audit.log";
const TAMPERED = "audit-tampered.log";

// Start clean so every run shows the same story.
rmSync(LOG, { force: true });
rmSync(TAMPERED, { force: true });

// 1. The agent proposes a refund. Its working note holds raw customer
// data, the way real agent notes do when nobody stops them.
const note =
  "Customer Ana Ruiz (ana.ruiz@example.com) asked for a refund of 59.99. " +
  "Card on file 4242 4242 4242 4242, phone +1 415 555 0132, " +
  "payout to account number 88342100712. Order ORD-1042.";

// 2. Redact before the note is stored, logged or sent to a provider.
// The audit log records what was found, never the values themselves.
const redacted = redactPII(note);
console.log("Original note (stays inside this process only):");
console.log(" ", note);
console.log("\nRedacted note (this is what may leave the building):");
console.log(" ", redacted.text);
console.log("\nFindings:", JSON.stringify(redacted.findings));

// 3. Write audit entries for the decision and the tool call.
const log = new AuditLog(LOG);
const e1 = log.append({
  actor: "agent:support",
  action: "refund.proposed",
  target: "ORD-1042",
  details: `redactions: ${redacted.findings.map((f) => `${f.type} x${f.count}`).join(", ")}`,
});
const e2 = log.append({
  actor: "agent:support",
  action: "tool.call",
  target: "payments.refund",
  details: "amount 59.99 USD, within agent limit, no approval needed",
});
const e3 = log.append({
  actor: "human:marta",
  action: "refund.reviewed",
  target: "ORD-1042",
  details: "spot check, decision accepted",
});
console.log("\nAudit entries written:");
for (const e of [e1, e2, e3]) {
  console.log(`  ${e.ts} ${e.actor} ${e.action} -> ${e.target} [hash ${e.hash.slice(0, 12)}...]`);
}

// 4. Verify the untouched log.
const good = verify(LOG);
console.log(`\nVerify ${LOG}: ok=${good.ok}, checked=${good.checked} entries`);

// 5. Tamper: copy the log and quietly change one stored detail, the
// way someone covering their tracks would. Then verify the copy.
copyFileSync(LOG, TAMPERED);
const lines = readFileSync(TAMPERED, "utf8").trim().split("\n");
const entry = JSON.parse(lines[1]);
entry.details = "amount 5999.00 USD, within agent limit, no approval needed";
lines[1] = JSON.stringify(entry);
writeFileSync(TAMPERED, lines.join("\n") + "\n");

const bad = verify(TAMPERED);
console.log(`Verify ${TAMPERED}: ok=${bad.ok}, broken at entry ${bad.brokenAt}: ${bad.reason}`);
console.log("\nThe edit was small. The chain noticed anyway. That is the whole idea.");
