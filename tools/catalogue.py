"""The catalogue in spec/algorithms.yaml: what the benchmark contains, in display order, with the names to show."""
from __future__ import annotations

import pathlib
from fnmatch import fnmatchcase

import yaml

SPEC = pathlib.Path(__file__).resolve().parents[1] / "spec" / "algorithms.yaml"


class Catalogue:
    """
    algorithms       id -> its entry in the spec
    implementations  id -> its entry in the spec, with `language` added and `algorithms` expanded to a list of ids
    languages        name -> its entry in the spec
    jitter           scenario id -> its entry in the spec
    sweep            id of a matrix-vector product -> its size n
    """

    def __init__(self, spec: dict):
        self.algorithms = {a["id"]: a for a in spec["algorithms"]}
        self.languages = {lang["name"]: lang for lang in spec["languages"]}
        self.implementations = {
            impl: {**entry, "language": lang["name"], "algorithms": self._expand(impl, entry["algorithms"])}
            for lang in spec["languages"] for impl, entry in lang["implementations"].items()}
        self.jitter = spec["jitter"]
        self.sweep = {f"mv{n}": int(n) for n in spec["problem"]["mv"]["batch"]}

    def expected(self, languages=None) -> list[tuple[str, str]]:
        """Every (implementation, algorithm) there should be a result for, in these languages (default: all)."""
        return [(i, a) for i, e in self.implementations.items() if languages is None or e["language"] in languages for a in e["algorithms"]]

    def _expand(self, impl: str, patterns: list[str]) -> list[str]:
        for p in patterns:
            if not any(fnmatchcase(a, p) for a in self.algorithms):
                raise ValueError(f"spec/algorithms.yaml: {impl} lists {p}, which matches no algorithm")
        return [a for a in self.algorithms if any(fnmatchcase(a, p) for p in patterns)]


def load_spec() -> dict:
    return yaml.safe_load(SPEC.read_text())
