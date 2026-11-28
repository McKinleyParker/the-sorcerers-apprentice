#!/usr/bin/env python3
"""
build_pool.py - assemble the 10,000 names the site draws from.

Pool = the 50 curated highlights + every exact phrase whose words are all in real
English use (zipf >= 4.0), 3-4 words long. That keeps the bubbles readable: no
"cancer properties there", no two-letter debris.

The solver output (anagram_results.csv, ~300 MB) and the curated highlights file are not
committed here, so pass their paths:

    python tools/build_pool.py path/to/anagram_results.csv path/to/highlights_top50.csv
"""
import csv
import json
import random
import sys
from pathlib import Path

from wordfreq import zipf_frequency

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else "anagram_results.csv")
CURATED = Path(sys.argv[2] if len(sys.argv) > 2 else "highlights_top50.csv")
OUT = Path(__file__).resolve().parent.parent / "data" / "names.json"
WANT = 10000
MIN_ZIPF = 4.0


def zf(w):
    return zipf_frequency(w, "en")


def main():
    pool = set()
    with CURATED.open(encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            pool.add(row["phrase"])

    scanned = 0
    with SRC.open(encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if row["tier"] != "exact":
                continue
            words = row["phrase"].split()
            if not (3 <= len(words) <= 4):
                continue
            if min(zf(w) for w in words) < MIN_ZIPF:
                continue
            pool.add(row["phrase"])
            scanned += 1

    names = sorted(pool)
    print(f"readable pool: {len(names):,} phrases ({scanned:,} from the CSV + curated)")
    if len(names) < WANT:
        sys.exit(f"pool too small: {len(names)} < {WANT}")

    rng = random.Random(42)
    picked = rng.sample(names, WANT)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(picked, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {len(picked):,} names -> {OUT} ({OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
