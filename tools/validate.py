"""Compares the outputs that the Runners' `check` mode recorded with generated/reference.json and with the catalogue."""
from __future__ import annotations

import json
import pathlib

import numpy as np

from catalogue import Catalogue

ROOT = pathlib.Path(__file__).resolve().parents[1]


def compare(got, want, atol: float, rtol: float) -> tuple[float, bool]:
    """The largest absolute error, and whether every value is within tolerance."""
    if [len(call) for call in got] != [len(call) for call in want]:
        return float("inf"), False
    got, want = np.array(got, float), np.array(want, float)
    err = np.abs(got - want)
    return float(err.max()), bool(np.all(err <= atol + rtol * np.abs(want)))


def validate(records: list[dict], spec: dict) -> bool:
    """Print a table of every output against the reference; True if all are within the tolerance in the spec.

    Each record is {"impl", "lang", "algo", "value": [[...], ...]}, with one list per call.
    """
    cat = Catalogue(spec)
    reference = json.loads((ROOT / "generated" / "reference.json").read_text())
    outputs = {(r["impl"], r["algo"]): r["value"] for r in records}
    listed = [pair for pair in cat.expected() if pair in outputs]
    print(f"{'language':11s} {'implementation':15s} {'algorithm':9s} {'max |error|':>12s}")
    bad = 0
    for impl, algo in listed:
        entry, tol = cat.implementations[impl], cat.algorithms[algo]["check"]
        key, atol, rtol = algo, tol.get("atol", 0.0), tol.get("rtol", 0.0)
        if entry.get("reference") == "optimum":
            key, atol, rtol = f"{algo}_opt", spec["optimum_atol"], 0.0
        err, ok = compare(outputs[impl, algo], reference[key], atol, rtol)
        bad += not ok
        print(f"{entry['language']:11s} {impl:15s} {algo:9s} {err:12.3e}  {'ok' if ok else 'MISMATCH'}")
    print(f"\n{len(listed) - bad}/{len(listed)} implementation outputs match the reference.")
    return bad == 0 and bool(listed)
