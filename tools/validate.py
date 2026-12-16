"""Check every implementation's output against generated/reference.json, and that none is missing.

    python tools/validate.py [--require LANGUAGE[,LANGUAGE...] | --require all] build/checks/*.jsonl

Each input line is {"impl", "lang", "algo", "value": [[...], ...]} as written by `<runner> check`, one list per call.
Exit status is non-zero if
  * an output disagrees with the reference beyond the tolerance in spec/algorithms.yaml,
  * an output is not in the spec's catalogue of implementations, or is reported twice, or
  * a required language lacks an output that the catalogue lists. Without --require, missing outputs are only named,
    because a machine need not have every toolchain.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys

import numpy as np

from catalogue import Catalogue, load_spec

ROOT = pathlib.Path(__file__).resolve().parents[1]


def compare(got, want, atol: float, rtol: float) -> tuple[float, bool]:
    """The largest absolute error, and whether every value is within tolerance."""
    if [len(call) for call in got] != [len(call) for call in want]:
        return float("inf"), False
    got, want = np.array(got, float), np.array(want, float)
    err = np.abs(got - want)
    return float(err.max()), bool(np.all(err <= atol + rtol * np.abs(want)))


def describe(missing: list[tuple[str, str]], cat: Catalogue) -> list[str]:
    """One line per language: the whole language, or its implementations with the algorithms each one lacks."""
    lines = []
    for lang in cat.languages:
        impls = [i for i, e in cat.implementations.items() if e["language"] == lang]
        lacks = {i: [a for impl, a in missing if impl == i] for i in impls}
        if all(lacks[i] == cat.implementations[i]["algorithms"] for i in impls):
            lines.append(f"{lang}: every implementation")
        elif any(lacks.values()):
            lines.append(f"{lang}: " + ", ".join(f"{i} ({' '.join(algos)})" for i, algos in lacks.items() if algos))
    return lines


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+", type=pathlib.Path)
    ap.add_argument("--require", default="", help="languages that must be complete, by their name in the spec, or `all`")
    args = ap.parse_args()
    spec = load_spec(); cat = Catalogue(spec)
    required = set(cat.languages) if args.require == "all" else {x for x in args.require.split(",") if x}
    if required - set(cat.languages):
        ap.error(f"--require: {', '.join(sorted(required - set(cat.languages)))} not in {', '.join(cat.languages)}")
    reference = json.loads((ROOT / "generated" / "reference.json").read_text())

    records = [json.loads(line) for f in args.files for line in f.read_text().splitlines() if line.startswith("{")]
    outputs = {(r["impl"], r["algo"]): r["value"] for r in records}
    expected = [(i, a) for i, e in cat.implementations.items() for a in e["algorithms"]]
    pairs = [(r["impl"], r["algo"]) for r in records]
    twice = sorted({pair for pair in pairs if pairs.count(pair) > 1})
    unlisted = [pair for pair in outputs if pair not in expected]
    missing = [pair for pair in expected if pair not in outputs]

    print(f"{'language':11s} {'implementation':15s} {'algorithm':9s} {'max |error|':>12s}")
    bad = 0
    for impl, algo in (pair for pair in expected if pair in outputs):
        entry, tol = cat.implementations[impl], cat.algorithms[algo]["check"]
        key, atol, rtol = algo, tol.get("atol", 0.0), tol.get("rtol", 0.0)
        if entry.get("reference") == "optimum":
            key, atol, rtol = f"{algo}_opt", spec["optimum_atol"], 0.0
        err, ok = compare(outputs[impl, algo], reference[key], atol, rtol)
        bad += not ok
        print(f"{entry['language']:11s} {impl:15s} {algo:9s} {err:12.3e}  {'ok' if ok else 'MISMATCH'}")

    checked = len(expected) - len(missing)
    print(f"\n{checked - bad}/{checked} implementation outputs match the reference" +
          (f"; {len(missing)} more in the catalogue have no output." if missing else "."))
    if unlisted:
        print("\nNOT IN THE CATALOGUE (add to `languages` in spec/algorithms.yaml): " + ", ".join(f"{i} ({a})" for i, a in unlisted))
    if twice:
        print("\nREPORTED TWICE: " + ", ".join(f"{i} ({a})" for i, a in twice))
    absent = [pair for pair in missing if cat.implementations[pair[0]]["language"] in required]
    for title, part in (("MISSING", absent), ("Not checked, no output", [p for p in missing if p not in absent])):
        if part:
            print(f"\n{title}:\n  " + "\n  ".join(describe(part, cat)))
    return 1 if bad or unlisted or twice or absent or not checked else 0


if __name__ == "__main__":
    sys.exit(main())
