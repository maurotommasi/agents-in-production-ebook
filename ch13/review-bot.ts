// review-bot.ts
// A pull request review bot in one file: it parses a unified diff, applies
// the repository's written rules to it, generates a test skeleton for the
// new function the PR adds, and prints a structured review a human can act
// on. The diff is embedded so the program runs offline; in production the
// diff arrives from your Git host's API and nothing else changes.
//
// The design rule this file demonstrates: the bot enforces rules and drafts
// tests, and a human still merges. Every check here is deterministic code,
// not a model opinion, which is why its comments can block a merge.
//
// Run:  node review-bot.ts

// ------------------------------------------------------------- sample PR

const DIFF = `diff --git a/src/pricing.ts b/src/pricing.ts
--- a/src/pricing.ts
+++ b/src/pricing.ts
@@ -12,6 +12,18 @@ export function subtotal(items: Item[]): number {
   return items.reduce((sum, item) => sum + item.price * item.qty, 0);
 }
 
+export function applyDiscount(total: number, code: string): number {
+  const rates: Record<string, number> = { WELCOME10: 0.10, VIP25: 0.25 };
+  const rate = rates[code] ?? 0;
+  console.log("applying discount", code, rate);
+  return Math.round(total * (1 - rate) * 100) / 100;
+}
+
 export function tax(amount: number, region: string): number {
diff --git a/db/migrations/0042_add_discount_codes.sql b/db/migrations/0042_add_discount_codes.sql
--- a/db/migrations/0042_add_discount_codes.sql
+++ b/db/migrations/0042_add_discount_codes.sql
@@ -0,0 +1,4 @@
+CREATE TABLE discount_codes (
+  code TEXT PRIMARY KEY,
+  rate NUMERIC NOT NULL
+);
`;

// ------------------------------------------------------------ diff parsing

interface ChangedFile {
  path: string;
  addedLines: { lineNo: number; text: string }[];
}

function parseDiff(diff: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  let current: ChangedFile | null = null;
  let lineNo = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ b/")) {
      current = { path: line.slice(6), addedLines: [] };
      files.push(current);
      lineNo = 0;
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (hunk) {
      lineNo = parseInt(hunk[1], 10) - 1;
      continue;
    }
    if (!current) continue;
    if (line.startsWith("+") && !line.startsWith("+++")) {
      lineNo++;
      current.addedLines.push({ lineNo, text: line.slice(1) });
    } else if (!line.startsWith("-")) {
      lineNo++;
    }
  }
  return files;
}

// ------------------------------------------------------------------ rules

interface Finding {
  rule: string;
  severity: "block" | "warn";
  file: string;
  line?: number;
  message: string;
}

interface Rule {
  name: string;
  check: (files: ChangedFile[]) => Finding[];
}

// The rules live in one list, in plain code, versioned with the repo. A new
// team rule is a new entry here plus a test, never a prompt edit.
const RULES: Rule[] = [
  {
    name: "no-debug-output",
    check(files) {
      const out: Finding[] = [];
      for (const f of files) {
        for (const l of f.addedLines) {
          if (/\bconsole\.log\(/.test(l.text)) {
            out.push({
              rule: "no-debug-output", severity: "block", file: f.path, line: l.lineNo,
              message: "console.log in shipped code. Use the structured logger, or remove it.",
            });
          }
        }
      }
      return out;
    },
  },
  {
    name: "tests-for-src-changes",
    check(files) {
      const srcChanged = files.some((f) => f.path.startsWith("src/") && f.path.endsWith(".ts"));
      const testChanged = files.some((f) => f.path.includes(".test.") || f.path.startsWith("tests/"));
      if (srcChanged && !testChanged) {
        return [{
          rule: "tests-for-src-changes", severity: "block", file: "src/",
          message: "Source changed with no test changes in this PR. Add tests, or link the existing suite that covers this path.",
        }];
      }
      return [];
    },
  },
  {
    name: "migration-needs-rollback",
    check(files) {
      const out: Finding[] = [];
      for (const f of files) {
        if (!f.path.includes("migrations/")) continue;
        const body = f.addedLines.map((l) => l.text).join("\n").toLowerCase();
        if (!body.includes("rollback")) {
          out.push({
            rule: "migration-needs-rollback", severity: "block", file: f.path,
            message: "Migration has no rollback section. Every migration in this repo ships with the SQL that undoes it.",
          });
        }
      }
      return out;
    },
  },
  {
    name: "pr-size",
    check(files) {
      const added = files.reduce((n, f) => n + f.addedLines.length, 0);
      if (added > 400) {
        return [{
          rule: "pr-size", severity: "warn", file: "(whole PR)",
          message: `${added} added lines. Review quality falls off a cliff past 400; split this PR.`,
        }];
      }
      return [];
    },
  },
];

// ------------------------------------------------------- test skeleton gen

// For each new exported function in the diff, draft the test file a reviewer
// would otherwise have to nag for. The skeleton contains real structure and
// honest TODOs: the bot does not invent expected values it cannot know.
function testSkeleton(files: ChangedFile[]): string {
  const blocks: string[] = [];
  for (const f of files) {
    if (!f.path.startsWith("src/") || f.path.includes(".test.")) continue;
    for (const l of f.addedLines) {
      const m = l.text.match(/export function (\w+)\(([^)]*)\)/);
      if (!m) continue;
      const [, fn, params] = m;
      const args = params.split(",").map((p) => p.trim().split(":")[0]).filter(Boolean);
      blocks.push(
        `describe("${fn}", () => {\n` +
        `  it("handles the documented happy path", () => {\n` +
        `    // TODO: choose inputs with a known correct result\n` +
        `    expect(${fn}(${args.join(", ")})).toBe(/* TODO: expected */);\n` +
        `  });\n\n` +
        `  it("handles invalid input without throwing", () => {\n` +
        `    // TODO: pass the worst input this function can receive\n` +
        `    expect(() => ${fn}(${args.map(() => "undefined as never").join(", ")})).not.toThrow();\n` +
        `  });\n});`
      );
    }
  }
  if (blocks.length === 0) return "";
  return `import { describe, it, expect } from "vitest";\n\n${blocks.join("\n\n")}\n`;
}

// -------------------------------------------------------------------- run

const files = parseDiff(DIFF);
const findings = RULES.flatMap((r) => r.check(files));
const blockers = findings.filter((f) => f.severity === "block");

console.log("== Review: PR adds applyDiscount + discount_codes migration");
console.log(`Files changed: ${files.map((f) => f.path).join(", ")}`);
console.log(`Verdict: ${blockers.length > 0 ? "REQUEST CHANGES" : "APPROVE"} (${blockers.length} blocking, ${findings.length - blockers.length} warnings)\n`);
for (const f of findings) {
  console.log(`  [${f.severity.toUpperCase()}] ${f.rule} at ${f.file}${f.line ? ":" + f.line : ""}`);
  console.log(`         ${f.message}`);
}
const skeleton = testSkeleton(files);
if (skeleton) {
  console.log("\n== Draft test file the bot attaches for the author to complete");
  console.log(skeleton.split("\n").map((l) => "  " + l).join("\n"));
}
console.log("What the bot did not do: judge whether a 25 percent VIP discount is a");
console.log("good business decision, or whether the rounding is fair. Rules and");
console.log("skeletons are mechanical, so they are automated. Judgement stays human.");
