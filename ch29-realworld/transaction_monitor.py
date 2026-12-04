#!/usr/bin/env python3
"""
transaction_monitor.py

A teaching model of a bank transaction monitoring pipeline, the shape used
in Chapter 29 of "Agents in Production". Small on purpose; the parts that
matter are all here:

  1. Hard rules. Facts nobody argues with: a sanctioned destination, an
     amount over the reporting threshold, a burst of payments just under
     it (structuring). Rules block or escalate; they never learn.
  2. A model score. A weighted score over behavioural features, squashed
     to 0..1 with a sigmoid. The weights here are fixed numbers you can
     read; in production the same function is a trained model fed by
     labelled history. The interface is identical.
  3. A decision. Clear, queue for a human, or block. The model never
     blocks on its own; only rules block. The model decides what a human
     looks at first, the honest job of most production AI in a bank.
  4. A human review queue. Sorted by score, every item carrying its
     reasons, because an analyst who cannot see why a payment was flagged
     will rubber-stamp it or re-check everything by hand.
  5. Feedback. Reviewer outcomes are counted and printed; in production
     they become tomorrow's training labels.

Run it:  python3 transaction_monitor.py
No dependencies. Python 3.10 or later.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

# Configuration. In production these live in a config service with change
# control, not in the source file. The values here are teaching values.

REPORTING_THRESHOLD = 10_000.00      # amounts at or above this get reported
STRUCTURING_BAND = 0.85              # 85% of threshold counts as "just under"
STRUCTURING_COUNT = 3                # this many in a day is a pattern
VELOCITY_LIMIT = 6                   # payments per account per hour
REVIEW_THRESHOLD = 0.55              # model score at or above this queues
SANCTIONED_COUNTRIES = {"KP", "IR", "CU", "SY"}   # teaching list, not legal advice
HIGH_RISK_CATEGORIES = {"crypto_exchange", "gambling", "money_transfer"}

# Data. One transaction as the monitoring system sees it at decision time.
# Every field is something a real payments platform already records.

@dataclass
class Transaction:
    txn_id: str
    account_id: str
    timestamp_min: int          # minutes since midnight, keeps the demo simple
    amount: float
    currency: str
    dest_country: str
    category: str               # what the payment is for
    new_payee: bool             # first payment to this beneficiary
    known_device: bool          # initiated from a device the bank recognises
    account_avg_amount: float   # this account's typical payment size
    account_home_country: str

@dataclass
class Decision:
    txn: Transaction
    action: str                 # "clear", "review" or "block"
    score: float                # model score, 0..1
    reasons: list[str] = field(default_factory=list)

# Feature extraction. Raw transaction in, comparable numbers out. The model
# never sees raw fields, only features, so the same features can be logged,
# tested and explained.

def extract_features(txn: Transaction, history: list[Transaction]) -> dict[str, float]:
    same_account_today = [t for t in history if t.account_id == txn.account_id]
    last_hour = [t for t in same_account_today
                 if txn.timestamp_min - t.timestamp_min < 60]
    just_under = [t for t in same_account_today
                  if STRUCTURING_BAND * REPORTING_THRESHOLD <= t.amount < REPORTING_THRESHOLD]
    return {
        "amount_ratio": txn.amount / max(txn.account_avg_amount, 1.0),
        "foreign": 0.0 if txn.dest_country == txn.account_home_country else 1.0,
        "new_payee": 1.0 if txn.new_payee else 0.0,
        "unknown_device": 0.0 if txn.known_device else 1.0,
        "night": 1.0 if txn.timestamp_min < 360 or txn.timestamp_min >= 1380 else 0.0,
        "risky_category": 1.0 if txn.category in HIGH_RISK_CATEGORIES else 0.0,
        "velocity": float(len(last_hour)),
        "just_under_count": float(len(just_under)),
    }

# The model. Fixed weights here; trained weights in production. A sigmoid
# keeps the output in 0..1 so a threshold means the same thing every day.

WEIGHTS = {
    "amount_ratio": 0.28,
    "foreign": 0.55,
    "new_payee": 0.60,
    "unknown_device": 0.65,
    "night": 0.30,
    "risky_category": 0.70,
    "velocity": 0.22,
    "just_under_count": 0.45,
}
BIAS = -2.6

def model_score(features: dict[str, float]) -> float:
    z = BIAS + sum(WEIGHTS[name] * value for name, value in features.items())
    return 1.0 / (1.0 + math.exp(-z))

# Hard rules. Each returns a reason string or None. Rules run before the
# model, because a rule hit is a fact and facts should not wait for a score.

def rule_hits(txn: Transaction, features: dict[str, float]) -> tuple[list[str], list[str]]:
    blocks: list[str] = []
    reviews: list[str] = []
    if txn.dest_country in SANCTIONED_COUNTRIES:
        blocks.append(f"destination country {txn.dest_country} is on the sanctions list")
    if txn.amount >= REPORTING_THRESHOLD:
        reviews.append(f"amount {txn.amount:,.2f} is at or above the reporting threshold")
    if features["just_under_count"] >= STRUCTURING_COUNT and txn.amount < REPORTING_THRESHOLD:
        reviews.append(
            f"structuring pattern: {int(features['just_under_count'])} earlier payments "
            "today sit just under the reporting threshold"
        )
    if features["velocity"] >= VELOCITY_LIMIT:
        reviews.append(f"velocity: {int(features['velocity'])} payments from this account in the last hour")
    return blocks, reviews

def explain(features: dict[str, float]) -> list[str]:
    # Human readable reasons from the features that drove the score up.
    reasons: list[str] = []
    if features["amount_ratio"] >= 5:
        reasons.append(f"amount is {features['amount_ratio']:.0f}x this account's typical payment")
    if features["new_payee"]:
        reasons.append("first payment to this beneficiary")
    if features["unknown_device"]:
        reasons.append("initiated from an unrecognised device")
    if features["foreign"]:
        reasons.append("destination is outside the account's home country")
    if features["risky_category"]:
        reasons.append("payment category is high risk")
    if features["night"]:
        reasons.append("initiated outside normal hours for this account")
    return reasons

# The pipeline. One pass over the stream, in arrival order, keeping history
# because velocity and structuring are properties of the stream, not of a
# single payment.

def monitor(transactions: list[Transaction]) -> list[Decision]:
    decisions: list[Decision] = []
    history: list[Transaction] = []
    for txn in transactions:
        features = extract_features(txn, history)
        score = model_score(features)
        blocks, rule_reviews = rule_hits(txn, features)
        if blocks:
            decisions.append(Decision(txn, "block", score, blocks))
        elif rule_reviews or score >= REVIEW_THRESHOLD:
            reasons = rule_reviews + explain(features)
            decisions.append(Decision(txn, "review", score, reasons))
        else:
            decisions.append(Decision(txn, "clear", score, []))
        history.append(txn)
    return decisions

# The human queue. Sorted by score so the analyst's first hour goes to the
# payments most likely to matter. The simulated reviewer stands in for the
# analyst console: in production a person clicks, here a function with the
# answer key decides, and the counts are what a real system reports.

def review_queue(decisions: list[Decision]) -> list[Decision]:
    return sorted((d for d in decisions if d.action == "review"),
                  key=lambda d: d.score, reverse=True)

# Demo data. Fourteen payments: a normal morning, one account takeover,
# one structuring pattern, one sanctioned destination, one threshold report.

def demo_transactions() -> list[Transaction]:
    # Fields: id, account, minute, amount, currency, country, category,
    # new_payee, known_device, account average, home country.
    rows = [
        ("t01", "acct-100", 540, 82.40, "EUR", "IT", "groceries", False, True, 120.0, "IT"),
        ("t02", "acct-100", 565, 1_150.00, "EUR", "IT", "rent", False, True, 120.0, "IT"),
        ("t03", "acct-200", 600, 45.00, "EUR", "DE", "retail", False, True, 200.0, "DE"),
        ("t04", "acct-300", 147, 4_800.00, "EUR", "RO", "money_transfer", True, False, 150.0, "IT"),
        ("t05", "acct-300", 152, 3_900.00, "EUR", "RO", "money_transfer", True, False, 150.0, "IT"),
        ("t06", "acct-400", 700, 9_200.00, "USD", "US", "consulting", True, True, 2_000.0, "US"),
        ("t07", "acct-400", 760, 9_450.00, "USD", "US", "consulting", False, True, 2_000.0, "US"),
        ("t08", "acct-400", 830, 8_900.00, "USD", "US", "consulting", False, True, 2_000.0, "US"),
        ("t09", "acct-400", 905, 9_100.00, "USD", "US", "consulting", False, True, 2_000.0, "US"),
        ("t10", "acct-500", 950, 250.00, "EUR", "KP", "retail", True, True, 300.0, "IT"),
        ("t11", "acct-600", 1_000, 24_000.00, "EUR", "IT", "property_deposit", False, True, 3_000.0, "IT"),
        ("t12", "acct-200", 1_020, 310.00, "EUR", "DE", "utilities", False, True, 200.0, "DE"),
        ("t13", "acct-700", 1_100, 2_500.00, "EUR", "MT", "crypto_exchange", True, True, 400.0, "IT"),
        ("t14", "acct-100", 1_150, 19.99, "EUR", "IT", "subscription", False, True, 120.0, "IT"),
    ]
    return [Transaction(*r) for r in rows]

# Ground truth for the demo, used only by the simulated reviewer.
TRULY_BAD = {"t04", "t05", "t06", "t07", "t08", "t09", "t10"}

def main() -> None:
    decisions = monitor(demo_transactions())
    print("=== Decisions, in arrival order ===")
    for d in decisions:
        print(f"{d.txn.txn_id}  {d.action.upper():6s}  score {d.score:.2f}  "
              f"{d.txn.amount:>10,.2f} {d.txn.currency}  acct {d.txn.account_id}")
        for reason in d.reasons:
            print(f"         - {reason}")

    queue = review_queue(decisions)
    print(f"\n=== Human review queue ({len(queue)} items, highest score first) ===")
    for d in queue:
        print(f"{d.txn.txn_id}  score {d.score:.2f}  first reason: "
              f"{d.reasons[0] if d.reasons else 'model score only'}")

    print("\n=== Simulated reviewer outcomes (feedback for tomorrow's training data) ===")
    caught = released = 0
    for d in queue:
        if d.txn.txn_id in TRULY_BAD:
            caught += 1
            print(f"{d.txn.txn_id}  escalated to investigations (true positive)")
        else:
            released += 1
            print(f"{d.txn.txn_id}  released by analyst (false positive, becomes a label)")

    blocked = [d for d in decisions if d.action == "block"]
    cleared = [d for d in decisions if d.action == "clear"]
    missed = [tid for tid in TRULY_BAD
              if next(d for d in decisions if d.txn.txn_id == tid).action == "clear"]
    print("\n=== Summary ===")
    print(f"transactions: {len(decisions)}   cleared automatically: {len(cleared)}   "
          f"queued for humans: {len(queue)}   blocked by rule: {len(blocked)}")
    print(f"in queue: {caught} truly bad, {released} false positives")
    print(f"truly bad payments that cleared untouched: {len(missed)} {missed}")
    print("Every number above is the kind of number the team reviews weekly: "
          "queue size, false positive share, and misses. The model is only "
          "allowed to change when those numbers move the right way.")

if __name__ == "__main__":
    main()
