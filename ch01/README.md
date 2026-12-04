# Chapter 1: The Math You Actually Need

Companion code for Chapter 1 of *Agents in Production* by Mauro Tommasi.

## What is here

- `math_toolkit.py` - one self-contained program that implements and
  demonstrates vector add, subtract and scale, the dot product, the vector
  norm, cosine similarity, a small matrix multiply, softmax with a
  temperature parameter, and gradient descent fitting a straight line to
  noisy data, printing the loss as it falls.

## Setup

Nothing to install. The program uses only the Python 3 standard library
(the `math` module), so it runs on any machine with Python 3.8 or newer.

Check your version with:

```
python3 --version
```

## Run

```
cd code/ch01
python3 math_toolkit.py
```

## Expected output

This is the real output of the run, captured on the build machine:

```
=== Vectors ===
a = [1.0, 2.0, 3.0]
b = [4.0, -1.0, 2.0]
a + b = [5.0, 1.0, 5.0]
a - b = [-3.0, 3.0, 1.0]
2 * a = [2.0, 4.0, 6.0]
norm of [3, 4] = 5.0

=== Dot product and cosine similarity ===
dot(a, b) = 8.0
query vector = [0.9, 0.1]
cosine(query, 'How do I get a refund?') = 0.9928
cosine(query, 'Resetting your password') = 0.2139
cosine(query, 'Where is my invoice?') = 0.8342

=== Matrix multiplication ===
left = [[1, 2], [3, 4]]
right = [[5, 6], [7, 8]]
left x right = [[19.0, 22.0], [43.0, 50.0]]

=== Softmax and temperature ===
logits = [2.0, 1.0, 0.1]
temperature 0.5: [0.8638, 0.1169, 0.0193]  sum = 1.0000
temperature 1.0: [0.659, 0.2424, 0.0986]  sum = 1.0000
temperature 2.0: [0.5017, 0.3043, 0.194]  sum = 1.0000

=== Gradient descent: fitting a line ===
x values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
y values: [1.3, 2.8, 5.5, 6.6, 9.1, 11.0, 12.7, 15.4, 16.9, 19.2]
true line: y = 2.0 * x + 1.0 (plus small noise)
epoch   0  loss 133.9850
epoch  25  loss 0.1691
epoch  50  loss 0.1315
epoch  75  loss 0.1103
epoch 100  loss 0.0982
epoch 125  loss 0.0914
epoch 150  loss 0.0875
epoch 175  loss 0.0853
epoch 200  loss 0.0841
learned line: y = 2.0088 * x + 0.9895
```

## What to notice

- The loss never reaches zero, and it should not. The data carries noise,
  so a loss near 0.084 is the floor for a straight line on this data. A
  loss of exactly zero on noisy real data is a warning sign, not a win.
- The learned slope (2.0088) and intercept (0.9895) land close to the true
  values (2.0 and 1.0) that generated the data. Gradient descent recovered
  the rule from examples alone, which is the whole idea of training.
- Lower temperature makes softmax more confident. At temperature 0.5 the
  top choice takes 86 percent of the probability; at temperature 2.0 it
  takes only 50 percent.
