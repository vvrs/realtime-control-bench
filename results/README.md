# Result sets

Each directory is one run of `make bench` on one machine. See [docs/results-format.md](../docs/results-format.md).

| run | machine | languages |
|---|---|---|
| [`xeon-2vcpu-2026-12-14`](xeon-2vcpu-2026-12-14/) | Intel Xeon 2.3 GHz cloud VM, 2 vCPUs, stock Linux (reference) | Python, C++, Rust, JavaScript |

To add yours: `make bench RUN=<id> LABEL="<machine description>"`, then open a pull request with the new directory and the regenerated `site/data/`.
