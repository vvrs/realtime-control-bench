# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed
- `check` now runs the same control update that `bench` times, for several calls, and compares its full output. Before, MPPI's check covered only a single noise-free rollout, so errors in the threading, weights or update went unnoticed.
- MPPI clamps its stored input sequence to the input limit in every language; only JavaScript did before. MPPI timings from earlier result sets are not directly comparable.
- Check records and `generated/reference.json` hold one list per call.
- `spec/generate.py --check` covers every file in `generated/`. Before, a stale or hand-edited `.h`, `.rs`, `.jl` or `.js` file passed.
- The Python QP-library implementations read the terminal cost from `generated/params.json` instead of recomputing it.
- C++ is now C++23, supported on GCC 12 or newer (it was C++17). CI also builds and validates it with GCC 12.
- The MPC implementations are registered for every horizon in `spec/algorithms.yaml`, in every language.
- The matrix-vector size sweep is now nine ordinary algorithms, `mv2` to `mv512`: same timing protocol and correctness check as the rest, with Rust added. `make sweep` and the `sweep-*.json` files are gone; older result sets still display.
- Julia's plain matrix-vector loop reads the matrix in memory order, like the other languages. Before, it walked across columns and was several times slower at large n.
- `spec/algorithms.yaml` lists every language, implementation and jitter scenario once, with the names the page shows. The page, `tools/validate.py` and `tools/aggregate.py` read that list, so new entries appear on the page without editing it.
- `make check` names every listed implementation that gave no output, and `make check REQUIRE=all` (used by CI) fails on it. Before, the check passed with whole languages missing.
- Timing records no longer have a `lib` field; the implementation's name is in the spec.

## [0.1.0] - 2026-12-14

### Added
- Shared problem spec (`spec/algorithms.yaml`) and generator writing parameters for Python, C++, Rust, Julia and JavaScript, plus reference outputs.
- Implementations of PID, LQR 12×4, linear MPC (N = 10, 20, 40) and MPPI 1024×30 in Python (plain, NumPy, Numba, OSQP, Clarabel, cvxpy), C++ (plain, Eigen fixed/dynamic, OpenMP), Rust (plain, nalgebra, rayon), Julia (plain, BLAS, StaticArrays, threads) and JavaScript.
- `tools/validate.py` correctness check against the references; CI runs it for all five languages.
- Loop wake-up jitter and matrix-vector size-sweep experiments.
- Reference result set: Intel Xeon 2.3 GHz cloud VM, 2 vCPUs (Python, C++, Rust, JavaScript).
- GitHub Actions result set with all five languages (Intel Xeon 6975P-C, 4 vCPUs).
- Interactive explainer site with live cart-pole, stability-map, Nyquist and navigation-stack simulations, and a result-set selector.
- Dockerfile with every toolchain; workflows for CI, full benchmark runs on GitHub Actions, and GitHub Pages.
