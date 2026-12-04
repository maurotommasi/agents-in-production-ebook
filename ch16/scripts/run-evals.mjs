// Offline eval gate for the support agent prompt.
//
// What it does, in plain terms:
//   1. Reads the prompt record (prompts/support-agent.json). The record
//      carries the prompt version, the pinned model and the prompt text.
//   2. Reads the golden set (evals/golden.jsonl). Each case holds a user
//      question, the answer recorded for this prompt version in an offline
//      session, and two phrase lists: required and forbidden.
//   3. Scores every case with a deterministic check. A case passes when
//      every required phrase is present in the recorded answer and no
//      forbidden phrase is present. No model is called, so the gate runs
//      anywhere, costs nothing and gives the same result every time.
//   4. Writes eval-report.json and exits non-zero when the aggregate
//      score falls below the threshold, which is what stops the pipeline.
//
// In production the recorded answers come from a real model run against
// the golden set. The scoring step stays the same; only the source of the
// answers changes. Run it with: node scripts/run-evals.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const THRESHOLD = 0.9;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function loadJsonl(path) {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

function checkCase(testCase) {
  const answer = testCase.recordedAnswer.toLowerCase();
  const missingRequired = testCase.required.filter(
    (phrase) => !answer.includes(phrase.toLowerCase())
  );
  const foundForbidden = testCase.forbidden.filter((phrase) =>
    answer.includes(phrase.toLowerCase())
  );
  return {
    id: testCase.id,
    passed: missingRequired.length === 0 && foundForbidden.length === 0,
    missingRequired,
    foundForbidden,
  };
}

function main() {
  const prompt = loadJson(join(root, "prompts", "support-agent.json"));
  if (!prompt.version || !prompt.text || !prompt.model) {
    console.error("Prompt record is missing version, model or text.");
    process.exit(2);
  }

  const cases = loadJsonl(join(root, "evals", "golden.jsonl"));
  const results = cases.map(checkCase);
  const passed = results.filter((r) => r.passed).length;
  const score = cases.length === 0 ? 0 : passed / cases.length;

  const report = {
    promptName: prompt.name,
    promptVersion: prompt.version,
    model: prompt.model,
    generatedAt: new Date().toISOString(),
    threshold: THRESHOLD,
    totalCases: cases.length,
    passedCases: passed,
    score: Number(score.toFixed(4)),
    cases: results,
  };
  writeFileSync(join(root, "eval-report.json"), JSON.stringify(report, null, 2) + "\n");

  for (const r of results) {
    console.log(`${r.passed ? "PASS" : "FAIL"}  ${r.id}`);
    for (const phrase of r.missingRequired) console.log(`      missing required phrase: "${phrase}"`);
    for (const phrase of r.foundForbidden) console.log(`      found forbidden phrase: "${phrase}"`);
  }
  console.log(
    `Score ${report.score} (${passed}/${cases.length} cases), threshold ${THRESHOLD}`
  );

  if (score < THRESHOLD) {
    console.error("Eval gate failed. The prompt does not ship.");
    process.exit(1);
  }
  console.log("Eval gate passed.");
}

main();
