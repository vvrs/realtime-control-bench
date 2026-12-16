"""Command line: python -m rtcb {bench,check,list,info} [--quick] [--algos pid,mpc20] [--impls py-numpy] [--out FILE]"""
from __future__ import annotations

import argparse
import json
import platform
import sys
import warnings
from importlib.metadata import PackageNotFoundError, version

from .algorithms import FIXED_NOISE, REGISTRY
from .harness import bench, check
from .params import P


def info() -> None:
    """Print what this process runs on, for the result set's machine.json."""
    libraries = {}
    for name in ("numpy", "scipy", "numba", "osqp", "clarabel", "cvxpy"):
        try:
            libraries[name] = version(name)
        except PackageNotFoundError:
            pass
    threads = 1
    if "numba" in libraries:
        import numba
        threads = numba.config.NUMBA_NUM_THREADS
    print(json.dumps(dict(compiler=f"{platform.python_implementation()} {platform.python_version()}", flags="", threads=threads, libraries=libraries)))


def main(argv=None):
    ap = argparse.ArgumentParser(prog="rtcb", description=__doc__)
    ap.add_argument("mode", choices=["bench", "check", "list", "info"])
    ap.add_argument("--quick", action="store_true", help="tiny time budget (CI smoke test)")
    ap.add_argument("--algos", default="", help="comma-separated algorithm ids (default: all)")
    ap.add_argument("--impls", default="", help="comma-separated implementation ids (default: all)")
    ap.add_argument("--out", default="-", help="JSONL output file (default: stdout)")
    a = ap.parse_args(argv)
    warnings.filterwarnings("ignore")
    if a.mode == "info":
        return info()
    sel = [r for r in REGISTRY
           if (not a.algos or r.algo in a.algos.split(",")) and (not a.impls or r.impl in a.impls.split(","))]
    out = sys.stdout if a.out == "-" else open(a.out, "a" if a.mode == "bench" else "w")
    if a.mode == "list":
        for r in sel:
            print(f"{r.impl:14s} {r.algo}")
        return
    if a.mode == "check":
        for r in sel:
            try:
                check(out, r.impl, "Python", r.algo, r.make(FIXED_NOISE), P["check_calls"][r.algo])
            except ImportError as e:
                print(f"skip {r.impl}/{r.algo}: {e}", file=sys.stderr)
        return
    budget = P["protocol"]["quick" if a.quick else "full"]
    if not a.quick:
        try:
            import numba
            numba.set_num_threads(numba.config.NUMBA_NUM_THREADS)
        except ImportError:
            pass
    for r in sel:
        try:
            fn = r.make(None)
        except ImportError as e:
            print(f"skip {r.impl}/{r.algo}: {e}", file=sys.stderr); continue
        bench(out, r.impl, "Python", r.algo, fn, budget, r.batch)


if __name__ == "__main__":
    main()
