"""Load generated/params.json (written by spec/generate.py)."""
from __future__ import annotations

import json
import os
import pathlib


def repo_root() -> pathlib.Path:
    env = os.environ.get("RTCB_ROOT")
    if env:
        return pathlib.Path(env)
    p = pathlib.Path(__file__).resolve()
    for parent in p.parents:
        if (parent / "spec" / "algorithms.yaml").exists():
            return parent
    raise FileNotFoundError("cannot find the repository root; set RTCB_ROOT")


P = json.loads((repo_root() / "generated" / "params.json").read_text())
