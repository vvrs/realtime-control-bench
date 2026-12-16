"""Build, check and time the Runners of every language. One entry per language in spec/algorithms.yaml says how to start it.

    python tools/run.py build
    python tools/run.py check                        # every output against the reference
    python tools/run.py bench OUT [--quick] [--label TEXT]   # OUT/bench-<language>.jsonl and OUT/machine.json

    --languages installed     (default) those whose toolchain is on PATH; names what the others leave out
    --languages all           every language in the spec
    --languages C++,Rust      just these

Exit status is non-zero if a build or a Runner fails, an output is wrong, a timing record doesn't follow the protocol in the
spec, a result is not in the spec's catalogue, or a language that was asked for lacks a result that the catalogue lists.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import shutil
import subprocess
import sys
from collections import Counter

from catalogue import Catalogue, load_spec
from machine import describe
from validate import validate

ROOT = pathlib.Path(__file__).resolve().parents[1]


class Language:
    """A language of the catalogue on this machine."""

    def __init__(self, name: str, entry: dict):
        self.name, self.needs, self.build_command, self.run_command = name, entry.get("needs"), entry.get("build"), entry["run"]
        self.file = entry.get("file", name.lower())

    @property
    def installed(self) -> bool:
        return self.needs is None or shutil.which(self.needs) is not None

    def build(self) -> None:
        if self.build_command:
            self._shell(self.build_command)

    def records(self, mode: str, path: pathlib.Path, *options: str) -> list[dict]:
        """Run `check` or `bench`, leaving its JSON lines in `path`."""
        path.parent.mkdir(parents=True, exist_ok=True); path.unlink(missing_ok=True)
        self._shell(" ".join([self.run_command, mode, *options, "--out", f'"{path}"']))
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    def info(self) -> dict:
        """Compiler, flags, threads and library versions, as the Runner itself reports them."""
        return json.loads(self._shell(self.run_command + " info", stdout=subprocess.PIPE).stdout)

    def _shell(self, command: str, **kw) -> subprocess.CompletedProcess:
        command = command.replace("{python}", f'"{sys.executable}"')
        p = subprocess.run(command, shell=True, cwd=ROOT, text=True, **kw)
        if p.returncode:
            sys.exit(f"{self.name}: exit status {p.returncode} from: {command}")
        return p


def breach(r: dict, budget: dict) -> str:
    """How a timing record departs from the protocol, or an empty string."""
    n, cold, spent = len(r["ns"]), len(r["cold"]), sum(r["ns"]) * r["batch"] / 1e9
    if not budget["min_samples"] <= n <= budget["max_samples"]:
        return f"{n} samples, not {budget['min_samples']} to {budget['max_samples']}"
    if n < budget["max_samples"] and spent < budget["seconds"] * 0.99:  # 1%: records are rounded to 0.1 ns
        return f"stopped after {n} samples and {spent:.2f} s"
    if n > budget["min_samples"] and spent - max(r["ns"]) * r["batch"] / 1e9 > budget["seconds"] * 1.01:
        return f"went on to {spent:.2f} s"
    if cold > budget["cold_calls"] or cold < budget["cold_calls"] and sum(r["cold"]) < budget["cold_seconds"] * 0.99e9:
        return f"{cold} cold calls in {sum(r['cold']) / 1e9:.2f} s"
    return ""


def complete(records: list[dict], cat: Catalogue, required: list[str]) -> bool:
    """Compare what was recorded with the catalogue. Prints the differences; True if none is an error."""
    count = Counter((r["impl"], r["algo"]) for r in records)
    unlisted = [pair for pair in count if pair not in cat.expected()]
    twice = [pair for pair, n in count.items() if n > 1]
    missing = [pair for pair in cat.expected() if pair not in count]
    absent = [pair for pair in missing if pair in cat.expected(required)]
    for title, pairs in (("NOT IN THE CATALOGUE (add to `languages` in spec/algorithms.yaml)", unlisted), ("REPORTED TWICE", twice),
                         ("MISSING", absent), ("Left out", [p for p in missing if p not in absent])):
        if pairs:
            print(f"\n{title}:\n  " + "\n  ".join(by_language(pairs, cat)))
    return not (unlisted or twice or absent)


def by_language(pairs: list[tuple[str, str]], cat: Catalogue) -> list[str]:
    """One line per language: all of it, or its implementations with their algorithms."""
    lines, algos = [], {}
    for impl, algo in pairs:
        algos.setdefault(impl, []).append(algo)
    for lang in cat.languages:
        if not set(cat.expected([lang])) - set(pairs):
            lines.append(f"{lang}: every implementation")
            for impl, _ in cat.expected([lang]):
                algos.pop(impl, None)
        elif some := [i for i in algos if cat.implementations.get(i, {}).get("language") == lang]:
            lines.append(f"{lang}: " + ", ".join(f"{i} ({' '.join(algos.pop(i))})" for i in some))
    return lines + [f"{i} ({' '.join(a)})" for i, a in algos.items()]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("mode", choices=["build", "check", "bench"])
    ap.add_argument("out", nargs="?", type=pathlib.Path, help="result directory (bench)")
    ap.add_argument("--languages", default="installed")
    ap.add_argument("--quick", action="store_true", help="smoke test: the protocol's `quick` budget")
    ap.add_argument("--label", default="", help="description of this machine")
    args = ap.parse_args()
    if args.mode == "bench" and not args.out:
        ap.error("bench needs a result directory")
    spec = load_spec(); cat = Catalogue(spec)
    every = {name: Language(name, entry) for name, entry in cat.languages.items()}
    asked = {"installed": [], "all": list(every)}.get(args.languages, args.languages.split(","))
    if unknown := [name for name in asked if name not in every]:
        ap.error(f"--languages: {', '.join(unknown)} not in {', '.join(every)}")
    for name in asked:
        if not every[name].installed:
            sys.exit(f"{name}: {every[name].needs} not found")
    for lang in every.values():
        if not asked and not lang.installed:
            print(f"{lang.name}: {lang.needs} not found, skipping")
    chosen = [every[name] for name in asked] or [lang for lang in every.values() if lang.installed]

    for lang in chosen:
        lang.build()
    if args.mode == "build":
        return 0
    if args.mode == "check":
        records = [r for lang in chosen for r in lang.records("check", ROOT / "build" / "checks" / f"{lang.file}.jsonl")]
        ok = validate(records, spec)
        return 0 if complete(records, cat, asked) and ok else 1

    budget = spec["protocol"]["quick" if args.quick else "full"]
    out = args.out.resolve(); out.mkdir(parents=True, exist_ok=True)
    records, info = [], {}
    for lang in chosen:
        print(f"\n{lang.name}", flush=True)
        info[lang.name] = lang.info()
        records += lang.records("bench", out / f"bench-{lang.file}.jsonl", *["--quick"] * args.quick)
    machine = out / "machine.json"
    earlier = json.loads(machine.read_text()).get("languages", {}) if machine.exists() else {}  # from a run with other languages
    machine.write_text(json.dumps(dict(**describe(args.label), protocol=budget, languages={**earlier, **info}), indent=1) + "\n")
    breaches = [f"{r['impl']} ({r['algo']}): {why}" for r in records if (why := breach(r, budget))]
    if breaches:
        print("\nNOT FOLLOWING THE PROTOCOL in spec/algorithms.yaml:\n  " + "\n  ".join(breaches))
    return 0 if complete(records, cat, asked) and not breaches else 1


if __name__ == "__main__":
    sys.exit(main())
