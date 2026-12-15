# realtime-control-bench: one entry point for every language.
#   make setup     install Python deps (and Julia deps if julia is on PATH)
#   make check     build everything and validate each implementation against the reference outputs
#   make bench     full benchmark run into results/$(RUN), then rebuild the site data
#   make site      rebuild site/data from every run in results/
#   make serve     preview the web page at http://localhost:8000
# Languages whose toolchain is missing are skipped with a message.

RUN    ?= $(shell date +%F)-$(shell hostname -s)
OUT    := results/$(RUN)
QUICK  ?=
PY     ?= python3
JULIA  ?= julia
PYRUN  := PYTHONPATH=impl/python $(PY) -m rtcb
CPPBIN := build/cpp/rtcb_cpp
RSBIN  := impl/rust/target/release/rtcb_rs
JLRUN  := $(JULIA) --project=impl/julia -t auto impl/julia/bench.jl
have    = command -v $(1) >/dev/null 2>&1

.PHONY: all setup setup-python setup-julia params build build-cpp build-rust check bench \
        bench-python bench-cpp bench-rust bench-js bench-julia jitter sweep machine site serve clean

all: check

setup: setup-python setup-julia
setup-python:
	$(PY) -m pip install -e "impl/python[solvers]"
setup-julia:
	@if $(call have,$(JULIA)); then $(JULIA) --project=impl/julia -e 'using Pkg; Pkg.instantiate(); Pkg.precompile()'; else echo "julia not found: skipping"; fi

params generated/params.json: spec/algorithms.yaml spec/generate.py
	$(PY) spec/generate.py

build: build-cpp build-rust
build-cpp:
	cmake -S impl/cpp -B build/cpp -DCMAKE_BUILD_TYPE=Release
	cmake --build build/cpp -j
build-rust:
	@if $(call have,cargo); then cargo build --release --manifest-path impl/rust/Cargo.toml; else echo "cargo not found: skipping Rust"; fi

# ---------------------------------------------------------------- correctness
check: build
	@mkdir -p build/checks && rm -f build/checks/*.jsonl
	$(PYRUN) check --out build/checks/python.jsonl
	$(CPPBIN) check --out build/checks/cpp.jsonl
	@if [ -x $(RSBIN) ]; then $(RSBIN) check --out build/checks/rust.jsonl; fi
	@if $(call have,node); then node impl/js/bench.js check --out build/checks/js.jsonl; else echo "node not found: skipping JavaScript"; fi
	@if $(call have,$(JULIA)); then $(JLRUN) check --out build/checks/julia.jsonl; else echo "julia not found: skipping Julia"; fi
	$(PY) tools/validate.py build/checks/*.jsonl

# ---------------------------------------------------------------- timing
bench: build bench-python bench-cpp bench-rust bench-js bench-julia jitter sweep machine site
	@echo "results in $(OUT); site data rebuilt"

bench-python:
	@mkdir -p $(OUT) && rm -f $(OUT)/bench-python.jsonl
	$(PYRUN) bench $(QUICK) --out $(OUT)/bench-python.jsonl
bench-cpp:
	@mkdir -p $(OUT) && rm -f $(OUT)/bench-cpp.jsonl
	$(CPPBIN) bench $(QUICK) --out $(OUT)/bench-cpp.jsonl
bench-rust:
	@mkdir -p $(OUT) && rm -f $(OUT)/bench-rust.jsonl
	@if [ -x $(RSBIN) ]; then $(RSBIN) bench $(QUICK) --out $(OUT)/bench-rust.jsonl; else echo "Rust binary missing: skipping"; fi
bench-js:
	@mkdir -p $(OUT) && rm -f $(OUT)/bench-js.jsonl
	@if $(call have,node); then node impl/js/bench.js bench $(QUICK) --out $(OUT)/bench-js.jsonl; else echo "node not found: skipping"; fi
bench-julia:
	@mkdir -p $(OUT) && rm -f $(OUT)/bench-julia.jsonl
	@if $(call have,$(JULIA)); then $(JLRUN) bench $(QUICK) --out $(OUT)/bench-julia.jsonl; else echo "julia not found: skipping"; fi

jitter:
	experiments/jitter/run.sh $(OUT) $(if $(QUICK),500,10000)
sweep:
	@mkdir -p $(OUT) build/sweep
	$(PY) experiments/sweep/sweep.py $(OUT)/sweep-python.json
	g++ -std=gnu++23 -O3 -march=native $$(pkg-config --cflags eigen3 2>/dev/null || echo -I/usr/include/eigen3) experiments/sweep/sweep.cpp -o build/sweep/sweep_cpp && build/sweep/sweep_cpp > $(OUT)/sweep-cpp.json
	@if $(call have,node); then node experiments/sweep/sweep.js > $(OUT)/sweep-js.json; fi
	@if $(call have,$(JULIA)); then $(JULIA) --project=impl/julia experiments/sweep/sweep.jl > $(OUT)/sweep-julia.json; fi
machine:
	$(PY) tools/machine_info.py $(OUT) $(if $(LABEL),--label "$(LABEL)",)

site:
	$(PY) tools/aggregate.py $$(ls -d results/*/)
serve:
	$(PY) -m http.server -d site 8000

clean:
	rm -rf build impl/rust/target
