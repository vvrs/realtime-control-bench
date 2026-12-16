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
- `spec/algorithms.yaml` lists every language, implementation and jitter scenario once, with the names the page shows. The page, `make check` and `make bench` read that list, so new entries appear on the page without editing it.
- `tools/run.py` builds, checks and times every language, from one entry per language in the spec. `make check` and `make bench` name every listed implementation that gave no result; with `LANGUAGES=all` (used by CI) they fail on it. Before, the check passed with whole languages missing. The `bench-<language>`, `build-<language>` and `machine` targets are gone: use `LANGUAGES=C++`.
- One timing protocol for every implementation, in the spec: up to 200 cold calls, then samples until 2.5 s or 5,000, at least 30. Python stopped at 3,000, several implementations had limits of their own, and a wrong guess from the first calls could cut sampling short. A run whose records don't follow the protocol fails.
- `machine.json` records the compiler, flags, threads and libraries that each runner reports about itself, instead of fixed text.
- Timing records no longer have a `lib` field; the implementation's name is in the spec.

### Added
- GitHub Actions result set of 2026-12-16 (AMD EPYC 9V74, 4 vCPUs), the first with the changes above. It replaces the 2026-12-15 one in the README. The two ran on different CPUs, so a difference between them is not only due to the code.

### Fixed
- The site deploys when GitHub is slow to list the uploaded files: it uploads and deploys in separate jobs and tries twice.
- The page says NumPy is 30× faster than plain Python for MPPI, as measured in every result set, not 10×, and its jitter text fits machines with any number of cores.
- Rust is built with `target-cpu=native`, as documented. `make` started cargo outside `impl/rust`, where it doesn't read that setting, so the GitHub Actions result set of 2026-12-15 has a generic build: on a Ryzen 9 7900X, nalgebra's MPC N=40 took 2.6 times as long with it.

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
