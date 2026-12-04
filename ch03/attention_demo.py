"""Chapter 3 demo: tokens, embeddings, attention and sampling.

Pure Python 3 standard library only. No installs needed.

Run:
    python3 attention_demo.py

What it shows, in order:
  1. A tiny tokenizer turning a sentence into token ids.
  2. Token embeddings plus a simple position signal.
  3. Queries, keys and values built from those embeddings.
  4. Scaled dot-product attention, printed step by step.
  5. Sampling from a next-token distribution at three temperatures.
"""

import math
import random


# ---------------------------------------------------------------------------
# Small helpers for lists of lists (matrices) and lists (vectors).
# ---------------------------------------------------------------------------

def mat_mul(a, b):
    """Multiply matrix a (rows x inner) by matrix b (inner x cols)."""
    rows = len(a)
    inner = len(b)
    cols = len(b[0])
    out = []
    for i in range(rows):
        row = []
        for j in range(cols):
            total = 0.0
            for k in range(inner):
                total += a[i][k] * b[k][j]
            row.append(total)
        out.append(row)
    return out


def dot(a, b):
    """Dot product of two vectors."""
    total = 0.0
    for x, y in zip(a, b):
        total += x * y
    return total


def softmax(values):
    """Turn a list of scores into probabilities that sum to 1."""
    top = max(values)
    exps = [math.exp(v - top) for v in values]
    total = sum(exps)
    return [e / total for e in exps]


def fmt_row(values, digits=4):
    return "[" + ", ".join(f"{v:.{digits}f}" for v in values) + "]"


def fmt_matrix(matrix, digits=4):
    return "\n".join("  " + fmt_row(row, digits) for row in matrix)


# ---------------------------------------------------------------------------
# 1. Tokenizer and vocabulary
# ---------------------------------------------------------------------------

VOCAB = {
    "<pad>": 0,
    "the": 1,
    "cat": 2,
    "sat": 3,
    "down": 4,
    "on": 5,
    "mat": 6,
    "rug": 7,
    "floor": 8,
    "moon": 9,
}
ID_TO_TOKEN = {idx: tok for tok, idx in VOCAB.items()}


def tokenize(sentence):
    """Very small word tokenizer: lower case, split on spaces."""
    words = sentence.lower().strip().split()
    tokens = []
    for word in words:
        if word not in VOCAB:
            raise ValueError(f"Unknown word, not in vocabulary: {word}")
        tokens.append(word)
    ids = [VOCAB[word] for word in tokens]
    return tokens, ids


# ---------------------------------------------------------------------------
# 2. Embeddings (dimension 4, hand picked so the arithmetic is easy to follow)
#    Row i is the embedding for token id i. Only ids 1 to 4 are used below.
# ---------------------------------------------------------------------------

EMBEDDINGS = [
    [0.0, 0.0, 0.0, 0.0],    # 0 <pad>
    [1.0, 0.0, 0.5, 0.0],    # 1 the
    [0.0, 1.0, 0.5, 0.2],    # 2 cat
    [0.5, 0.5, 1.0, 0.0],    # 3 sat
    [0.2, 0.0, 0.5, 1.0],    # 4 down
    [0.0, 0.2, 0.0, 0.5],    # 5 on
    [0.8, 0.2, 0.0, 0.5],    # 6 mat
    [0.7, 0.3, 0.0, 0.5],    # 7 rug
    [0.6, 0.1, 0.0, 0.8],    # 8 floor
    [0.0, 0.0, 0.9, 0.9],    # 9 moon
]

# A simple position signal: position p adds a small fixed pattern.
# Real models learn position embeddings or use a formula. This keeps it visible.
POSITION = [
    [0.00, 0.00, 0.00, 0.00],   # position 0
    [0.10, 0.00, 0.05, 0.00],   # position 1
    [0.20, 0.00, 0.10, 0.00],   # position 2
    [0.30, 0.00, 0.15, 0.00],   # position 3
]

# Projection matrices. In a trained model these are learned.
# Here they are small and fixed so every number can be checked by hand.
W_QUERY = [
    [1.0, 0.0, 0.0, 0.0],
    [0.0, 1.0, 0.0, 0.0],
    [0.0, 0.0, 1.0, 0.0],
    [0.0, 0.0, 0.0, 0.5],
]
W_KEY = [
    [1.0, 0.0, 0.0, 0.0],
    [0.0, 1.0, 0.0, 0.0],
    [0.0, 0.0, 0.5, 0.0],
    [0.0, 0.0, 0.0, 1.0],
]
W_VALUE = [
    [1.0, 0.0, 0.0, 0.0],
    [0.0, 1.0, 0.0, 0.0],
    [0.0, 0.0, 1.0, 0.0],
    [0.0, 0.0, 0.0, 1.0],
]


def main():
    print("=" * 68)
    print("STEP 1: TOKENIZE")
    print("=" * 68)
    sentence = "the cat sat down"
    tokens, ids = tokenize(sentence)
    print(f"Sentence : {sentence!r}")
    print(f"Tokens   : {tokens}")
    print(f"Token ids: {ids}")
    print(f"Vocabulary size: {len(VOCAB)}")
    print()

    print("=" * 68)
    print("STEP 2: EMBEDDINGS PLUS POSITION")
    print("=" * 68)
    inputs = []
    for pos, token_id in enumerate(ids):
        emb = EMBEDDINGS[token_id]
        pos_vec = POSITION[pos]
        combined = [e + p for e, p in zip(emb, pos_vec)]
        inputs.append(combined)
        print(f"pos {pos}  {tokens[pos]:>4} (id {token_id})  "
              f"embedding {fmt_row(emb)}  + position {fmt_row(pos_vec)}"
              f"  = {fmt_row(combined)}")
    print()
    print("Input matrix X (one row per token):")
    print(fmt_matrix(inputs))
    print()

    print("=" * 68)
    print("STEP 3: QUERIES, KEYS AND VALUES")
    print("=" * 68)
    queries = mat_mul(inputs, W_QUERY)
    keys = mat_mul(inputs, W_KEY)
    values = mat_mul(inputs, W_VALUE)
    print("Queries Q = X @ W_QUERY:")
    print(fmt_matrix(queries))
    print("Keys K = X @ W_KEY:")
    print(fmt_matrix(keys))
    print("Values V = X @ W_VALUE (W_VALUE is the identity here):")
    print(fmt_matrix(values))
    print()

    print("=" * 68)
    print("STEP 4: SCALED DOT-PRODUCT ATTENTION")
    print("=" * 68)
    d_k = len(keys[0])
    scale = math.sqrt(d_k)
    print(f"Key dimension d_k = {d_k}, scale = sqrt(d_k) = {scale:.4f}")
    print()
    raw_scores = []
    for q in queries:
        raw_scores.append([dot(q, k) for k in keys])
    print("Raw scores Q @ K^T (row = query token, column = key token):")
    print(f"Columns are: {tokens}")
    print(fmt_matrix(raw_scores))
    print()
    scaled_scores = [[s / scale for s in row] for row in raw_scores]
    print("Scaled scores (raw scores divided by sqrt(d_k)):")
    print(fmt_matrix(scaled_scores))
    print()
    weights = [softmax(row) for row in scaled_scores]
    print("Attention weights (softmax of each scaled row, rows sum to 1):")
    print(fmt_matrix(weights))
    for i, row in enumerate(weights):
        print(f"  Row {i} sum = {sum(row):.4f}  "
              f"({tokens[i]} attends most to {tokens[row.index(max(row))]})")
    print()
    output = mat_mul(weights, values)
    print("Output = attention weights @ V (weighted sum of values):")
    print(fmt_matrix(output))
    print()
    print("Reading one row by hand: output for 'cat' (row 1)")
    w = weights[1]
    print(f"  weights for cat: {fmt_row(w)}")
    for j, token in enumerate(tokens):
        print(f"    {w[j]:.4f} * value of {token:>4} {fmt_row(values[j])}")
    print(f"  summed output for cat: {fmt_row(output[1])}")
    print()

    print("=" * 68)
    print("STEP 5: SAMPLING THE NEXT TOKEN AT DIFFERENT TEMPERATURES")
    print("=" * 68)
    candidates = ["mat", "rug", "floor", "moon"]
    logits = [2.0, 1.0, 0.5, 0.0]
    print(f"Context so far: {sentence!r}")
    print(f"Candidate next tokens: {candidates}")
    print(f"Logits (raw model scores): {fmt_row(logits, digits=2)}")
    print()
    rng = random.Random(42)
    for temperature in (0.2, 0.7, 1.5):
        divided = [logit / temperature for logit in logits]
        probs = softmax(divided)
        print(f"Temperature {temperature}:")
        print(f"  logits / temperature: {fmt_row(divided)}")
        print(f"  probabilities       : {fmt_row(probs)}")
        print(f"  probability sum     : {sum(probs):.4f}")
        pick = rng.choices(candidates, weights=probs, k=1)[0]
        print(f"  one sampled pick (seed 42 stream): {pick!r}")
        print()
    print("Low temperature sharpens the distribution: the top token")
    print("takes almost all the probability. High temperature flattens")
    print("it: weaker tokens get picked more often, so output varies more.")


if __name__ == "__main__":
    main()
