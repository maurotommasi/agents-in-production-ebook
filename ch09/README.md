# Chapter 9 code: multi-agent.ts

A supervisor-pattern multi-agent system in TypeScript, built to make the
costs and failure modes of multi-agent work visible rather than to hide them.

- A **Supervisor** routes the work and owns the task.
- A **Researcher** writes facts to a shared **blackboard**. A **Writer**
  drafts from the facts. A **Reviewer** checks every number in the draft
  against the facts and sends unsupported claims back.
- The blackboard versions every fact. Mid-run, a price correction lands after
  the Writer's first draft. The version check catches the stale draft before
  the Reviewer ever sees it, and the Writer redrafts. That stale read is the
  most common real multi-agent bug, and it happens silently without versions.
- A **CostMeter** counts every handoff: messages, characters moved, estimated
  tokens of pure coordination overhead. A single agent pays none of it, which
  is the honest baseline multi-agent designs have to beat.

## Run

```bash
node multi-agent.ts
```

Needs Node 22 or newer. No packages to install. The workers are
deterministic stand-ins for model-powered workers so the run is
reproducible; the blackboard, versioning and accounting are the real subject.
