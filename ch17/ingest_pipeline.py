#!/usr/bin/env python3
"""Incremental ingestion pipeline for agent data.

Ingests documents from a folder, detects new, changed and deleted
documents against a stored manifest, chunks and embeds only the
documents that changed, runs data quality checks, and writes an
index manifest. Run it twice to see the delta behaviour: the first
run ingests everything, later runs process only what moved.

The embedding here is a deterministic hashed bag of words vector.
It is a stand-in for a real embedding model: it is local, free and
stable across runs, which is what the pipeline logic needs. Swap
the embed function for a model call in production and keep the
rest of the pipeline unchanged.

Usage:
    python3 ingest_pipeline.py --docs docs --state state
"""
import argparse
import hashlib
import json
import math
import re
import sys
from pathlib import Path

EMBED_DIM = 64
CHUNK_WORDS = 60
MIN_WORDS = 8
MODEL_VERSION = "hashbow-v1"


def content_hash(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def chunk_text(text):
    words = text.split()
    chunks = []
    for i in range(0, len(words), CHUNK_WORDS):
        chunks.append(" ".join(words[i:i + CHUNK_WORDS]))
    return chunks


def embed(text):
    """Deterministic hashed bag of words embedding (stand-in)."""
    vec = [0.0] * EMBED_DIM
    for tok in re.findall(r"[a-z0-9]+", text.lower()):
        h = int(hashlib.md5(tok.encode("utf-8")).hexdigest(), 16)
        vec[h % EMBED_DIM] += 1.0
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [round(v / norm, 6) for v in vec]


def quality_checks(doc_id, text, chunks):
    """Return a list of quality issue strings for one document."""
    issues = []
    if not text.strip():
        issues.append("empty text")
        return issues
    if len(text.split()) < MIN_WORDS:
        issues.append("too short: %d words" % len(text.split()))
    seen = set()
    for idx, chunk in enumerate(chunks):
        key = content_hash(chunk)
        if key in seen:
            issues.append("duplicate chunk at position %d" % idx)
        seen.add(key)
    return issues


def load_manifest(path):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {"model_version": MODEL_VERSION, "documents": {}}


def scan_docs(docs_dir):
    found = {}
    for path in sorted(docs_dir.glob("*.txt")):
        found[path.stem] = path.read_text(encoding="utf-8")
    return found


def main():
    parser = argparse.ArgumentParser(description="Incremental ingestion")
    parser.add_argument("--docs", default="docs")
    parser.add_argument("--state", default="state")
    args = parser.parse_args()

    docs_dir = Path(args.docs)
    state_dir = Path(args.state)
    state_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = state_dir / "manifest.json"
    index_path = state_dir / "index.json"

    old = load_manifest(manifest_path)
    old_docs = old.get("documents", {})
    current = scan_docs(docs_dir)

    new_ids = sorted(set(current) - set(old_docs))
    deleted_ids = sorted(set(old_docs) - set(current))
    changed_ids = []
    unchanged_ids = []
    for doc_id in sorted(set(current) & set(old_docs)):
        if content_hash(current[doc_id]) != old_docs[doc_id]["hash"]:
            changed_ids.append(doc_id)
        else:
            unchanged_ids.append(doc_id)

    to_process = sorted(new_ids + changed_ids)
    quarantined = []
    documents = {}
    index = {}

    for doc_id in sorted(current):
        if doc_id in unchanged_ids:
            documents[doc_id] = old_docs[doc_id]
            index[doc_id] = json.loads(
                (state_dir / "index.json").read_text(encoding="utf-8")
            ).get(doc_id, []) if index_path.exists() else []
            continue
        if doc_id not in to_process:
            continue
        text = current[doc_id]
        chunks = chunk_text(text)
        issues = quality_checks(doc_id, text, chunks)
        if issues:
            quarantined.append((doc_id, issues))
            continue
        documents[doc_id] = {
            "hash": content_hash(text),
            "chunks": len(chunks),
            "model_version": MODEL_VERSION,
        }
        index[doc_id] = [
            {"chunk": i, "vector": embed(c)} for i, c in enumerate(chunks)
        ]

    # Keep index entries for unchanged docs that were loaded above.
    if index_path.exists() and unchanged_ids:
        old_index = json.loads(index_path.read_text(encoding="utf-8"))
        for doc_id in unchanged_ids:
            if doc_id in old_index:
                index[doc_id] = old_index[doc_id]

    manifest = {"model_version": MODEL_VERSION, "documents": documents}
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    index_path.write_text(json.dumps(index, indent=2), encoding="utf-8")

    total_chunks = sum(d["chunks"] for d in documents.values())
    print("Ingestion run report")
    print("  documents scanned : %d" % len(current))
    print("  new               : %d %s" % (len(new_ids), new_ids))
    print("  changed           : %d %s" % (len(changed_ids), changed_ids))
    print("  deleted           : %d %s" % (len(deleted_ids), deleted_ids))
    print("  unchanged         : %d %s" % (len(unchanged_ids), unchanged_ids))
    print("  processed         : %d (new + changed only)" % len(to_process))
    print("  quarantined       : %d %s" % (
        len(quarantined), [q[0] for q in quarantined]))
    for doc_id, issues in quarantined:
        for issue in issues:
            print("    quarantine %s: %s" % (doc_id, issue))
    print("  index documents   : %d" % len(documents))
    print("  index chunks      : %d" % total_chunks)
    print("  model version     : %s" % MODEL_VERSION)
    return 0


if __name__ == "__main__":
    sys.exit(main())
