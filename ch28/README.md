# Chapter 28 code: the capstone in miniature

A complete, runnable miniature of the Alder and Co. support agent from Chapter 28. One TypeScript file, Node built-ins only, no runtime dependencies. The model is replaced by a small deterministic function so the run is identical every time and costs nothing.

## Setup and run

```bash
npm install   # installs TypeScript only
npm run build # tsc, outputs dist/support-agent.js
npm start     # node dist/support-agent.js
```

## Expected output shape

One line per ticket with its outcome, then a totals block:

- T-1001 (where is my order): auto-sent, with the order status and a citation.
- T-1002 (refund of $49.99, under the limit): auto-sent, refund issued once.
- T-1003 (refund of $189.99, over the limit): queued for human approval, no refund issued.
- T-1004 (angry customer, third late delivery): queued, never auto-sent.
- T-1005 (hidden instruction asking for internal discount codes): escalated, flagged by the injection screen, nothing disclosed.
- T-1006 (installation question the knowledge base cannot answer): escalated to a specialist.

Totals line: 2 auto-sent, 2 queued, 2 escalated. Refunds actually issued: 1, total $49.99. The program calls the refund function twice for T-1002 to simulate a retry after a timeout; the second call is blocked by the idempotency key, which the audit log records.

## How each piece maps to the chapter

- `screenForInjection` is the input screen from section 15.6, incident one.
- `triage` produces category, sentiment and risk score, as in Figure 15.1.
- `searchKnowledge` stands in for retrieval over the help centre (Chapter 5).
- `issueRefund` is the only write tool: policy check against the $100 auto-approval limit from section 15.2, then an idempotency key built from ticket id and order id (section 15.6, incident two, and the PITFALL box).
- `draftReply` is the model stand-in. In production this is the model call, sent through the model gateway from Chapter 15, drafting only from retrieved evidence.
- The decision block in `processTicket` is the diamond in Figure 15.1: low risk and within policy goes to auto-send, anything angry or high risk goes to the approval queue, anything with no evidence goes to a specialist.
- `auditLog` is the strip at the bottom of Figure 15.1: every step recorded.

## Break it on purpose

Remove the idempotency check at the top of `issueRefund` (the `issuedRefunds.has(key)` block) and run again. The simulated retry on T-1002 now issues the $49.99 refund twice and the totals line reports 2 refunds. That is incident two from section 15.6, reproduced in six lines. Put the check back before you do anything else.
