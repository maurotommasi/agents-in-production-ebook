# Chapter 2 code: Logistic regression from scratch

`logistic_regression.py` trains a logistic regression classifier by hand, using only the Python 3 standard library. It predicts whether a support ticket will breach its SLA from three features: message length, hour of day, and a high-priority flag.

## Setup

You need Python 3.8 or newer. There is nothing to install.

```bash
python3 --version
```

## Run

```bash
cd code/ch02
python3 logistic_regression.py
```

## Expected output

Verified by running the program on Python 3 with the fixed seeds in the file (data seed 42, split seed 7):

```text
Support ticket SLA breach predictor
Dataset: 200 tickets (160 train, 40 test)
Learned weights: [2.7893, 0.1419, 1.521]
Learned bias: -2.0927

Confusion matrix (test set):
  True positives (TP):  11
  False positives (FP): 5
  True negatives (TN):  17
  False negatives (FN): 7

Accuracy:  0.7000
Precision: 0.6875
Recall:    0.6111
F1 score:  0.6471
```

The output is deterministic. The same seeds produce the same dataset, the same split, and the same metrics on every run.

## What to try next

- Change the decision threshold in `predict_one` from 0.5 to 0.3 and watch recall rise while precision falls.
- Set `epochs` to 5 in `train_logistic_regression` and watch the model underfit.
- Add the test set into training by mistake, then compare the scores. That is data leakage, and Chapter 2 explains why the inflated score is a lie.
