# Chapter 3 code: attention_demo.py

A tiny, complete transformer attention demo in pure Python 3. No libraries beyond the standard library, no installs, no network.

## What it does

1. Tokenizes the sentence `the cat sat down` with a small word tokenizer and prints token ids from a built vocabulary of 10 tokens.
2. Builds token embeddings (dimension 4) plus a simple position signal for the 4-token example, and prints the input matrix X.
3. Builds query, key and value matrices with small fixed projection matrices.
4. Computes scaled dot-product attention step by step: raw scores, scaled scores, softmax attention weights, and the weighted sum output. Every stage is printed.
5. Shows sampling from a small next-token distribution (candidates `mat`, `rug`, `floor`, `moon`, logits `[2.0, 1.0, 0.5, 0.0]`) at temperatures 0.2, 0.7 and 1.5 with a fixed seed (42), printing the sharpened and flattened distributions.

## Setup

You need Python 3.8 or newer. Nothing else.

Check your version:

```bash
python3 --version
```

## Run

```bash
cd code/ch03
python3 attention_demo.py
```

## Expected output

Real output from a run on Python 3. The key stages are shown in full below; a few repeated detail lines from Step 4 and Step 5 are summarised after the block, and the numbers are copied from the real run:

```text
====================================================================
STEP 1: TOKENIZE
====================================================================
Sentence : 'the cat sat down'
Tokens   : ['the', 'cat', 'sat', 'down']
Token ids: [1, 2, 3, 4]
Vocabulary size: 10

====================================================================
STEP 2: EMBEDDINGS PLUS POSITION
====================================================================
pos 0   the (id 1)  embedding [1.0000, 0.0000, 0.5000, 0.0000]  + position [0.0000, 0.0000, 0.0000, 0.0000]  = [1.0000, 0.0000, 0.5000, 0.0000]
pos 1   cat (id 2)  embedding [0.0000, 1.0000, 0.5000, 0.2000]  + position [0.1000, 0.0000, 0.0500, 0.0000]  = [0.1000, 1.0000, 0.5500, 0.2000]
pos 2   sat (id 3)  embedding [0.5000, 0.5000, 1.0000, 0.0000]  + position [0.2000, 0.0000, 0.1000, 0.0000]  = [0.7000, 0.5000, 1.1000, 0.0000]
pos 3  down (id 4)  embedding [0.2000, 0.0000, 0.5000, 1.0000]  + position [0.3000, 0.0000, 0.1500, 0.0000]  = [0.5000, 0.0000, 0.6500, 1.0000]

Input matrix X (one row per token):
  [1.0000, 0.0000, 0.5000, 0.0000]
  [0.1000, 1.0000, 0.5500, 0.2000]
  [0.7000, 0.5000, 1.1000, 0.0000]
  [0.5000, 0.0000, 0.6500, 1.0000]

====================================================================
STEP 3: QUERIES, KEYS AND VALUES
====================================================================
Queries Q = X @ W_QUERY:
  [1.0000, 0.0000, 0.5000, 0.0000]
  [0.1000, 1.0000, 0.5500, 0.1000]
  [0.7000, 0.5000, 1.1000, 0.0000]
  [0.5000, 0.0000, 0.6500, 0.5000]
Keys K = X @ W_KEY:
  [1.0000, 0.0000, 0.2500, 0.0000]
  [0.1000, 1.0000, 0.2750, 0.2000]
  [0.7000, 0.5000, 0.5500, 0.0000]
  [0.5000, 0.0000, 0.3250, 1.0000]
Values V = X @ W_VALUE (W_VALUE is the identity here):
  [1.0000, 0.0000, 0.5000, 0.0000]
  [0.1000, 1.0000, 0.5500, 0.2000]
  [0.7000, 0.5000, 1.1000, 0.0000]
  [0.5000, 0.0000, 0.6500, 1.0000]

====================================================================
STEP 4: SCALED DOT-PRODUCT ATTENTION
====================================================================
Key dimension d_k = 4, scale = sqrt(d_k) = 2.0000

Raw scores Q @ K^T (row = query token, column = key token):
Columns are: ['the', 'cat', 'sat', 'down']
  [1.1250, 0.2375, 0.9750, 0.6625]
  [0.2375, 1.1813, 0.8725, 0.3287]
  [0.9750, 0.8725, 1.3450, 0.7075]
  [0.6625, 0.3287, 0.7075, 0.9613]

Scaled scores (raw scores divided by sqrt(d_k)):
  [0.5625, 0.1188, 0.4875, 0.3312]
  [0.1188, 0.5906, 0.4363, 0.1644]
  [0.4875, 0.4363, 0.6725, 0.3538]
  [0.3312, 0.1644, 0.3538, 0.4806]

Attention weights (softmax of each scaled row, rows sum to 1):
  [0.2974, 0.1908, 0.2759, 0.2360]
  [0.1991, 0.3191, 0.2735, 0.2084]
  [0.2483, 0.2359, 0.2987, 0.2172]
  [0.2481, 0.2100, 0.2538, 0.2881]

Output = attention weights @ V (weighted sum of values):
  [0.6275, 0.3287, 0.7105, 0.2741]
  [0.5266, 0.4558, 0.7113, 0.2722]
  [0.5895, 0.3852, 0.7236, 0.2643]
  [0.5908, 0.3369, 0.7060, 0.3301]

Reading one row by hand: output for 'cat' (row 1)
  weights for cat: [0.1991, 0.3191, 0.2735, 0.2084]
  summed output for cat: [0.5266, 0.4558, 0.7113, 0.2722]

====================================================================
STEP 5: SAMPLING THE NEXT TOKEN AT DIFFERENT TEMPERATURES
====================================================================
Context so far: 'the cat sat down'
Candidate next tokens: ['mat', 'rug', 'floor', 'moon']
Logits (raw model scores): [2.00, 1.00, 0.50, 0.00]

Temperature 0.2:
  probabilities       : [0.9927, 0.0067, 0.0005, 0.0000]
  one sampled pick (seed 42 stream): 'mat'

Temperature 0.7:
  probabilities       : [0.7070, 0.1694, 0.0829, 0.0406]
  one sampled pick (seed 42 stream): 'mat'

Temperature 1.5:
  probabilities       : [0.4662, 0.2394, 0.1715, 0.1229]
  one sampled pick (seed 42 stream): 'mat'

Low temperature sharpens the distribution: the top token
takes almost all the probability. High temperature flattens
it: weaker tokens get picked more often, so output varies more.
```

Note: the full run also prints the raw score row for `down`, the row sums, and the per-token weighted sum breakdown for `cat`. The numbers above are copied from the real run and match the chapter text.

## Things to try

- Change the sentence to another combination of vocabulary words and watch the attention weights change.
- Set a projection matrix to all zeros and see what breaks. Attention becomes uniform, and the output rows become near identical.
- Add a fifth candidate logit and check that the probabilities still sum to 1 at every temperature.
