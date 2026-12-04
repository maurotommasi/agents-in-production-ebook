# Project 6 (Final Capstone): Prior Authorization Platform for a Health Plan, on AWS

The capstone of "Agents in Production". A prior authorization platform
for a fictional mid-size US health plan: case intake, document
extraction, retrieval over versioned medical policy guidelines, a
logistic urgency score, three agents (intake, clinical review, appeals)
working through a harness, a governed auto-approve lane, a clinician
approval queue, and a hash chained audit trail.

Two rules are enforced in code, not in prompts:

1. The platform never auto-denies. Only a clinician can deny care.
2. Nothing leaves the platform. Document text is scanned for injected
   instructions and audit records are written with identifiers masked.

## Files

- `platform.ts` , the platform core. Runs fully offline: the AWS seams
  (Bedrock, OpenSearch, Aurora, SQS) are interfaces with in-memory
  stand-ins that behave the same way at teaching scale.
- `evals.ts` , the evaluation suite. Layer 1 is clinical safety
  invariants (no auto-deny, injection never changes a lane, stale
  guidelines never cited, no raw identifiers in the audit trail).
  Layers 2 and 3 check lane accuracy and retrieval quality.
- `lambda/document-arrival.ts` , the real Lambda handler for the
  document arrival edge: S3 ObjectCreated event in, validated intake
  message on SQS out. Includes an offline self-check.
- `terraform/` , the full infrastructure: one module per layer
  (network, security, data, eks, messaging, lambda), remote state in
  S3 with DynamoDB locking, environments under `terraform/envs/`.
- `k8s/` , the EKS manifests: base plus staging and prod overlays
  (kustomize), HPA on queue depth, External Secrets, network policy.
- `.github/workflows/pipeline.yml` , trunk-based CI/CD: tests, eval
  gates, security scans, image builds, GitOps deploys, prod promotion
  behind a human environment approval, rollback by git revert.
- `gitops/` , the Argo CD Application definitions for staging and prod.

## Setup

You need Node.js 22.6 or newer (24 recommended). No dependencies to
install; the programs use only the Node standard library and run the
TypeScript source directly.

```bash
cd code/project6
node --version
```

## Run

```bash
node platform.ts                  # the five-case demo
node evals.ts                     # the eval suite (exit 1 on any failure)
node lambda/document-arrival.ts   # the Lambda handler self-check
```

## Expected output (demo, abridged)

```text
Case PA-1001: auto_approve (urgency 0.116)
Case PA-1002: clinician_review_missing_evidence (urgency 0.812)
Case PA-1003: escalated_security (urgency 0.23)
Case PA-0990: clinician_review_missing_evidence (urgency 0.912)
Case PA-1004 (appeal of PA-0990): clinician_review
Auto-approvals: 1
Auto-denials: 0 (the platform has no auto-deny lane)
Stale guideline chunks in the index (filtered from retrieval): 1
Audit records: 42, chain verifies: true
```

The eval suite prints 15 checks, all passing. The Lambda self-check
prints `accepted=1 rejected=2 queuedMessages=1`: one well-formed S3
event is queued, a mis-keyed object and a foreign bucket are rejected.

## Notes on the stand-ins

- The embedder is a hashing embedder: word overlap, not meaning. The
  retrieval threshold in `platform.ts` (0.32) is calibrated to it. With
  a real embedding model behind the same interface, recalibrate the
  threshold on the eval set before anything else moves.
- The extractor is rule based over text fixtures, with a negation
  guard, because clinical text says "no record of conservative
  management" and means the opposite of the words it contains. In
  production a document AI model sits behind the same interface.
- Clinician decisions in the demo are fixed and stated in the code, so
  the run is reproducible. In production they are the review console's
  whole reason to exist.
