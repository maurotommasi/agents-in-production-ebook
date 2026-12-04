# Chapter 4 code: llm_client.py

A small production-style LLM client in pure Python 3 standard library.
It runs fully offline. A deterministic `MockProvider` simulates a real
LLM provider, so no API key and no network are needed.

## What it shows

- A `Provider` interface, so real providers can be swapped in later.
- A `MockProvider` that simulates an LLM, including one malformed reply:
  prose wrapped around JSON, which forces the repair path to run.
- Structured output: ask for JSON, validate it with a hand-written schema
  check (`validate_invoice`), and retry with a repair prompt when
  validation fails.
- A tool registry with two real tools: `convert_currency` (fixed example
  rates) and `lookup_ticket` (in-memory ticket dict), plus a tool-calling
  loop where the model requests a tool, the client runs it, and the result
  is fed back to the model.
- Token and cost accounting printed at the end. Token counts come from the
  mock provider. Costs use an example price table in the code, labelled as
  example prices only.

## Setup

You need Python 3.10 or newer. There is nothing to install.

```bash
cd code/ch04
python3 --version
```

## Run

```bash
python3 llm_client.py
```

## Expected output

This is the real output from running the program:

```text
=== Demo 1: structured output with repair ===
  validation failed (attempt 1): ['reply is not valid JSON only: Expecting value: line 1 column 1 (char 0)']
  parsed invoice: {'vendor': 'Acme Office Supplies', 'total': 1240.5, 'currency': 'EUR', 'due_date': '2026-01-15'}

=== Demo 2: tool calling, currency ===
  tool call: convert_currency({'amount': 250.0, 'from_currency': 'EUR', 'to_currency': 'USD'})
  tool result: {'amount_from': 250.0, 'from_currency': 'EUR', 'amount_to': 270.0, 'to_currency': 'USD', 'rate': 1.08}
  final answer: 250.0 EUR is 270.0 USD at a rate of 1.08.

=== Demo 3: tool calling, ticket lookup ===
  tool call: lookup_ticket({'ticket_id': 'SUP-1042'})
  tool result: {'id': 'SUP-1042', 'title': 'Login fails on mobile', 'status': 'open', 'priority': 'high', 'owner': 'Priya', 'found': True}
  final answer: Ticket SUP-1042 (Login fails on mobile) is open, priority high, owned by Priya.

=== Usage and cost (example prices) ===
  calls: 6
  prompt tokens: 299
  completion tokens: 153
  total tokens: 452
  estimated cost: $0.003192 USD
  prices used (example only): mock-1 input $0.003 / 1k tokens, output $0.015 / 1k tokens
```

Demo 1 fails validation once, on purpose, then succeeds after the repair
prompt. Demos 2 and 3 each take two provider calls: one that requests the
tool, and one that turns the tool result into the final answer. That is why
the usage total is 6 calls.
