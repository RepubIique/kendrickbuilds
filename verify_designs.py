#!/usr/bin/env python3
"""Prove the ribbon refactor did not change a single client preview page.

Re-renders every design for every token in-process and byte-compares against
what is already on disk. Any difference means the pipeline output moved.
"""
import sys, json, csv
from pathlib import Path

P = Path("/home/macpro/selfhost-consulting/pipeline")
sys.path.insert(0, str(P))
import preview_build as pb            # noqa: E402
from designs import DESIGNS           # noqa: E402

SITE = P / "preview" / "site" / "p"
tokens = json.loads((P / "preview" / "tokens.json").read_text())
rows = {f"{r['name']}|{r['suburb']}": r
        for r in csv.DictReader((P / "data" / "prospects.csv").open())}

# tokens.json direction: "Name|Suburb" -> token, but confirm against disk.
sample_k, sample_v = next(iter(tokens.items()))
if not (SITE / str(sample_v)).is_dir():
    tokens = {v: k for k, v in tokens.items()}

same = diff = missing = 0
for key, token in tokens.items():
    row = rows.get(key)
    if not row or not (SITE / str(token)).is_dir():
        missing += 1
        continue
    f = pb.facts(row)
    for k, label, desc, css, bodyfn in DESIGNS:
        got = pb.render(f, k, css, bodyfn)
        disk_file = SITE / str(token) / f"{k}.html"
        if not disk_file.exists():
            missing += 1
            continue
        if got == disk_file.read_text():
            same += 1
        else:
            diff += 1
            if diff <= 3:
                print(f"DIFFERS {key} {k}: {len(got)} vs {len(disk_file.read_text())}")

print(f"pages identical={same} differing={diff} missing={missing}")
