# Project 4: Back-Office Document Agent

Reference implementation for Project 4 of *Agents in Production* (Part IV).
The agent receives invoices and claims, extracts the fields, sends anything
it is unsure about to a human, validates every document against hard rules
(totals, tax IDs, duplicates, purchase order match, bank detail changes),
posts clean documents straight through to the ERP, routes the rest to an
exception queue with reasons attached, and writes a hash chained audit
record for every action.

## Files

- `document_agent.py`, the whole system in one file: extractor interface
  and rule based implementation, validation rule pack, confidence gate,
  exception routing, demo reviewer, ERP posting, hash chained audit trail,
  and five fixture documents that cover the paths that matter.

## Setup

You need Python 3.11 or newer. The program uses only the standard library,
so there is nothing to install.

```bash
python3 --version   # should print 3.11 or higher
```

## Run

```bash
python3 document_agent.py
```

## Expected output

The demo processes five documents and prints their outcomes, the postings
made, and the full audit trail:

```
--- Document outcomes ---
doc-001  posted
doc-002  rejected
doc-003  rejected
doc-004  held
doc-005  posted
```

What to look for:

- doc-001 is a clean invoice: it validates and posts straight through.
- doc-002 has a supplier arithmetic error (subtotal plus VAT does not
  equal the printed total), so it is returned to the supplier.
- doc-003 is the same invoice as doc-001 sent a second time; the
  duplicate rule catches it before a second payment can happen.
- doc-004 carries a bank account that differs from the vendor master.
  That is a known fraud pattern, so the document is held for a callback
  verification and never posted by the agent.
- doc-005 is a photographed claim where the amount was extracted with
  confidence 0.61, below the 0.85 threshold. A clerk confirms the field
  from the page image, the document revalidates, and only then it posts.
- The run ends with 21 audit records and `Chain verification: PASS`.
  Editing or deleting any record would break the chain and fail the check.

## Swapping in a real model

The extractor sits behind a small interface: anything that takes a
`Document` and returns an `ExtractedDocument` with a confidence score per
field can replace `RuleBasedExtractor`. In production that is a vision
model reading the page image. The validation rules, the routing, the
reviewer workflow and the audit trail do not change, because none of them
trust the extractor: they check its output.
