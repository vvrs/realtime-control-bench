"""Turn raw run directories into the web page's data files.

    python tools/aggregate.py results/<run-id> [results/<run-id> ...]

For each run writes site/data/<run-id>.json (percentiles, log-binned histograms, 200-point quantile functions,
warm-up traces, jitter and sweep data) and rebuilds site/data/index.json from every run under results/.
"""
from __future__ import annotations

import json
import pathlib
import sys

import numpy as np
import yaml

ROOT = pathlib.Path(__file__).resolve().parents[1]
EDGES = np.logspace(0, 9, 9 * 12 + 1)  # 1 ns .. 1 s, 12 bins per decade
QS = np.linspace(0, 1, 201)
LOOPS = ["cpp_idle", "py_idle", "cpp_load", "py_load", "cpp_fifo_load"]


def pack(a) -> dict:
    a = np.asarray(a, float)
    h, _ = np.histogram(np.clip(a, 1.01, 9.99e8), EDGES)
    nz = np.nonzero(h)[0]
    lo, hi = (int(nz[0]), int(nz[-1]) + 1) if len(nz) else (0, 0)
    return dict(n=len(a), min=float(a.min()), p50=float(np.percentile(a, 50)), p90=float(np.percentile(a, 90)),
                p99=float(np.percentile(a, 99)), p999=float(np.percentile(a, 99.9)), max=float(a.max()), mean=float(a.mean()),
                hlo=lo, h=h[lo:hi].tolist(), q=[round(float(v), 1) for v in np.quantile(a, QS)])


def old_sweep(run: pathlib.Path) -> dict:
    """The matrix-vector sweep of result sets from 2026-12-15 and earlier, which have `sweep-<language>.json` instead of `mv*` records."""
    sweep = {}
    for f in sorted(run.glob("sweep-*.json")):
        sweep.update(json.loads(f.read_text()))
    return {"cpp-eigen-dyn" if k == "cpp-eigen" else k: v for k, v in sweep.items()}  # Eigen's size was dynamic there too


def aggregate(run: pathlib.Path) -> dict:
    runs, mv = [], {}
    for f in sorted(run.glob("bench-*.jsonl")):
        for line in f.read_text().splitlines():
            if not line.startswith("{"):
                continue
            r = json.loads(line)
            if r["algo"].startswith("mv"):  # the page plots only medians against n
                mv.setdefault(r["impl"], {})[int(r["algo"][2:])] = float(np.median(r["ns"]))
                continue
            d = dict(impl=r["impl"], lang=r["lang"], lib=r["lib"], algo=r["algo"], batch=r["batch"])
            d.update(pack(r["ns"]))
            d["first"] = float(r["cold"][0]); d["cold"] = [round(v, 1) for v in r["cold"][:60]]
            runs.append(d)
    loops = {}
    for k in LOOPS:
        f = run / f"loop-{k}.json"
        if f.exists():
            a = np.array(json.loads(f.read_text()), float)
            p = pack(a); p["trace"] = [round(v / 1e3, 1) for v in a[:3000]]
            p["over500"] = int((a > 5e5).sum()); p["over1ms"] = int((a > 1e6).sum()); loops[k] = p
    sizes = sorted({n for medians in mv.values() for n in medians})
    sweep = dict(sizes=sizes, **{impl: [medians.get(n) for n in sizes] for impl, medians in mv.items()}) if mv else old_sweep(run)
    spec = yaml.safe_load((ROOT / "spec" / "algorithms.yaml").read_text())
    machine = json.loads((run / "machine.json").read_text()) if (run / "machine.json").exists() else {}
    return dict(id=run.name, meta=machine, edges=dict(lo=0, per_decade=12), runs=runs, loops=loops, sweep=sweep,
                mpc_iters={str(k): v for k, v in spec["problem"]["mpc"]["iters"].items()})


def main(paths):
    out = ROOT / "site" / "data"; out.mkdir(parents=True, exist_ok=True)
    for p in paths:
        run = pathlib.Path(p).resolve()
        d = aggregate(run)
        (out / f"{run.name}.json").write_text(json.dumps(d, separators=(",", ":")))
        print(f"{run.name}: {len(d['runs'])} timing records, {len(d['loops'])} jitter runs, {len(d['sweep'])} sweep series")
    index = []
    for run in sorted((ROOT / "results").iterdir()):
        if run.is_dir() and (out / f"{run.name}.json").exists():
            m = json.loads((run / "machine.json").read_text()) if (run / "machine.json").exists() else {}
            langs = sorted({r["lang"] for r in json.loads((out / f"{run.name}.json").read_text())["runs"]})
            index.append(dict(id=run.name, label=m.get("label", run.name), date=m.get("date", ""), languages=langs,
                              default=bool(m.get("default", False))))
    index.sort(key=lambda r: (not r["default"], r["date"]), reverse=False)
    (out / "index.json").write_text(json.dumps(index, indent=1))
    print(f"index: {len(index)} runs")


if __name__ == "__main__":
    main(sys.argv[1:])
