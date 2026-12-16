"""The computer a result set was measured on, for its machine.json. What each Runner was built with comes from the Runner."""
from __future__ import annotations

import datetime
import os
import pathlib
import platform
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]


def output(*command: str) -> str:
    try:
        return subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=60).stdout.strip()
    except OSError:
        return ""


def describe(label: str) -> dict:
    cpu = next((line.split(":", 1)[1].strip() for line in output("lscpu").splitlines() if line.startswith("Model name:")), platform.processor())
    return dict(
        label=label or f"{cpu}, {os.cpu_count()} logical CPUs",
        date=datetime.date.today().isoformat(),
        cpu=cpu, logical_cpus=os.cpu_count(), os=f"{platform.system()} {platform.release()}",
        kernel_preempt=output("uname", "-v"),
        github_actions=bool(os.environ.get("GITHUB_ACTIONS")), runner=os.environ.get("RUNNER_NAME", ""),
        commit=output("git", "describe", "--always", "--dirty", "--exclude", "*"),  # "-dirty": measured with uncommitted changes
    )
