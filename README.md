# realtime-control-bench

[![CI](https://github.com/vvrs/realtime-control-bench/actions/workflows/ci.yml/badge.svg)](https://github.com/vvrs/realtime-control-bench/actions/workflows/ci.yml)
[![Site](https://github.com/vvrs/realtime-control-bench/actions/workflows/pages.yml/badge.svg)](https://vvrs.github.io/realtime-control-bench/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**How long does a control algorithm take to compute, and what happens to the robot when it takes too long?**

This repository times the same control algorithms, implemented the same way, in **Python (plain, NumPy, Numba, OSQP, Clarabel, cvxpy), C++ (plain, Eigen, OpenMP), Rust (plain, nalgebra, rayon), Julia (plain, BLAS, StaticArrays, threads) and JavaScript**. Every implementation is checked against shared reference outputs before it is timed. An interactive page then puts those measurements back into simulated robots, to show what rate, latency and jitter do to closed-loop behaviour.

**[Open the interactive explainer →](https://vvrs.github.io/realtime-control-bench/)**

[![The clock in the loop: interactive explainer](docs/img/hero.jpg)](https://vvrs.github.io/realtime-control-bench/)

## What's measured

| Algorithm | What one call does | Why it is here |
|---|---|---|
| **PID** | one update with clamped integrator and filtered derivative | the smallest real controller: pure call overhead |
| **LQR 12×4** | `u = -K x` for a quadrotor-sized system | one small matrix-vector product |
| **MPC N = 10, 20, 40** | condensed QP with input limits on the linearized cart-pole, accelerated projected gradient (FISTA) for a fixed number of iterations; plus OSQP, Clarabel and cvxpy on the sparse formulation | the classic optimization-based controller; horizon length changes both size and conditioning |
| **MPPI 1024×30** | 1,024 noisy rollouts of the nonlinear cart-pole over 30 steps, cost-weighted average | sampling-based control; embarrassingly parallel |
| **Matrix-vector product, n = 2 … 512** | `y = A x` with an n × n matrix | not a controller: the sizes together separate call overhead from arithmetic |

Plus one experiment: **loop wake-up jitter** of a 1 kHz loop (idle, CPU-loaded, `SCHED_FIFO`).

## Headline results

Median time per call, fastest variant per language. Two result sets ship with the repository; the [site](https://vvrs.github.io/realtime-control-bench/#cost) lets you switch between them and see every variant, full distributions and first-call (JIT) costs.

**All five languages**, measured by the [Benchmark workflow](.github/workflows/benchmark.yml) on a GitHub Actions runner ([`gha-ubuntu-24.04-2026-12-15`](results/gha-ubuntu-24.04-2026-12-15/): Intel Xeon 6975P-C, 4 vCPUs):

| | PID | LQR 12×4 | MPC N=10 | MPC N=20 | MPC N=40 | MPPI 1024×30 |
|---|---:|---:|---:|---:|---:|---:|
| **Python** | 540 ns<br><sub>Numba</sub> | 278 ns<br><sub>Numba</sub> | 3.61 µs<br><sub>Numba</sub> | 62.1 µs<br><sub>Numba</sub> | 104 µs<br><sub>OSQP</sub> | 1.22 ms<br><sub>Numba</sub> |
| **JavaScript** | 7.7 ns<br><sub>typed arrays</sub> | 40 ns<br><sub>typed arrays</sub> | 6.80 µs<br><sub>typed arrays</sub> | 202 µs<br><sub>typed arrays</sub> | 10.0 ms<br><sub>typed arrays</sub> | 1.47 ms<br><sub>typed arrays</sub> |
| **Julia** | 3.8 ns<br><sub>plain loops</sub> | 5.5 ns<br><sub>StaticArrays</sub> | 1.47 µs<br><sub>StaticArrays</sub> | 14.0 µs<br><sub>StaticArrays</sub> | 785 µs<br><sub>BLAS</sub> | 265 µs<br><sub>4 threads</sub> |
| **C++** | 3.2 ns<br><sub>plain</sub> | 4.8 ns<br><sub>Eigen</sub> | 1.88 µs<br><sub>plain</sub> | 22.9 µs<br><sub>Eigen</sub> | 486 µs<br><sub>Eigen</sub> | 349 µs<br><sub>OpenMP, 4 threads</sub> |
| **Rust** | 2.9 ns<br><sub>plain</sub> | 5.8 ns<br><sub>nalgebra</sub> | 1.79 µs<br><sub>nalgebra</sub> | 31.3 µs<br><sub>nalgebra</sub> | 975 µs<br><sub>nalgebra</sub> | 362 µs<br><sub>rayon, 4 threads</sub> |

In this run Rust was built for a generic x86-64 CPU by mistake, while C++ was built for this one, so most Rust times are too long, nalgebra's MPC most of all. The build is fixed; the next run will replace these numbers.

**Reference run** on a smaller machine ([`xeon-2vcpu-2026-12-14`](results/xeon-2vcpu-2026-12-14/): Intel Xeon 2.3 GHz cloud VM, 2 vCPUs, stock Linux; no Julia, which could not be installed there):

| | PID | LQR 12×4 | MPC N=10 | MPC N=20 | MPC N=40 | MPPI 1024×30 |
|---|---:|---:|---:|---:|---:|---:|
| **Python** | 334 ns<br><sub>plain</sub> | 211 ns<br><sub>Numba</sub> | 3.48 µs<br><sub>Numba</sub> | 62.2 µs<br><sub>Numba</sub> | 109 µs<br><sub>OSQP</sub> | 1.04 ms<br><sub>Numba, 2 threads</sub> |
| **JavaScript** | 8.3 ns<br><sub>typed arrays</sub> | 45 ns<br><sub>typed arrays</sub> | 13.1 µs<br><sub>typed arrays</sub> | 377 µs<br><sub>typed arrays</sub> | 10.5 ms<br><sub>typed arrays</sub> | 1.68 ms<br><sub>typed arrays</sub> |
| **C++** | 6.8 ns<br><sub>plain</sub> | 7.5 ns<br><sub>plain</sub> | 2.39 µs<br><sub>plain</sub> | 24.2 µs<br><sub>Eigen</sub> | 540 µs<br><sub>Eigen</sub> | 452 µs<br><sub>OpenMP, 2 threads</sub> |
| **Rust** | 2.9 ns<br><sub>plain</sub> | 4.6 ns<br><sub>nalgebra</sub> | 1.74 µs<br><sub>nalgebra</sub> | 28.5 µs<br><sub>nalgebra</sub> | 599 µs<br><sub>nalgebra</sub> | 501 µs<br><sub>rayon, 2 threads</sub> |

Some findings that hold up across the data:

- **Algorithm choice spans five orders of magnitude.** That's far more than language choice for any one algorithm.
- **Small problems are pure overhead.** On the reference VM, NumPy runs a scalar PID 11× slower than plain Python, because each NumPy call costs ≈ 380 ns however small the array.
- **Formulation beats language.** At N = 40 the dense condensed QP is badly conditioned (κ ≈ 5,000) and needs 4,800 iterations. OSQP on the sparse problem, called from Python, is about 5× faster than the hand-written dense solver in C++ on both machines.
- **Compile-time specialization pays for small fixed sizes.** Julia's StaticArrays MPC is the fastest of any implementation at N = 10 and 20 on the runner, but every new size costs about 0.2 s of compilation on its first call. Numba's first MPPI call takes 0.7 s.
- **Tails matter more than medians.** On the reference VM, 82 of 10,000 ticks of a 1 kHz C++ loop woke more than a full period late under CPU load, and `SCHED_FIFO` cut the p99 from 933 µs to 79 µs.

The [explainer](https://vvrs.github.io/realtime-control-bench/) covers the control side too: delay as phase lag, a 1,400-robot stability map that matches the analytical delay margin, and a multi-rate navigation stack.

## Quick start

```bash
git clone https://github.com/vvrs/realtime-control-bench && cd realtime-control-bench
make setup      # Python deps (+ Julia deps if `julia` is on PATH)
make check      # build C++/Rust, run every implementation, compare against the reference outputs
make bench      # full run into results/<date>-<host>/ and rebuild the site data (3 min on a desktop, plus the build)
make serve      # preview the page at http://localhost:8000
```

Requirements: Python ≥ 3.10, a C++23 compiler (GCC 12 or newer), CMake ≥ 3.20 and Eigen 3.4 (fetched automatically if not installed). Rust, Node ≥ 20 and Julia ≥ 1.10 are optional: missing toolchains are skipped, and `make check` names what it left out. `LANGUAGES=all` insists on every language, and `LANGUAGES=C++,Rust` picks some. For a quick smoke test use `make bench QUICK=--quick RUN=smoke`. A single Docker image with every toolchain is in [`docker/`](docker/Dockerfile):

```bash
docker build -t rtcb -f docker/Dockerfile .
docker run --rm -v "$PWD/results:/work/results" rtcb make bench RUN=my-machine
```

Run it on your robot's computer: the numbers that matter are the ones from your target hardware. Pull requests with result sets from real robot computers (Jetson, Raspberry Pi, NUC, industrial PCs, PREEMPT_RT kernels) are very welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Repository layout

```
spec/            algorithms.yaml (problem data, timing protocol, catalogue of algorithms, languages, implementations) and generate.py
generated/       params for every language (.json .h .rs .jl .js) and reference.json, written by spec/generate.py
impl/python/     rtcb package: harness + plain / NumPy / Numba / OSQP / Clarabel / cvxpy implementations
impl/cpp/        CMake project: plain loops, Eigen (fixed and dynamic), OpenMP
impl/rust/       Cargo project: plain arrays, nalgebra, rayon
impl/julia/      Julia project: plain loops, LinearAlgebra (BLAS), StaticArrays, threads
impl/js/         Node runner for site/ctl.js, the same file the web page runs
experiments/     loop wake-up jitter (C++/Python)
tools/           run.py builds, checks and times every language; aggregate.py makes the site data
results/<run>/   raw timing samples (JSON lines), jitter traces and machine.json for each run
site/            the interactive explainer (static; deployed to GitHub Pages)
docs/            methodology, how to add an algorithm or a language, results format
```

## How it works

1. **One problem definition.** [`spec/algorithms.yaml`](spec/algorithms.yaml) defines the cart-pole, the gains and the MPC/MPPI settings. [`spec/generate.py`](spec/generate.py) discretizes and condenses everything once and writes it in every language's native format. No implementation recomputes problem data, so they all solve exactly the same numbers.
2. **Correctness first.** Every language has a `check` mode that runs the same control updates the benchmark times, with fixed noise for MPPI. [`tools/run.py`](tools/run.py) compares every output with [`generated/reference.json`](generated/reference.json) within the tolerance the spec sets (1e-9 relative for PID, LQR, MPPI and the matrix-vector product; 1e-6 to 1e-5 absolute for fixed-iteration MPC; the true optimum ± 5e-3 for QP libraries). CI fails on any mismatch, and on any implementation in the spec's catalogue that gave no output.
3. **One timing protocol.** Each language has a small harness that follows the protocol in the spec, with no exceptions per language or implementation. The first calls are timed one by one (JIT compilation shows up here). Then come steady-state samples, up to 5,000 or 2.5 s, with sub-microsecond work timed in batches of 50–1,000. Every sample is stored, not just a mean, and a run fails if its records don't follow the protocol. Details are in [docs/methodology.md](docs/methodology.md).
4. **Results as data.** Each run is a directory of JSON lines plus `machine.json`, where every language's own program reports its compiler, flags, threads and library versions. [`tools/aggregate.py`](tools/aggregate.py) turns runs into the page's data files, and the page lets you switch between result sets.

## Extending it

The benchmark is built to grow: new algorithms, new implementations, new machines.

- **Add an algorithm:** [docs/adding-an-algorithm.md](docs/adding-an-algorithm.md)
- **Add an implementation or a language:** [docs/adding-an-implementation.md](docs/adding-an-implementation.md)
- **Add a result set from your hardware:** run `make bench`, then open a PR with `results/<run>/`

Planned and wanted ([open an issue](https://github.com/vvrs/realtime-control-bench/issues/new/choose) to claim one): iLQR / DDP, nonlinear MPC with acados and CasADi, tube MPC, CBF-QP safety filters, EKF / UKF state estimation, OSQP from C, GPU MPPI (JAX, PyTorch, CUDA), and embedded targets (Cortex-M, ESP32).

## Results format

Every timing record is one JSON line: implementation id, language, algorithm, batch size, the steady-state samples in nanoseconds (`ns`), and the first calls (`cold`). See [docs/results-format.md](docs/results-format.md).

## Citing

If you use the benchmark or its data, please cite it; see [CITATION.cff](CITATION.cff) (GitHub shows a "Cite this repository" button).

## License

[MIT](LICENSE). The page uses KaTeX and Google Fonts (Newsreader, Roboto) from their CDNs.
