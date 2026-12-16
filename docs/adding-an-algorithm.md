# Adding an algorithm

An algorithm is a row in the benchmark (PID, LQR, MPC, MPPI…). Adding one takes four steps; implementations in other languages can follow in later pull requests.

## 1. Define it in the spec

Add its parameters under `problem:` and an entry under `algorithms:` in [`spec/algorithms.yaml`](../spec/algorithms.yaml):

```yaml
algorithms:
  - id: ilqr            # short, lowercase; used in file names and on the page
    name: iLQR N=50
    summary: Iterative LQR on the nonlinear cart-pole, 5 iterations from a zero initial guess.
    check: {calls: 2, what: "U (50 values), each call from a zero guess", rtol: 1.0e-8}
```

## 2. Generate its data and reference output

In [`spec/generate.py`](../spec/generate.py):

- compute any matrices or constants once in `build`, and name them for the compiled languages in `constants`. Every params file then has them. Prefix the names with the algorithm id (`ILQR_...`);
- write a straightforward NumPy reference implementation and store its full output after each of the `calls` updates in `reference[<id>]`, one list per call. Choose enough calls to reach every branch, such as a limit that only acts later.

Then run `python spec/generate.py` and commit `generated/`. CI fails if any file in `generated/` is stale or edited by hand.

Keep the reference simple and obviously correct; speed is the implementations' job. Use fixed iteration counts rather than tolerance-based stopping, so every language does the same amount of work.

## 3. Implement it in at least one language

See [adding-an-implementation.md](adding-an-implementation.md). The Python package is the easiest place to start: add a factory in [`impl/python/rtcb/algorithms.py`](../impl/python/rtcb/algorithms.py) and append an `Impl(...)` to the registry. Then add the algorithm's id to that implementation's `algorithms` in the spec, so `make check` expects it.

## 4. Validate and run

```bash
make check                          # your implementation must print "ok"
make bench QUICK=--quick RUN=try    # smoke test the timing path
```

The page picks the new algorithm up by itself: every algorithm with results gets a column in the table and a chart, under its `name` from the spec.

## Good candidates

iLQR / DDP · nonlinear MPC (acados, CasADi + IPOPT, SQP-RTI) · tube MPC · CBF-QP safety filter · EKF and UKF updates · Kalman smoother · CEM / iCEM · pure pursuit and Stanley trackers · A* / hybrid A* (planning-rate algorithms).
