"""Fails when CodeQL reports a serious finding that nobody has read.

Serious: security severity 7 or more ("high" and "critical"). A finding that was read stands in reviewed.json with its
rule, its file, how many there are, and why it is fine. A new one in the same file changes the count, so it fails again.
Usage: python3 .github/scan/check.py <folder with .sarif files>
"""
import collections
import json
import pathlib
import sys

here = pathlib.Path(__file__).parent
files = sorted(pathlib.Path(sys.argv[1]).rglob("*.sarif"))
if not files:
    sys.exit("No scan result was found, so nothing was checked.")
reviewed = {(r["rule"], r["file"]): r for r in json.loads((here / "reviewed.json").read_text())}

found, minor = collections.defaultdict(list), collections.Counter()
for file in files:
    for run in json.loads(file.read_text())["runs"]:
        tool = run["tool"]
        rules = {r["id"]: r for part in [tool["driver"], *tool.get("extensions", [])] for r in part.get("rules", [])}
        for result in run.get("results", []):
            rule = result.get("ruleId") or result["rule"]["id"]
            place = result["locations"][0]["physicalLocation"]
            score = float(rules.get(rule, {}).get("properties", {}).get("security-severity", 0))
            if score >= 7:
                found[rule, place["artifactLocation"]["uri"]].append(place.get("region", {}).get("startLine", 0))
            else:
                minor[rule] += 1

bad = 0
for (rule, path), lines in sorted(found.items()):
    known = reviewed.get((rule, path))
    ok = known is not None and known["count"] == len(lines)
    bad += not ok
    print(f"{'read' if ok else 'NEW '}  {rule}  {path}:{','.join(map(str, sorted(lines)))}" + (f"\n        {known['why']}" if known else ""))
for rule, n in sorted(minor.items()):
    print(f"minor {rule}  {n}")
print(f"{sum(map(len, found.values()))} serious findings, {bad} places not read yet, {sum(minor.values())} minor ones.")
sys.exit(1 if bad else 0)
