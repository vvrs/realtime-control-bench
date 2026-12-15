# Methodology

## The problem every implementation solves

All problem data comes from [`spec/algorithms.yaml`](../spec/algorithms.yaml) through [`spec/generate.py`](../spec/generate.py):

- **Cart-pole** (gym convention, θ = 0 upright): cart 1 kg, pole 0.1 kg, half-length 0.5 m. It is linearized about upright and discretized with a matrix exponential at Δt = 20 ms.
- **PID**: kp 2, ki 0.5, kd 0.1, Δt 1 ms, first-order derivative filter (α = 0.9), integrator clamp ±5, output clamp ±10. The measurement cycles through a fixed 1,024-sample sine so nothing can be constant-folded.
- **LQR 12×4**: a fixed random gain (seed 7) applied to a fixed state; the size of a quadrotor's full-state feedback.
- **Linear MPC**: Q = diag(10, 1, 50, 1), R = 0.1, terminal cost from the discrete Riccati equation, |u| ≤ 10 N, x₀ = (0.4, 0, 0.18, 0) so the input limit is active. The QP is condensed to `min ½ UᵀHU + (F x₀)ᵀU` and solved by FISTA (accelerated projected gradient) from a cold start for a **fixed** number of iterations: 60, 400 and 4,800 for N = 10, 20, 40. These counts were chosen offline to land within 3×10⁻³ N of the optimum. N = 40 needs so many because the open-loop-unstable plant makes the condensed Hessian ill-conditioned (κ ≈ 5,000).
- **QP libraries** (OSQP, Clarabel, cvxpy→OSQP) solve the *sparse* (uncondensed) formulation of the same problem: OSQP at ε = 10⁻⁴ with warm start, Clarabel set up and solved every call (interior point, no warm start), and cvxpy re-canonicalizing a parametrized problem every call.
- **MPPI**: K = 1,024 samples, N = 30 steps, Δt = 20 ms, σ = 4 N, λ = 1, Euler integration of the nonlinear model, quadratic state and input cost, exponential weighting. The nominal sequence persists between calls, as it would on a robot.

Fixed iteration counts and identical data make the comparison about *the cost of the same arithmetic* in each language. Real deployments warm-start and stop on a tolerance; the explainer's "tails" section shows what that does to the iteration count.

## Correctness

Each implementation's `check` mode writes the values in the registry's `check` field. [`tools/validate.py`](../tools/validate.py) compares them with [`generated/reference.json`](../generated/reference.json):

| algorithm | compared | tolerance |
|---|---|---|
| PID | last output and sum over 1,000 updates | 1e-9 relative |
| LQR | the 4 outputs | 1e-9 relative |
| MPC (fixed-iteration FISTA) | all N inputs | 1e-6 absolute (1e-5 for N = 40) |
| MPC (QP libraries) | all N inputs vs. the true optimum | 5e-3 absolute |
| MPPI | cost of the zero-input rollout (the deterministic part of the code) | 1e-9 relative |

Differences that remain come from floating-point summation order: SIMD in Eigen, nalgebra and BLAS, and FMA contraction.

## Timing protocol (identical in every language)

1. **Cold calls.** Up to 40 calls are timed one by one (200 in JavaScript, where tiered JIT takes longer). They are stored as `cold`, so the first call shows JIT compilation (Numba, Julia, V8) and cache warm-up. Julia's first call is timed through dynamic dispatch (`invokelatest`) before the specialized harness runs; otherwise compilation would happen before the clock starts.
2. **Sample count.** It is chosen so measuring takes ≈ 2.5 s, with a floor of 8 samples and a cap of 5,000. Very slow variants such as pure-Python MPC get a longer budget.
3. **Batching.** Work that takes under about a microsecond (PID, LQR) is timed in batches of 50–1,000 calls, and each sample is the batch mean. This keeps the clock's own cost (20–60 ns) out of the result, but it also smooths the tail for those two algorithms.
4. **Clocks.** `perf_counter_ns` (Python), `std::chrono::steady_clock` (C++), `std::time::Instant` (Rust), `time_ns` (Julia), `process.hrtime.bigint` (Node).
5. **Keeping the optimizer honest.** Inputs pass through an optimization barrier (`asm volatile` in C++, `std::hint::black_box` in Rust, a `Ref` in Julia), and every result is written to a sink.
6. **Build flags.** C++: `-O3 -march=native` (CMake Release) and OpenMP. Rust: `--release` with `target-cpu=native`. Julia: default `-O2`, `-t auto`. Parallel variants use every logical CPU.

Everything is stored, not summarized. The page shows medians, 1st–99th percentile ranges, the worst call, full log-binned histograms and the warm-up trace.

## Loop jitter

[`experiments/jitter`](../experiments/jitter) runs a 1 kHz loop that sleeps to an absolute deadline (`clock_nanosleep(TIMER_ABSTIME)` in C++, `time.sleep` to a deadline in Python) for 10,000 ticks and records how late each wake-up is. It runs idle, with one busy process per core, and, where permitted, with `SCHED_FIFO` priority 80 under the same load.

## Caveats

- **Shared machines are noisy.** Cloud VMs and CI runners share hardware; treat their tails as a lower bound on what can go wrong, not as a property of the code.
- **Timer resolution.** Browsers coarsen `performance.now()`, so the live page calibrates each solver by timing many repetitions when you select it.
- **Not tuned to the limit.** Each implementation is idiomatic and allocation-free in its hot loop, but not hand-vectorized. Faster versions are welcome as *additional* implementations; see [adding-an-implementation.md](adding-an-implementation.md).
