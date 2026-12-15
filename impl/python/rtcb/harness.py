"""Timing harness shared by all Python implementations.

Every control update is a zero-argument callable that returns its full output. We time:
  * `cold`: the first calls one by one (includes JIT compilation, cache warm-up),
  * `ns`:   steady-state samples. Work under ~1 us is timed in batches of `batch` calls
            and each sample is the batch mean, so the clock's own overhead doesn't dominate.
Records are written as JSON lines, one per (implementation, algorithm); see docs/results-format.md.
"""
from __future__ import annotations

import json
import time
from dataclasses import dataclass
from typing import Callable, TextIO

import numpy as np

pc = time.perf_counter_ns


@dataclass
class Budget:
    seconds: float = 2.5   # target measuring time per record
    nmax: int = 3000       # cap on samples
    nmin: int = 8
    ncold: int = 40

    @classmethod
    def quick(cls) -> "Budget":
        return cls(seconds=0.05, nmax=50, nmin=3, ncold=3)


def bench(out: TextIO, impl: str, lang: str, lib: str, algo: str, fn: Callable[[], object],
          budget: Budget, batch: int = 1, scale: float = 1.0, ncold: int | None = None, nmax: int | None = None,
          nmin: int | None = None) -> dict:
    """Time fn and write one record. `scale` stretches the time budget for slow implementations."""
    secs = budget.seconds * scale
    cold = []
    for _ in range(ncold or budget.ncold):
        t = pc(); fn(); cold.append(pc() - t)
        if sum(cold) > secs * 0.4e9:
            break
    est = max(1.0, float(np.median(cold[-10:])))
    n = int(min(nmax or budget.nmax, max(nmin or budget.nmin, secs * 1e9 / (est * batch))))
    s = []
    for _ in range(n):
        t = pc()
        for _ in range(batch):
            fn()
        s.append((pc() - t) / batch)
    rec = dict(impl=impl, lang=lang, lib=lib, algo=algo, batch=batch, ns=[round(v, 1) for v in s], cold=[float(c) for c in cold])
    out.write(json.dumps(rec) + "\n"); out.flush()
    print(f"  {impl:15s} {algo:7s} n={n:5d}  p50={np.median(s) / 1e3:11.3f} us  p99={np.percentile(s, 99) / 1e3:11.3f} us  first={cold[0] / 1e3:10.1f} us", flush=True)
    return rec


def check(out: TextIO, impl: str, lang: str, algo: str, fn: Callable[[], object], calls: int) -> None:
    """Run the control update `bench` times, `calls` times in a row, and record the full output of every call."""
    value = [[float(v) for v in np.ravel(fn())] for _ in range(calls)]
    out.write(json.dumps(dict(impl=impl, lang=lang, algo=algo, value=value)) + "\n")
