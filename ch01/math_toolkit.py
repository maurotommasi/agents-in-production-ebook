"""Chapter 1: The Math You Actually Need.

A small toolkit in pure Python 3 (standard library only) that implements
the five ideas this chapter is built on: vectors, dot products and cosine
similarity, matrices, softmax with temperature, and gradient descent.

Run it with:  python3 math_toolkit.py
"""

import math


# ---------------------------------------------------------------- vectors

def vec_add(a, b):
    """Add two vectors of the same length, element by element."""
    return [x + y for x, y in zip(a, b)]


def vec_subtract(a, b):
    """Subtract b from a, element by element."""
    return [x - y for x, y in zip(a, b)]


def vec_scale(a, factor):
    """Multiply every element of a vector by one number."""
    return [x * factor for x in a]


def dot(a, b):
    """Dot product: multiply matching elements and add the results."""
    return sum(x * y for x, y in zip(a, b))


def norm(a):
    """Length of a vector: the square root of the sum of squares."""
    return math.sqrt(sum(x * x for x in a))


def cosine_similarity(a, b):
    """Cosine of the angle between two vectors. 1.0 means same direction,
    0.0 means unrelated, -1.0 means opposite directions."""
    return dot(a, b) / (norm(a) * norm(b))


# --------------------------------------------------------------- matrices

def matrix_multiply(a, b):
    """Multiply matrix a (rows x inner) by matrix b (inner x cols).
    Each result cell is a dot product of one row of a and one column of b."""
    rows = len(a)
    inner = len(b)
    cols = len(b[0])
    result = []
    for i in range(rows):
        row = []
        for j in range(cols):
            total = 0.0
            for k in range(inner):
                total += a[i][k] * b[k][j]
            row.append(total)
        result.append(row)
    return result


# -------------------------------------------------------------- probability

def softmax(logits, temperature=1.0):
    """Turn raw scores (logits) into probabilities that sum to 1.

    Temperature below 1 sharpens the distribution (the top score wins by
    more). Temperature above 1 flattens it (scores look more alike).
    The largest scaled logit is subtracted before exp() so the numbers
    stay small enough for floating point. This changes nothing in the
    result, because the same factor cancels in the division.
    """
    scaled = [x / temperature for x in logits]
    peak = max(scaled)
    exps = [math.exp(x - peak) for x in scaled]
    total = sum(exps)
    return [e / total for e in exps]


# -------------------------------------------------------- gradient descent

def fit_line(xs, ys, learning_rate=0.02, epochs=200):
    """Fit y = w * x + b to data by gradient descent on mean squared error.

    Returns (w, b, history) where history holds (epoch, loss) pairs.
    The gradient of the loss with respect to w is the average of
    2 * error * x over the data; for b it is the average of 2 * error.
    Each step moves w and b a small amount against their gradients.
    """
    n = len(xs)
    w = 0.0
    b = 0.0
    history = []
    for epoch in range(epochs + 1):
        errors = [w * x + b - y for x, y in zip(xs, ys)]
        loss = sum(e * e for e in errors) / n
        if epoch % 25 == 0 or epoch == epochs:
            history.append((epoch, loss))
        grad_w = (2.0 / n) * sum(e * x for e, x in zip(errors, xs))
        grad_b = (2.0 / n) * sum(errors)
        w = w - learning_rate * grad_w
        b = b - learning_rate * grad_b
    return w, b, history


# ------------------------------------------------------------------- demo

def main():
    print("=== Vectors ===")
    a = [1.0, 2.0, 3.0]
    b = [4.0, -1.0, 2.0]
    print("a =", a)
    print("b =", b)
    print("a + b =", vec_add(a, b))
    print("a - b =", vec_subtract(a, b))
    print("2 * a =", vec_scale(a, 2.0))
    print("norm of [3, 4] =", norm([3.0, 4.0]))

    print()
    print("=== Dot product and cosine similarity ===")
    print("dot(a, b) =", dot(a, b))
    query = [0.9, 0.1]
    documents = {
        "How do I get a refund?": [0.85, 0.20],
        "Resetting your password": [0.10, 0.95],
        "Where is my invoice?": [0.60, 0.50],
    }
    print("query vector =", query)
    for title, vector in documents.items():
        score = cosine_similarity(query, vector)
        print(f"cosine(query, {title!r}) = {score:.4f}")

    print()
    print("=== Matrix multiplication ===")
    left = [[1, 2], [3, 4]]
    right = [[5, 6], [7, 8]]
    print("left =", left)
    print("right =", right)
    print("left x right =", matrix_multiply(left, right))

    print()
    print("=== Softmax and temperature ===")
    logits = [2.0, 1.0, 0.1]
    print("logits =", logits)
    for temperature in (0.5, 1.0, 2.0):
        probs = softmax(logits, temperature)
        pretty = [round(p, 4) for p in probs]
        print(f"temperature {temperature}: {pretty}  sum = {sum(probs):.4f}")

    print()
    print("=== Gradient descent: fitting a line ===")
    xs = list(range(10))
    noise = [0.3, -0.2, 0.5, -0.4, 0.1, 0.0, -0.3, 0.4, -0.1, 0.2]
    ys = [2.0 * x + 1.0 + n for x, n in zip(xs, noise)]
    print("x values:", xs)
    print("y values:", ys)
    print("true line: y = 2.0 * x + 1.0 (plus small noise)")
    w, b, history = fit_line(xs, ys)
    for epoch, loss in history:
        print(f"epoch {epoch:3d}  loss {loss:.4f}")
    print(f"learned line: y = {w:.4f} * x + {b:.4f}")


if __name__ == "__main__":
    main()
