# Chapter 25 code: streaming, confidence, corrections and the handoff package

This is the code printed in Chapter 25, "Agent UX and the Human Handoff",
of *Agents in Production* by Mauro Tommasi. It is the interface layer of
a support agent: answers stream in chunks, every answer shows its
evidence, confidence is computed from measurable signals, users can
correct the agent, and when the agent steps aside it hands the human a
complete package. Node built-ins only, no API key.

The eight conversations are scripted cases with known facts, stated as
such in the code: what is demonstrated is the decision logic and the
package, not a language model. Confidence is never the model grading its
own homework. It is computed from three signals a real system can
measure: retrieval strength (weight 0.5), tool success (0.3) and a
self-check of the answer against the evidence (0.2).

## Files

- `src/handoff.ts`: everything. The confidence formula and its bands,
  the simulated stream, the handoff decision (low confidence or a policy
  flag), the handoff package builder, and the correction log that turns
  user corrections into eval cases.

## Setup

None, beyond Node 22 or later. Nothing to install, no build step.

## Run

```bash
cd code/ch25
node src/handoff.ts
```

Sample output (abridged; the run prints all eight cases, one full
handoff package as JSON, and this report):

```
--- c-103: Resolve a date conflict
User: My delivery date shows the 12th but the email said the 10th.
Streamed in 3 chunks, first chunk at 240 ms.
Confidence 0.71 (medium). I am fairly sure, but check the highlighted part. If it is wrong, tap Correct or ask for a person.
Evidence shown: order record 9017; confirmation email
User corrected the agent: "The email promised the 10th, so the 10th is what I planned around."
Agent accepted the correction, updated the answer, and logged it.

=== SESSION REPORT ===
Conversations:              8
Answered by the agent:      5 (of which corrected by the user: 1)
Handed to a human:          3 (c-105, c-106, c-107)
Corrections captured:       1, all converted to eval cases: true
```

The three handoffs are the three different reasons an agent should step
aside: a policy limit (a refund of 480 against a limit of 250), low
confidence (0.27 on a coverage question), and a human-situation flag (a
third contact about the same unresolved problem, from an angry user).

## What to change, and what to watch

- **Move the bands.** The high band starts at 0.8 in `band`. Lower it to
  0.7 and case c-104 starts presenting itself as high confidence on a
  partial tool result. Bands are promises; price them like promises.
- **Change the weights.** Retrieval carries 0.5 in `confidence`. Give
  the tool signal the biggest weight instead and watch which cases move
  bands. The formula is a product decision, and the code makes it a
  visible one.
- **Drop the summary from the package.** Delete the `summary` field from
  the handoff package and read what is left. Everything else is data;
  the summary is the part that saves the user from repeating themselves.
