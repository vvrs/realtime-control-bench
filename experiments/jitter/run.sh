#!/usr/bin/env bash
# Measure 1 kHz loop wake-up lateness: idle, with every core busy, and (if permitted) with SCHED_FIFO under load.
# usage: experiments/jitter/run.sh OUT_DIR [N_TICKS]
set -euo pipefail
OUT=${1:?output directory}; N=${2:-10000}
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT" "$HERE/build"
g++ -std=gnu++23 -O2 -o "$HERE/build/loop_cpp" "$HERE/loop.cpp"
LOOP="$HERE/build/loop_cpp"
withload() {  # one CPU hog per core
  local pids=(); for _ in $(seq "$(nproc)"); do yes > /dev/null & pids+=($!); done
  sleep 0.5; "$@" || true; kill "${pids[@]}" 2>/dev/null; wait "${pids[@]}" 2>/dev/null || true
}
echo "jitter: C++ idle";            "$LOOP" "$N" > "$OUT/loop-cpp_idle.json"
echo "jitter: Python idle";         python3 "$HERE/loop.py" "$N" > "$OUT/loop-py_idle.json"
echo "jitter: C++ under load";      withload "$LOOP" "$N" > "$OUT/loop-cpp_load.json"
echo "jitter: Python under load";   withload python3 "$HERE/loop.py" "$N" > "$OUT/loop-py_load.json"
if "$LOOP" 10 f > /dev/null 2>&1 || sudo -n "$LOOP" 10 f > /dev/null 2>&1; then
  RUN="$LOOP"; "$LOOP" 10 f > /dev/null 2>&1 || RUN="sudo -n $LOOP"
  echo "jitter: C++ SCHED_FIFO under load"; withload $RUN "$N" f > "$OUT/loop-cpp_fifo_load.json"
else
  echo "jitter: SCHED_FIFO not permitted here; skipping that scenario"
fi
