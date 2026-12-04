# Chapter 17 code: incremental ingestion pipeline

A complete, runnable incremental ingestion pipeline in Python 3, standard library only. It ingests sample documents, computes content hashes, detects new, changed and deleted documents against a stored manifest, chunks and embeds changed documents only, runs data quality checks, writes an index manifest, and prints a run report.

The embedding is a deterministic hashed bag of words vector. It is a stand-in for a real embedding model: local, free and stable across runs. Swap the `embed` function for a model call in production and keep the rest of the pipeline unchanged.

## Files

- `ingest_pipeline.py` : the main program, printed in full in Chapter 17.
- `docs/` : four sample source documents (refund policy, shipping guide, account help, warranty).
- `state/` : created on the first run. Holds `manifest.json` (the stored hashes) and `index.json` (chunk vectors).

## Setup

You need Python 3.9 or newer. No packages to install.

```bash
cd code/ch17
```

## Run

First run, everything is new:

```bash
python3 ingest_pipeline.py --docs docs --state state
```

Expected output:

```text
Ingestion run report
  documents scanned : 4
  new               : 4 ['account-help', 'refund-policy', 'shipping-guide', 'warranty']
  changed           : 0 []
  deleted           : 0 []
  unchanged         : 0 []
  processed         : 4 (new + changed only)
  quarantined       : 0 []
  index documents   : 4
  index chunks      : 8
  model version     : hashbow-v1
```

Second run, nothing changed, nothing is reprocessed:

```bash
python3 ingest_pipeline.py --docs docs --state state
```

```text
Ingestion run report
  documents scanned : 4
  new               : 0 []
  changed           : 0 []
  deleted           : 0 []
  unchanged         : 4 ['account-help', 'refund-policy', 'shipping-guide', 'warranty']
  processed         : 0 (new + changed only)
  quarantined       : 0 []
  index documents   : 4
  index chunks      : 8
  model version     : hashbow-v1
```

## See the delta

Edit one document and delete another, then run again:

```bash
sed -i 's/30 days/45 days/' docs/refund-policy.txt
rm docs/warranty.txt
python3 ingest_pipeline.py --docs docs --state state
```

```text
Ingestion run report
  documents scanned : 3
  new               : 0 []
  changed           : 1 ['refund-policy']
  deleted           : 1 ['warranty']
  unchanged         : 2 ['account-help', 'shipping-guide']
  processed         : 1 (new + changed only)
  quarantined       : 0 []
  index documents   : 3
  index chunks      : 6
  model version     : hashbow-v1
```

Only the changed document was chunked and embedded again. The deleted document left the index. The two unchanged documents cost nothing.

To start over, delete the state folder and run again:

```bash
rm -rf state
python3 ingest_pipeline.py --docs docs --state state
```

## Quality checks

Each processed document is checked before it enters the index: empty text is rejected, text under 8 words is flagged as too short, and duplicate chunks inside one document are flagged. A document that fails is quarantined: it is listed in the report, it does not enter the index, and the run continues with the rest.
