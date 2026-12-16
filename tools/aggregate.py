"""Turn raw run directories into the web page's data files.

    python tools/aggregate.py results/<run-id> [results/<run-id> ...]

For each run writes site/data/<run-id>.json (percentiles, log-binned histograms, 200-point quantile functions,
warm-up traces, jitter and sweep data) and rebuilds site/data/index.json from every run under results/.
Names, colours and display order come from the catalogue in spec/algorithms.yaml, whatever the raw records say, so the
page needs no list of its own: it shows what is in the file, in the file's order.
"""
from __future__ import annotations

import json
import pathlib
import sys

import numpy as np

from catalogue import Catalogue, load_spec

ROOT = pathlib.Path(__file__).resolve().parents[1]
EDGES = np.logspace(0, 9, 9 * 12 + 1)  # 1 ns .. 1 s, 12 bins per decade
QS = np.linspace(0, 1, 201)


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


def old_languages(machine: dict) -> dict:
    """What machine.json has under `languages`, for result sets from 2026-12-15 and earlier. Their flags were fixed text."""
    tools, flags = machine.get("toolchains", {}), machine.get("flags", {})
    packages = ("numpy", "scipy", "numba", "osqp", "clarabel", "cvxpy")
    found = {
        "Python": ("CPython " + tools.get("python", "?"), "", {k: tools[k] for k in packages if tools.get(k)}),
        "JavaScript": (tools.get("node") and "Node " + tools["node"], "", {}),
        "Julia": (tools.get("julia"), flags.get("julia", ""), {}),
        "C++": (tools.get("gpp"), flags.get("cpp", ""), {"Eigen": tools["eigen"]} if tools.get("eigen") else {}),
        "Rust": (tools.get("rustc"), flags.get("rust", ""), {}),
    }
    return {name: dict(compiler=c, flags="" if f == "-" else f, libraries=libs) for name, (c, f, libs) in found.items() if c}


def in_order(ids, catalogued) -> list:
    """The catalogue's order, then ids it doesn't have."""
    return [i for i in catalogued if i in ids] + sorted(i for i in ids if i not in catalogued)


def aggregate(run: pathlib.Path, spec: dict) -> dict:
    cat = Catalogue(spec)
    impls = dict(cat.implementations)  # plus implementations that were retired after this run, under their id
    runs, mv = {}, {}
    for f in sorted(run.glob("bench-*.jsonl")):
        for line in f.read_text().splitlines():
            if not line.startswith("{"):
                continue
            r = json.loads(line)
            impl, algo = r["impl"], r["algo"]
            entry = impls.setdefault(impl, dict(name=impl, language=r["lang"]))
            if algo in cat.sweep:  # the page plots only medians against n
                mv.setdefault(impl, {})[cat.sweep[algo]] = float(np.median(r["ns"]))
                continue
            d = dict(impl=impl, lang=entry["language"], name=entry["name"], algo=algo, batch=r["batch"], **pack(r["ns"]))
            d["first"] = float(r["cold"][0]); d["cold"] = [round(v, 1) for v in r["cold"][:60]]
            runs[impl, algo] = d
    languages = in_order({e["language"] for e in impls.values()}, cat.languages)
    impls = dict(sorted(impls.items(), key=lambda item: languages.index(item[1]["language"])))  # a language's rows stay together
    loops = {}
    for k, scenario in cat.jitter.items():
        f = run / f"loop-{k}.json"
        if f.exists():
            a = np.array(json.loads(f.read_text()), float)
            p = dict(name=scenario["name"], lang=scenario["language"], **pack(a)); p["trace"] = [round(v / 1e3, 1) for v in a[:3000]]
            p["over500"] = int((a > 5e5).sum()); p["over1ms"] = int((a > 1e6).sum()); loops[k] = p
    if mv:
        sizes = sorted({n for medians in mv.values() for n in medians})
        mv = {impl: [medians.get(n) for n in sizes] for impl, medians in mv.items()}
    else:
        mv = old_sweep(run); sizes = mv.pop("sizes", [])
    series = [dict(impl=i, lang=e["language"], name=e.get("short", e["name"]), ns=mv[i]) for i, e in impls.items() if i in mv]
    algos = in_order({algo for _, algo in runs}, cat.algorithms)
    machine = json.loads((run / "machine.json").read_text()) if (run / "machine.json").exists() else {}
    built = machine.get("languages") or old_languages(machine)
    machine["languages"] = {name: built[name] for name in languages if name in built}
    return dict(id=run.name, meta=machine, edges=dict(lo=0, per_decade=12), colours={name: lang["colour"] for name, lang in cat.languages.items()},
                algorithms=[dict(id=a, name=cat.algorithms.get(a, {}).get("name", a)) for a in algos],
                runs=[runs[i, a] for i in impls for a in algos if (i, a) in runs],
                loops=loops, sweep=dict(sizes=sizes, series=series),
                mpc_iters={str(k): v for k, v in spec["problem"]["mpc"]["iters"].items()})


def main(paths):
    spec = load_spec()
    out = ROOT / "site" / "data"; out.mkdir(parents=True, exist_ok=True)
    for p in paths:
        run = pathlib.Path(p).resolve()
        d = aggregate(run, spec)
        (out / f"{run.name}.json").write_text(json.dumps(d, separators=(",", ":")))
        print(f"{run.name}: {len(d['runs'])} timing records, {len(d['loops'])} jitter runs, {len(d['sweep']['series'])} sweep series")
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
