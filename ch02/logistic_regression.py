"""Logistic regression from scratch, pure Python 3 standard library.

Predicts whether a support ticket will breach its SLA.
Features per ticket:
  x1 = message length in words, scaled to [0, 1]
  x2 = hour of day the ticket arrived, scaled to [0, 1]
  x3 = priority flag: 1.0 for high priority, 0.0 otherwise
Label:
  y = 1 if the ticket breached its SLA, 0 otherwise

Run: python3 logistic_regression.py
No third-party packages are needed.
"""

import math
import random


def sigmoid(z):
    """Map any real number to a probability in (0, 1)."""
    if z >= 0:
        return 1.0 / (1.0 + math.exp(-z))
    ez = math.exp(z)
    return ez / (1.0 + ez)


def generate_data(n=200, seed=42):
    """Create a synthetic ticket dataset with a fixed seed.

    The hidden rule is simple on purpose: long messages that arrive
    late at night and carry high priority are more likely to breach.
    Noise is added so no model can be perfect.
    """
    rng = random.Random(seed)
    data = []
    for _ in range(n):
        length_words = rng.randint(5, 400)
        hour = rng.randint(0, 23)
        priority = 1 if rng.random() < 0.35 else 0

        x1 = length_words / 400.0
        x2 = hour / 23.0
        x3 = float(priority)

        # True log-odds: a hand-set rule the model has to rediscover.
        z = -2.2 + 2.4 * x1 + 1.1 * x2 + 1.6 * x3
        p_breach = sigmoid(z)
        y = 1 if rng.random() < p_breach else 0
        data.append(([x1, x2, x3], y))
    return data


def split_data(data, train_fraction=0.8, seed=7):
    """Shuffle with a fixed seed, then split into train and test."""
    rng = random.Random(seed)
    shuffled = data[:]
    rng.shuffle(shuffled)
    cut = int(len(shuffled) * train_fraction)
    return shuffled[:cut], shuffled[cut:]


def train_logistic_regression(train, epochs=500, learning_rate=0.5):
    """Train by batch gradient descent on log loss. Returns weights, bias."""
    n_features = len(train[0][0])
    weights = [0.0] * n_features
    bias = 0.0
    m = len(train)
    for _ in range(epochs):
        grad_w = [0.0] * n_features
        grad_b = 0.0
        for features, y in train:
            z = bias + sum(w * x for w, x in zip(weights, features))
            pred = sigmoid(z)
            error = pred - y
            for j in range(n_features):
                grad_w[j] += error * features[j]
            grad_b += error
        for j in range(n_features):
            weights[j] -= learning_rate * grad_w[j] / m
        bias -= learning_rate * grad_b / m
    return weights, bias


def predict_one(weights, bias, features):
    z = bias + sum(w * x for w, x in zip(weights, features))
    return 1 if sigmoid(z) >= 0.5 else 0


def evaluate(test, weights, bias):
    """Compute accuracy, precision, recall, F1 and confusion matrix by hand."""
    tp = fp = tn = fn = 0
    for features, y in test:
        pred = predict_one(weights, bias, features)
        if pred == 1 and y == 1:
            tp += 1
        elif pred == 1 and y == 0:
            fp += 1
        elif pred == 0 and y == 0:
            tn += 1
        else:
            fn += 1
    total = tp + fp + tn + fn
    accuracy = (tp + tn) / total if total else 0.0
    precision = tp / (tp + fp) if (tp + fp) else 0.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0
    return {
        "tp": tp, "fp": fp, "tn": tn, "fn": fn,
        "accuracy": accuracy, "precision": precision,
        "recall": recall, "f1": f1, "total": total,
    }


def main():
    data = generate_data()
    train, test = split_data(data)
    weights, bias = train_logistic_regression(train)
    metrics = evaluate(test, weights, bias)

    print("Support ticket SLA breach predictor")
    print(f"Dataset: {len(data)} tickets ({len(train)} train, {len(test)} test)")
    print(f"Learned weights: {[round(w, 4) for w in weights]}")
    print(f"Learned bias: {round(bias, 4)}")
    print()
    print("Confusion matrix (test set):")
    print(f"  True positives (TP):  {metrics['tp']}")
    print(f"  False positives (FP): {metrics['fp']}")
    print(f"  True negatives (TN):  {metrics['tn']}")
    print(f"  False negatives (FN): {metrics['fn']}")
    print()
    print(f"Accuracy:  {metrics['accuracy']:.4f}")
    print(f"Precision: {metrics['precision']:.4f}")
    print(f"Recall:    {metrics['recall']:.4f}")
    print(f"F1 score:  {metrics['f1']:.4f}")


if __name__ == "__main__":
    main()
