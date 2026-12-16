# realtime-control-bench: one entry point for every language.
#   make setup     install Python deps (and Julia deps if julia is on PATH)
#   make check     build everything and validate each implementation against the reference outputs
#   make bench     full benchmark run into results/$(RUN), then rebuild the site data
#   make site      rebuild site/data from every run in results/
#   make serve     preview the web page at http://localhost:8000
# build, check and bench use every installed language. LANGUAGES=all insists on all of them; LANGUAGES=C++,Rust picks some.

RUN       ?= $(shell date +%F)-$(shell hostname -s)
OUT       := results/$(RUN)
QUICK     ?=
LABEL     ?=
LANGUAGES ?= installed
PY        ?= python3

.PHONY: all setup params build check bench jitter site serve clean

all: check

setup:
	$(PY) -m pip install -e "impl/python[solvers]"
	@if command -v julia >/dev/null 2>&1; then julia --project=impl/julia -e 'using Pkg; Pkg.instantiate(); Pkg.precompile()'; else echo "julia not found: skipping"; fi

params generated/params.json: spec/algorithms.yaml spec/generate.py
	$(PY) spec/generate.py

build check:
	$(PY) tools/run.py $@ --languages $(LANGUAGES)

bench:
	$(PY) tools/run.py bench $(OUT) --languages $(LANGUAGES) $(QUICK) --label "$(LABEL)"
	$(MAKE) jitter site
	@echo "results in $(OUT); site data rebuilt"
jitter:
	experiments/jitter/run.sh $(OUT) $(if $(QUICK),500,10000)

site:
	$(PY) tools/aggregate.py $$(ls -d results/*/)
serve:
	$(PY) -m http.server -d site 8000

clean:
	rm -rf build impl/rust/target
