# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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
