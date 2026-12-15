"""Record the machine and toolchain a run used.  usage: python tools/machine_info.py OUT_DIR [--label TEXT]"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import pathlib
import platform
import subprocess


def sh(cmd: str) -> str:
    try:
        out = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=60).stdout.strip()
        return out.splitlines()[0] if out else ""
    except Exception:
        return ""


def pyver(mod: str) -> str:
    try:
        m = __import__(mod); return getattr(m, "__version__", "")
    except Exception:
        return ""


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("out"); ap.add_argument("--label", default="")
    a = ap.parse_args()
    cpu = sh("lscpu | sed -n 's/^Model name:[[:space:]]*//p'") or platform.processor()
    info = dict(
        label=a.label or f"{cpu}, {os.cpu_count()} logical CPUs",
        date=datetime.date.today().isoformat(),
        cpu=cpu, logical_cpus=os.cpu_count(), os=f"{platform.system()} {platform.release()}",
        kernel_preempt=sh("uname -v"),
        github_actions=bool(os.environ.get("GITHUB_ACTIONS")), runner=os.environ.get("RUNNER_NAME", ""),
        commit=sh("git rev-parse --short HEAD"),
        toolchains=dict(
            gpp=sh("g++ --version"), cmake=sh("cmake --version"), eigen=sh("pkg-config --modversion eigen3"),
            rustc=sh("rustc --version"), node=sh("node --version"), julia=sh("julia --version"),
            python=platform.python_version(),
            numpy=pyver("numpy"), scipy=pyver("scipy"), numba=pyver("numba"), osqp=pyver("osqp"),
            clarabel=pyver("clarabel"), cvxpy=pyver("cvxpy"),
        ),
        flags=dict(cpp="C++23, -O3 -march=native (CMake Release), OpenMP", rust="--release, target-cpu=native", julia="-O2 default, -t auto"),
    )
    p = pathlib.Path(a.out); p.mkdir(parents=True, exist_ok=True)
    (p / "machine.json").write_text(json.dumps(info, indent=1))
    print(json.dumps(info, indent=1))


if __name__ == "__main__":
    main()
