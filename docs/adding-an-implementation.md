# Adding an implementation or a language

An implementation is one way of computing an algorithm: a language plus a library or technique (`cpp-eigen`, `py-numba`, `jl-static`…). Ids are `<language prefix>-<variant>`: `py-`, `cpp-`, `rs-`, `jl-`, `js-`.

## In an existing language

Every language directory has the same three pieces:

| | harness (timing) | algorithms | registry + CLI |
|---|---|---|---|
| Python | `rtcb/harness.py` | `rtcb/algorithms.py` | `REGISTRY` in `rtcb/algorithms.py`, CLI in `rtcb/__main__.py` |
| C++ | `src/harness.hpp` | `src/algorithms.hpp`, `src/matvec.cpp` | `registry()` in `src/main.cpp` |
| Rust | `src/harness.rs` | `src/algorithms.rs` | `registry()` in `src/main.rs` |
| Julia | `src/harness.jl` | `src/algorithms.jl` | `registry()` in `bench.jl` |
| JavaScript | `bench.js` | `site/ctl.js` (shared with the page) | `registry` in `bench.js` |

Add the code, then a registry entry with the implementation's id, the algorithm's id and:

- `make`: takes the noise source and returns a control update, which runs once per call and returns its full output. `bench` times it and `check` validates it, so there is no separate code to check. Only sampling algorithms such as MPPI use the noise source: random for `bench`, the fixed table for `check`;
- `batch`: 1, unless one call takes under about a microsecond.

There is nothing else to set: how long and how often each implementation is timed comes from `protocol` in the spec.

Rules that keep the comparison fair:

1. Read problem data from `generated/params.*`; never recompute it.
2. No allocation in the timed call where the language allows it; allocate in `make`.
3. State that persists between control ticks on a real robot (the MPPI nominal sequence, filter states) persists between calls.
4. Keep the plain version. A faster variant (SIMD, a different library, a GPU) is a *new* implementation id, so both show up.
5. In C++, put a new algorithm in its own source file, like `src/matvec.cpp`. Code added to a shared file can change how the compiler optimizes the implementations already in it.

Then list it in the catalogue, under its language in [`spec/algorithms.yaml`](../spec/algorithms.yaml):

```yaml
cpp-osqp: {name: "OSQP, sparse QP", algorithms: [mpc*], reference: optimum}
```

`name` is what the page shows. `reference: optimum` is for solvers that converge to the true optimum instead of running the fixed number of FISTA iterations.

Run `make check`. It fails if a registered implementation is not in the catalogue, and names every catalogued one that gave no output. CI runs `make check LANGUAGES=all`, which fails on those too.

## A new language

1. Create `impl/<language>/` with a runner that accepts `{bench,check,list,info} [--quick] [--algos a,b] [--impls x,y] [--out FILE]` and writes JSON lines exactly as in [results-format.md](results-format.md). `info` prints the `compiler`, `flags`, `threads` and `libraries` it really runs with, as JSON.
2. Add a writer for `generated/params.<ext>` to `render` in `spec/generate.py`; `--check` covers it from then on.
3. Add the language to `languages` in `spec/algorithms.yaml`: the commands that build and start its runner, its implementations, and a colour, one of the colour variables in `site/index.html` that `site/ui.js` reads (`names`). `make check`, `make bench` and the page then include it.
4. Add the toolchain to the [CI](../.github/workflows/ci.yml) and [benchmark](../.github/workflows/benchmark.yml) workflows and the [Dockerfile](../docker/Dockerfile).

Languages we'd like: C (with and without a QP library), Go, Zig, MATLAB/Octave, Fortran, Mojo, and Python with JAX or PyTorch for GPU MPPI.
