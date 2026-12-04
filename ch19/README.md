# Chapter 19 code: redact PII and keep a tamper-evident audit log

Two small TypeScript programs with no runtime dependencies, only Node built-ins.

- `src/redact.ts` redacts email addresses, card numbers (confirmed with the Luhn check), phone numbers, IBANs (format check) and labelled account numbers from a string before the text is stored, logged or sent to a model provider. It returns the redacted text plus a list of findings: type, count and placeholder, never the values.
- `src/audit.ts` is an append-only audit log. Each entry in the JSONL file carries a SHA-256 hash of the previous entry hash plus its own content, so editing, deleting or reordering a stored line breaks the chain. `verify()` replays the file and reports the first broken entry.
- `src/demo.ts` ties them together: a fake refund decision with a customer email and card number in the note, redaction, three audit entries, a clean verify, then a tampered copy of the log that verify catches.

## Setup and run

```bash
npm install
npm run build
npm start
```

You need Node 18 or later. `npm start` runs `node dist/demo.js`. The demo writes `audit.log` and `audit-tampered.log` in the current folder and deletes them again at the start of the next run.

## What to try

1. Run the demo once and read `audit.log`. Every line is one JSON entry with `prevHash` and `hash` fields.
2. Open `audit.log`, change any character in the `details` field of the middle entry, save, and run a small check of your own against `verify()` from `src/audit.ts` (or just re-run the demo's tamper step by pointing it at your edited file). The chain reports that entry as broken.
3. Add your own test strings to the note in `demo.ts`: a card number with one digit changed (Luhn fails, so it is left alone), a German IBAN, a phone number in a different format. Watch which findings come back and which shapes slip through. The ones that slip through are the honest lesson: regex redaction is one layer, not a guarantee.
4. Delete the first line of `audit.log` instead of editing it. Verify still fails, one entry later, because the `prevHash` links no longer line up.

## How it maps to the chapter

- Section 13.3 (data protection): redaction before the model call, and why findings, not values, go into the log.
- Section 13.5 (audit trails): what to log for every agent action, and hash chaining so entries cannot be quietly edited.
- The PITFALL box: logging full prompts with customer PII into a general log platform. This code is the smaller, safer habit that replaces it.
