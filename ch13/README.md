# Chapter 13 code: review-bot.ts

A pull request review bot in one TypeScript file: a unified-diff parser, four repository rules enforced as deterministic code, and a test-skeleton generator for new functions. The sample PR is embedded in the file so the program runs offline; in production the diff arrives from your Git host's API.

## Setup

You need Node.js 22 or newer (for built-in TypeScript support). No dependencies.

## Run

```
node review-bot.ts
```

## What you should see

Verdict: REQUEST CHANGES, with three blocking findings on the sample PR:

- `no-debug-output` at src/pricing.ts:18, a console.log in shipped code.
- `tests-for-src-changes`, source changed with no test changes in the PR.
- `migration-needs-rollback`, the new migration has no rollback section.

The bot then prints the draft test file it generates for the new `applyDiscount` function: real structure, honest TODOs where only a human can know the expected values. The `pr-size` rule (warn past 400 added lines) does not fire on this PR.

To try your own PR: replace the `DIFF` constant with a real unified diff and run again. New team rules are new entries in the `RULES` list, each with its own test.
