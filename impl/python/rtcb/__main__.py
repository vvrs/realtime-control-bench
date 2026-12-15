"""Command line: python -m rtcb {bench,check,list} [--quick] [--algos pid,mpc20] [--impls py-numpy] [--out FILE]"""
from __future__ import annotations

import argparse
import json
import sys
import warnings

from .algorithms import REGISTRY
from .harness import Budget, bench


def main(argv=None):
    ap = argparse.ArgumentParser(prog="rtcb", description=__doc__)
    ap.add_argument("mode", choices=["bench", "check", "list"])
    ap.add_argument("--quick", action="store_true", help="tiny time budget (CI smoke test)")
    ap.add_argument("--algos", default="", help="comma-separated algorithm ids (default: all)")
    ap.add_argument("--impls", default="", help="comma-separated implementation ids (default: all)")
    ap.add_argument("--out", default="-", help="JSONL output file (default: stdout)")
    a = ap.parse_args(argv)
    warnings.filterwarnings("ignore")
    sel = [r for r in REGISTRY
           if (not a.algos or r.algo in a.algos.split(",")) and (not a.impls or r.impl in a.impls.split(","))]
    out = sys.stdout if a.out == "-" else open(a.out, "a" if a.mode == "bench" else "w")
    if a.mode == "list":
        for r in sel:
            print(f"{r.impl:14s} {r.algo:7s} {r.lib}")
        return
    if a.mode == "check":
        for r in sel:
            try:
                val = [float(v) for v in r.check()]
                out.write(json.dumps({"impl": r.impl, "lang": "Python", "algo": r.algo, "value": val}) + "\n")
            except ImportError as e:
                print(f"skip {r.impl}/{r.algo}: {e}", file=sys.stderr)
        return
    budget = Budget.quick() if a.quick else Budget()
    if not a.quick:
        try:
            import numba
            numba.set_num_threads(numba.config.NUMBA_NUM_THREADS)
        except ImportError:
            pass
    for r in sel:
        try:
            fn = r.make()
        except ImportError as e:
            print(f"skip {r.impl}/{r.algo}: {e}", file=sys.stderr); continue
        kw = {} if a.quick else r.kw
        bench(out, r.impl, "Python", r.lib, r.algo, fn, budget, batch=r.batch, scale=1.0 if a.quick else r.scale, **kw)


if __name__ == "__main__":
    main()
