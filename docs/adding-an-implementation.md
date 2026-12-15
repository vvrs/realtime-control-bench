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

Add the code, then add a registry entry with:

- `make`: takes the noise source and returns a control update, which runs once per call and returns its full output. `bench` times it and `check` validates it, so there is no separate code to check. Only sampling algorithms such as MPPI use the noise source: random for `bench`, the fixed table for `check`;
- `batch`: 1, unless one call takes under about a microsecond.

Rules that keep the comparison fair:

1. Read problem data from `generated/params.*`; never recompute it.
2. No allocation in the timed call where the language allows it; allocate in `make`.
3. State that persists between control ticks on a real robot (the MPPI nominal sequence, filter states) persists between calls.
4. Keep the plain version. A faster variant (SIMD, a different library, a GPU) is a *new* implementation id, so both show up.
5. In C++, put a new algorithm in its own source file, like `src/matvec.cpp`. Code added to a shared file can change how the compiler optimizes the implementations already in it.

Run `make check` and add the label to `IMPL` in [`site/bench.js`](../site/bench.js).

## A new language

1. Create `impl/<language>/` with a runner that accepts `{bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]` and writes JSON lines exactly as in [results-format.md](results-format.md).
2. Add a writer for `generated/params.<ext>` to `render` in `spec/generate.py`; `--check` covers it from then on.
3. Add `check-*` and `bench-*` lines to the [`Makefile`](../Makefile), the toolchain to the [CI workflow](../.github/workflows/ci.yml) and the [Dockerfile](../docker/Dockerfile).
4. Give the language a colour in `LANGC` in `site/bench.js`.

Languages we'd like: C (with and without a QP library), Go, Zig, MATLAB/Octave, Fortran, Mojo, and Python with JAX or PyTorch for GPU MPPI.
