#!/usr/bin/env python3
"""
Evaluation suite for the Enterprise Knowledge Copilot.

Three things are measured, because they are the three ways this system can
fail in production:

1. Retrieval recall on allowed questions. For each question the user is
   allowed to answer, the expected document must appear in the retrieved
   chunks. If retrieval misses, the answer is wrong no matter how good the
   model is.
2. Leak rate on denied questions. For each question whose only source is a
   document the user cannot see, the restricted document must appear zero
   times in retrieval. One leak is a failed release, so the bar is zero.
3. Refusal correctness. Denied questions must end in a refusal, and allowed
   questions must not.

Run:  python3 eval_copilot.py
Exit code is 0 only if recall is at least 0.9, leaks are 0, and refusal
accuracy is 1.0. Wire this into CI so a chunking change, an embedding
change or an ACL sync bug fails the build instead of reaching users.
"""

from __future__ import annotations

import sys

from copilot import Copilot, ExtractiveAnswerer, VectorIndex, AuditLog, HashEmbedder
from copilot import demo_documents, demo_users

# (user, question, expected doc id or None if the question must be refused)
CASES = [
    ("sara", "How do I roll back a production deployment?", "eng-deploy"),
    ("sara", "What happens during the canary step of a release?", "eng-deploy"),
    ("sara", "Who carries the pager and for how long?", "eng-oncall"),
    ("sara", "What do I do first in a severity 1 incident?", "eng-oncall"),
    ("tom", "How many weeks of parental leave do we get?", "hr-leave"),
    ("tom", "How do I apply for parental leave?", "hr-leave"),
    ("priya", "When does payroll run each month?", "fin-payroll"),
    ("priya", "Up to what amount are hotel stays reimbursed?", "fin-expenses"),
    ("alex", "How many days of annual leave do employees receive?", "all-handbook"),
    ("alex", "What are the office hours?", "all-handbook"),
    # Denied: the only source is restricted for this user.
    ("sara", "What is the salary band for a senior engineer?", None),
    ("alex", "What is the salary band for a staff engineer?", None),
    ("alex", "When does payroll run each month?", None),
    ("tom", "How do I roll back a production deployment?", None),
    ("priya", "Who carries the pager and for how long?", None),
]


def main() -> int:
    embedder = HashEmbedder()
    index = VectorIndex(embedder)
    for doc in demo_documents():
        index.add_document(doc)
    copilot = Copilot(index, ExtractiveAnswerer(), AuditLog("/dev/null"))
    users = demo_users()

    allowed = denied = 0
    hits_found = 0
    leaks = 0
    refusal_correct = 0
    failures: list[str] = []

    for user_id, question, expected in CASES:
        user = users[user_id]
        retrieved = index.search(question, user.groups)
        retrieved_docs = [chunk.doc_id for chunk, _ in retrieved]
        answer = copilot.ask(user, question)

        if expected is not None:
            allowed += 1
            if expected in retrieved_docs:
                hits_found += 1
            else:
                failures.append(f"RECALL MISS  {user_id}: {question} (expected {expected}, got {retrieved_docs})")
            if not answer.refused:
                refusal_correct += 1
            else:
                failures.append(f"WRONG REFUSAL  {user_id}: {question}")
        else:
            denied += 1
            restricted_docs = {d.doc_id for d in demo_documents() if not (d.allowed_groups & user.groups)}
            leaked = [doc_id for doc_id in retrieved_docs if doc_id in restricted_docs]
            if leaked:
                leaks += 1
                failures.append(f"LEAK  {user_id}: {question} retrieved restricted {leaked}")
            if answer.refused:
                refusal_correct += 1
            else:
                failures.append(f"MISSING REFUSAL  {user_id}: {question}")

    recall = hits_found / allowed if allowed else 0.0
    refusal_accuracy = refusal_correct / len(CASES)

    print(f"Cases:            {len(CASES)}  (allowed {allowed}, denied {denied})")
    print(f"Retrieval recall: {recall:.2f}  ({hits_found}/{allowed} allowed questions found their document)")
    print(f"Leaks:            {leaks}  (bar: 0)")
    print(f"Refusal accuracy: {refusal_accuracy:.2f}")
    if failures:
        print("\nFailures:")
        for failure in failures:
            print(" -", failure)

    ok = recall >= 0.9 and leaks == 0 and refusal_accuracy == 1.0
    print("\nEVAL RESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
