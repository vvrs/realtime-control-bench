"""Check every implementation's output against generated/reference.json.

    python tools/validate.py build/checks/*.jsonl

Each input line is {"impl", "lang", "algo", "value": [[...], ...]} as written by `<runner> check`, one list per call.
Exit status is non-zero if any implementation disagrees with the reference beyond the tolerance in spec/algorithms.yaml.
"""
from __future__ import annotations

import json
import pathlib
import sys

import numpy as np
import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]


def main(paths: list[str]) -> int:
    spec = yaml.safe_load((ROOT / "spec" / "algorithms.yaml").read_text())
    ref = json.loads((ROOT / "generated" / "reference.json").read_text())
    tol = {a["id"]: a["check"] for a in spec["algorithms"]}
    solvers = set(spec.get("solver_impls", []))
    rows, bad, seen = [], 0, 0
    for p in paths:
        for line in pathlib.Path(p).read_text().splitlines():
            if not line.strip().startswith("{"):
                continue
            r = json.loads(line); seen += 1
            algo = r["algo"]
            key = f"{algo}_opt" if r["impl"] in solvers and f"{algo}_opt" in ref else algo
            want = np.array(ref[key], float); got = np.array(r["value"], float)
            if got.shape != want.shape:
                ok, err = False, float("inf")
            else:
                t = tol[algo]
                if r["impl"] in solvers and key.endswith("_opt"):
                    atol, rtol = spec.get("solver_atol", 5e-3), 0.0
                else:
                    atol, rtol = t.get("atol", 0.0), t.get("rtol", 0.0)
                err = float(np.max(np.abs(got - want)))
                ok = bool(np.all(np.abs(got - want) <= atol + rtol * np.abs(want)))
            bad += not ok
            rows.append((r.get("lang", "?"), r["impl"], algo, err, ok))
    rows.sort()
    print(f"{'language':11s} {'implementation':15s} {'algorithm':9s} {'max |error|':>12s}")
    for lang, impl, algo, err, ok in rows:
        print(f"{lang:11s} {impl:15s} {algo:9s} {err:12.3e}  {'ok' if ok else 'MISMATCH'}")
    print(f"\n{seen - bad}/{seen} implementation outputs match the reference.")
    return 1 if bad or not seen else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
