"""Timing harness shared by all Python implementations, following the protocol in spec/algorithms.yaml.

Every control update is a zero-argument callable that returns its full output. We time:
  * `cold`: the first calls one by one (includes JIT compilation, cache warm-up),
  * `ns`:   steady-state samples. Work under ~1 us is timed in batches of `batch` calls
            and each sample is the batch mean, so the clock's own overhead doesn't dominate.
Records are written as JSON lines, one per (implementation, algorithm); see docs/results-format.md.
"""
from __future__ import annotations

import json
import time
from typing import Callable, TextIO

import numpy as np

pc = time.perf_counter_ns


def bench(out: TextIO, impl: str, lang: str, algo: str, fn: Callable[[], object], budget: dict, batch: int) -> None:
    """Time fn and write one record. `budget` is one of the protocol's in spec/algorithms.yaml."""
    def timed(calls: int) -> int:
        t = pc()
        for _ in range(calls):
            fn()
        return pc() - t

    cold, spent = [], 0
    while len(cold) < budget["cold_calls"] and spent < budget["cold_seconds"] * 1e9:
        d = timed(1); cold.append(d); spent += d
    s, spent = [], 0
    while len(s) < budget["max_samples"] and (len(s) < budget["min_samples"] or spent < budget["seconds"] * 1e9):
        d = timed(batch); s.append(d / batch); spent += d
    n = len(s)
    rec = dict(impl=impl, lang=lang, algo=algo, batch=batch, ns=[round(v, 1) for v in s], cold=[float(c) for c in cold])
    out.write(json.dumps(rec) + "\n"); out.flush()
    print(f"  {impl:15s} {algo:7s} n={n:5d}  p50={np.median(s) / 1e3:11.3f} us  p99={np.percentile(s, 99) / 1e3:11.3f} us  first={cold[0] / 1e3:10.1f} us", flush=True)


def check(out: TextIO, impl: str, lang: str, algo: str, fn: Callable[[], object], calls: int) -> None:
    """Run the control update `bench` times, `calls` times in a row, and record the full output of every call."""
    value = [[float(v) for v in np.ravel(fn())] for _ in range(calls)]
    out.write(json.dumps(dict(impl=impl, lang=lang, algo=algo, value=value)) + "\n")
