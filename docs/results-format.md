# Results format

A run is a directory `results/<run-id>/`:

| file | contents |
|---|---|
| `machine.json` | label, date, CPU, core count, OS, commit (`-dirty`: with uncommitted changes), the timing protocol used, notes, and for each language what its runner reports: `compiler`, `flags`, `threads`, `libraries`. Result sets from 2026-12-15 and earlier have `toolchains` and `flags` instead; those flags were fixed text |
| `bench-<language>.jsonl` | one timing record per line (below) |
| `loop-<scenario>.json` | JSON array of wake-up lateness in ns per tick; scenarios `cpp_idle`, `py_idle`, `cpp_load`, `py_load`, `cpp_fifo_load` |
| `sweep-<language>.json` | only in result sets from 2026-12-15 and earlier: `{"sizes": [...], "<impl>": [ns per size, ...]}` for the matrix-vector product, now the `mv2` to `mv512` timing records |

## Timing record

```json
{"impl": "cpp-eigen", "lang": "C++", "algo": "mpc20",
 "batch": 1, "ns": [24.1, 24.3, ...], "cold": [31.0, 25.2, ...]}
```

- `impl`, `algo`: ids from the catalogue in `spec/algorithms.yaml`, which has their names. Result sets from 2026-12-15 and earlier also have `lib`, a library label that nothing reads any more.
- `ns`: steady-state samples in nanoseconds. If `batch` > 1, each sample is the mean of `batch` consecutive calls.
- `cold`: the first calls, one by one, in order (includes JIT compilation).

## Check record (written by `check` mode, read by tools/run.py)

```json
{"impl": "rs-nalgebra", "lang": "Rust", "algo": "lqr", "value": [[-0.918, 2.856, 0.0627, -0.920], [-0.918, 2.856, 0.0627, -0.920]]}
```

- `value`: the full output of every call, one list per call. The spec sets the number of calls.

## Site data

`tools/aggregate.py` reduces each run to `site/data/<run-id>.json`: percentiles, a 12-bins-per-decade histogram, a 201-point quantile function (used by the page to replay measured timing inside the simulations), and the first 60 cold calls. For the matrix-vector product it keeps only the medians, as one list per implementation. Names, colours and the order of rows and columns are taken from the catalogue in `spec/algorithms.yaml` and stored in the same file, so the page has no list of its own. It also writes `site/data/index.json`, which lists the runs. The run whose `machine.json` has `"default": true` opens first.
