# Chapter 16 code: DevOps for AI

This folder holds the working files behind Chapter 16 of *Agents in
Production*. The chapter makes one point with running pieces: code,
prompts and models change at three different speeds, so they ship on
three different pipelines, and a release manifest ties the exact
combination together.

## What each file is

| File | What it does |
| --- | --- |
| `.github/workflows/prompt-pipeline.yml` | The prompt pipeline. Runs the offline eval gate on any change under `prompts/`, waits for a human approval in the `production-prompt` environment, canaries the new prompt on 5 percent of traffic, and promotes it to 100 percent only through a second, manual approval. |
| `scripts/run-evals.mjs` | The eval gate itself. Reads the prompt record and the golden set, scores each recorded answer with deterministic phrase checks, writes `eval-report.json`, and exits non-zero below a score of 0.9. |
| `prompts/support-agent.json` | The prompt record: name, version (1.7.2), pinned model, temperature, prompt text, who changed it and why. Prompts are config, so this file is what gets versioned, reviewed and rolled back. |
| `evals/golden.jsonl` | A small golden set of 8 cases. Each case has a user question, the answer recorded for this prompt version, phrases the answer must contain and phrases it must never contain. A production golden set is bigger; the shape is the same. |
| `k8s/agent-deployment.yaml` | The runtime as Kubernetes sees it: a ConfigMap carrying the prompt version, a Deployment (2 replicas, `PROMPT_VERSION` and `PROMPT_CANARY_PERCENT` env vars, resource limits, a `/healthz` readiness probe), and a Service. |
| `terraform/main.tf` | The slow layer: an S3 bucket for eval artifacts with versioning on, an ECR repository for the runtime image, and an IAM role the pipelines assume through OIDC with a policy scoped to those two resources. |

## Run the eval gate locally

You need Node 18 or newer and nothing else. No API key, no network.

```sh
cd code/ch16
node scripts/run-evals.mjs
cat eval-report.json
```

Expected result: all 8 cases pass, the score is 1, and the exit code is
0. Try breaking it: edit `prompts/support-agent.json`, change the refund
window in one recorded answer in `evals/golden.jsonl` from 30 days to
90 days, and run the script again. The refund case fails, the score
drops to 0.875, and the script exits 1. That exit code is the whole
gate: in the workflow it fails the `eval` job, and the `approve`,
`canary` and `promote` jobs never run.

One honest limit. The answers in the golden set are recorded, not
generated, so this teaching gate checks scoring, not the model. In
production the step before scoring calls the pinned model on the golden
set and records fresh answers; the phrase checks, the report format and
the threshold stay exactly as they are here.

## How the workflow uses the script

1. A pull request or push touches `prompts/`, `evals/` or the script.
2. The `eval` job checks out the repo, installs Node 20, runs
   `node scripts/run-evals.mjs`, re-checks the score inside
   `eval-report.json`, and uploads the report as a build artifact.
3. The `approve` job waits in the `production-prompt` GitHub
   environment until a named reviewer approves.
4. The `canary` job applies the prompt ConfigMap, sets
   `PROMPT_VERSION` to the new version and `PROMPT_CANARY_PERCENT` to
   5, and sets the canary weight annotation to 5.
5. The `promote` job runs only on a manual `workflow_dispatch` with
   `promote: true`, behind a second environment approval, and sets the
   canary to 100.

Reverting is the same path run backwards: point `PROMPT_VERSION` at the
previous version and set the canary weight to 100. No image is rebuilt
and no code is deployed, which is why the worked example in the chapter
recovers in minutes.

## How the pieces map to the chapter

- Section 12.1 and Figure 12.1: the three pipelines. The code pipeline
  is described in prose; the prompt pipeline is the workflow above; the
  model pipeline in section 12.4 follows the same shape with heavier
  gates.
- Section 12.2: the prompt record and the ConfigMap are the versioned
  artifacts the release manifest points at.
- Section 12.3: the workflow is the prompt pipeline, step for step.
- Section 12.5: `eval-report.json` and the run traces it references are
  two of the signals in the observability table.
- Section 12.7: `terraform/main.tf` owns the platform, the Kubernetes
  manifests own the runtime, and neither one owns a prompt.
