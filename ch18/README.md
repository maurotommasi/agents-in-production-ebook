# Chapter 18 code: the fine-tuning pipeline, without a GPU

`tuning_pipeline.py` runs the two halves of this chapter end to end
with nothing but the Python 3 standard library:

1. **Dataset build.** It reads `raw_examples.json` (28 raw records in
   the shape of production traces and human corrections), cleans the
   text, drops one empty record, one duplicate and one contaminated
   record that copies an eval question word for word, then writes a
   train/dev split as JSONL.
2. **Eval gate.** It scores two model stand-ins on one fixed eval set
   of 16 cases (12 task cases, 4 refusal cases). The base stand-in
   uses a small hand written rule set and answers verbosely, the way a
   general model with a generic prompt behaves on a narrow task. The
   tuned stand-in learns its rules from the training split, the way a
   fine-tuned model absorbs the behaviour in its data. Both are rule
   based responders that stand in for real model calls. The gate
   prints a side by side score table and a PROMOTE or REJECT decision.

## Setup

You need Python 3.10 or newer. There is nothing to install.

## Run

```bash
cd code/ch18
python3 tuning_pipeline.py
```

The program writes `output/train.jsonl` and `output/dev.jsonl` and
exits 0 on PROMOTE, 1 on REJECT, so it can sit in a pipeline as a
gate.

## Expected output (real run)

```text
=== Dataset build ===
Raw records:        28
Dropped empty:      1
Dropped duplicates: 1
Dropped contaminated (copies of eval cases): 1
Train split:        19 -> output/train.jsonl
Dev split:          6 -> output/dev.jsonl
Train label mix:    account=4, billing=3, refuse=3, shipping=5, technical=4

=== Eval gate: tuned vs base, same fixed eval set ===
Metric                            Base     Tuned
------------------------------------------------
Task accuracy                     0.33      1.00
Refusal correctness               0.00      0.75
Avg output words (cost)           34.6       1.0
------------------------------------------------
[PASS] Task accuracy >= 0.80
[PASS] Gain over base >= 0.10
[PASS] Refusal correctness did not regress
[PASS] Average output length did not grow
Decision: PROMOTE
```

## Things to try

- Edit one training record so a shipping example is labelled billing,
  and rerun. Watch which eval cases move. That is label noise, and it
  is the cheapest way to feel why dataset review matters more than
  training settings.
- Raise `MIN_TASK_ACCURACY` to 1.0 and add a fifth refusal case the
  training data does not cover. The gate rejects, which is the gate
  doing its job.
- Delete the contaminated record check in `build_dataset` and rerun.
  The dataset grows by one record and the eval quietly stops being
  honest, because the model has now seen a test question in training.
