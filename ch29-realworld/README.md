# Chapter 29 code: transaction_monitor.py

A teaching model of a bank transaction monitoring pipeline, from Chapter 29
of "Agents in Production" (AI in the Real World). One file, no dependencies,
Python 3.10 or later.

## Run it

```bash
python3 transaction_monitor.py
```

## What it does

Fourteen demo payments flow through the pipeline in arrival order:

1. **Hard rules** run first. A payment to a sanctioned country is blocked.
   Amounts at or above the reporting threshold, a structuring pattern
   (repeated payments just under the threshold) and high velocity go to the
   review queue with the rule named.
2. **A model score** (fixed weights and a sigmoid in this file; a trained
   model behind the same interface in production) scores behavioural
   features: amount versus the account's own history, new payee, unknown
   device, foreign destination, risky category, night hours.
3. **A decision**: clear, review or block. The model can only queue. Only
   rules block.
4. **A human review queue**, sorted by score, every item carrying its
   reasons. A simulated reviewer closes the loop and the outcomes are
   counted, because in production those outcomes are tomorrow's training
   labels.

## Expected output (abridged; run it for the full text)

```text
=== Decisions, in arrival order ===
t01  CLEAR   score 0.08       82.40 EUR  acct acct-100
t02  REVIEW  score 0.58    1,150.00 EUR  acct acct-100
t04  REVIEW  score 1.00    4,800.00 EUR  acct acct-300
t09  REVIEW  score 0.51    9,100.00 USD  acct acct-400
         - structuring pattern: 3 earlier payments today sit just under the reporting threshold
t10  BLOCK   score 0.23      250.00 EUR  acct acct-500
         - destination country KP is on the sanctions list
t11  REVIEW  score 0.41   24,000.00 EUR  acct acct-600

=== Summary ===
transactions: 14   cleared automatically: 7   queued for humans: 6   blocked by rule: 1
in queue: 3 truly bad, 3 false positives
truly bad payments that cleared untouched: 3 ['t07', 't08', 't06']
```

## The honest bit

The first three structuring payments clear, because a streaming rule can
only see the pattern once it exists. The fourth payment trips the rule and
the investigation then pulls the earlier three. Real systems add an
end-of-day pattern sweep for exactly this reason. The demo leaves the miss
visible on purpose: a monitoring system you cannot see failing is worse
than one whose misses are printed in its own summary.

## Files

- `transaction_monitor.py`: the whole pipeline, demo data included.
