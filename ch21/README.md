# Chapter 21 code: audit evidence and approval gate

`audit_gate.ts` is a complete, dependency-free TypeScript program that
builds the control layer Chapter 21 describes: an append-only audit log
where every entry is hash-chained to the entry before it, an approval
gate that routes agent actions by impact tier, and a verify function
that walks the chain and reports whether the evidence log is intact.

## Setup

You need Node.js. There are no packages to install and no build step.

This machine runs Node v24.22.1, which strips TypeScript types and
runs `.ts` files directly, as long as the file sticks to erasable
syntax (plain types and interfaces, no enums and no constructor
parameter properties). The program is written that way on purpose.

## Run

```bash
cd code/ch21
node audit_gate.ts
```

On Node 20 or 22, which cannot run `.ts` files directly, compile first
with any TypeScript compiler and run the output, for example:

```bash
npx tsc audit_gate.ts --module nodenext --target es2022 --outDir dist
node dist/audit_gate.js
```

## What the demo does

Four sample actions go through the gate:

- `act-101`, a low impact account lookup: auto-approved, executed.
- `act-102`, a medium impact record update: executed after approval
  by a named human, Maria Okafor, Support Operations Lead.
- `act-103`, a high impact payment of 4500: executed after approval
  by Daniel Osei, Payments Manager.
- `act-104`, a high impact payment of 12000: blocked, because it
  exceeds the hard per-action limit of 10000 for payment
  instructions, even though a human approved it. Limits are enforced
  by code and sit above approvals.

The program then prints the full audit log, verifies the chain, and
runs a tamper test: one stored entry is edited (the 4500 payment
becomes 9500) and verification fails on that entry.

Timestamps come from a logical clock starting at
2026-11-02T09:00:00Z, one minute per entry, so the output below is
identical on every run. In production, stamp entries with the real
clock and write them to append-only storage.

## Expected output

```text
=== Approval decisions ===
act-101 account_lookup [low] -> EXECUTED (auto-approved, low impact)
act-102 record_update [medium] -> EXECUTED (approved by Maria Okafor, Support Operations Lead)
act-103 payment_instruction [high] -> EXECUTED (approved by Daniel Osei, Payments Manager)
act-104 payment_instruction [high] -> BLOCKED (amount 12000 exceeds the hard limit 10000 for payment_instruction)

=== Audit log ===
#1 2026-11-02T09:01:00.000Z SYSTEM_START by audit-gate
    agent session started, policy pack v14, model pinned support-llm-2026-09
    hash fd3286085e409180... prev GENESIS...
#2 2026-11-02T09:02:00.000Z ACTION_REQUESTED by payments-support-agent
    act-101 account_lookup tier=low amount=0 : Look up the status of payment PAY-8841 for a customer query
    hash b190ee98ef298aff... prev fd3286085e409180...
#3 2026-11-02T09:03:00.000Z AUTO_APPROVED by approval-gate
    act-101 low impact, no human approval needed
    hash b32780e309403937... prev b190ee98ef298aff...
#4 2026-11-02T09:04:00.000Z EXECUTED by payments-support-agent
    act-101 account_lookup executed (auto-approved, low impact)
    hash a9c3718ee0099558... prev b32780e309403937...
#5 2026-11-02T09:05:00.000Z ACTION_REQUESTED by payments-support-agent
    act-102 record_update tier=medium amount=0 : Correct the beneficiary name spelling on account record C-2210
    hash b360cd968460151d... prev a9c3718ee0099558...
#6 2026-11-02T09:06:00.000Z HUMAN_APPROVED by Maria Okafor, Support Operations Lead
    act-102 approved by Maria Okafor, Support Operations Lead
    hash 4ab88b4b61a968d0... prev b360cd968460151d...
#7 2026-11-02T09:07:00.000Z EXECUTED by payments-support-agent
    act-102 record_update executed (approved by Maria Okafor, Support Operations Lead)
    hash 9deab35ca60d00c8... prev 4ab88b4b61a968d0...
#8 2026-11-02T09:08:00.000Z ACTION_REQUESTED by payments-support-agent
    act-103 payment_instruction tier=high amount=4500 : Release a held payment of 4500 to a verified beneficiary
    hash 8665eab36c9018a7... prev 9deab35ca60d00c8...
#9 2026-11-02T09:09:00.000Z HUMAN_APPROVED by Daniel Osei, Payments Manager
    act-103 approved by Daniel Osei, Payments Manager
    hash 81f716ce4d9423c7... prev 8665eab36c9018a7...
#10 2026-11-02T09:10:00.000Z EXECUTED by payments-support-agent
    act-103 payment_instruction executed (approved by Daniel Osei, Payments Manager)
    hash a5e772ab55f99ae2... prev 81f716ce4d9423c7...
#11 2026-11-02T09:11:00.000Z ACTION_REQUESTED by payments-support-agent
    act-104 payment_instruction tier=high amount=12000 : Release a held payment of 12000 to a verified beneficiary
    hash 3022d031b91427c1... prev a5e772ab55f99ae2...
#12 2026-11-02T09:12:00.000Z BLOCKED by approval-gate
    act-104 blocked: amount 12000 exceeds the hard limit 10000 for payment_instruction
    hash 5a8b9133b38e8ad2... prev 3022d031b91427c1...

=== Verification of the evidence log ===
intact log: ok=true, entries checked=12, chain intact, every hash and every link checks out

=== Tamper test ===
An entry is quietly edited after the fact: the 4500 payment becomes 9500.
tampered log: ok=false, first bad entry=#8, hash mismatch: the stored entry no longer matches its own hash
The edit is caught without reading a single business record: the hashes no longer agree.
```
