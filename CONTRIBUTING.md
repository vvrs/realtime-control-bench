# Contributing

Thanks for helping make this a useful reference. Three kinds of contribution matter most.

## 1. Result sets from real hardware

The most valuable contribution is a run on a computer that actually drives a robot: a Jetson, a Raspberry Pi, an Intel NUC, an industrial PC, a PREEMPT_RT kernel, an isolated core.

```bash
make setup && make check
make bench RUN=<short-id> LABEL="Jetson Orin Nano 8GB, JetPack 6.1, MAXN, PREEMPT_RT"
```

Open a pull request with `results/<short-id>/` and the regenerated `site/data/`. In the PR, say anything unusual: CPU governor, isolated cores, background load, power mode, container or not.

## 2. New implementations and algorithms

- New algorithm: [docs/adding-an-algorithm.md](docs/adding-an-algorithm.md)
- New implementation or language: [docs/adding-an-implementation.md](docs/adding-an-implementation.md)

Every implementation must pass `make check` before its timings mean anything. Keep the existing plain variants: a faster technique is a new implementation id next to them, not a replacement.

## 3. Corrections

If a number, a claim on the page, or an implementation looks wrong, open an issue with the evidence (a failing check, a profile, a reference). Fairness matters more than any particular result.

## Development

```bash
make check                          # build + validate everything you have toolchains for; names the rest
make check LANGUAGES=all            # what CI runs: also fails if any catalogued implementation is missing
make bench QUICK=--quick RUN=dev    # fast smoke run (discard results/dev afterwards)
make site && make serve             # rebuild and preview the page
```

Style: follow the surrounding code. Python is formatted like [ruff](https://docs.astral.sh/ruff/) defaults with 120-character lines, C++ is C++23 and must build with GCC 12, and Rust passes `cargo clippy`. If you change `spec/`, rerun `python spec/generate.py` and commit `generated/`.

By contributing you agree that your contribution is licensed under the MIT License.
