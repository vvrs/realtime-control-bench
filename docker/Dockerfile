# Every toolchain the benchmark uses, in one image:
#   docker build -t rtcb -f docker/Dockerfile .
#   docker run --rm rtcb make check
#   docker run --rm -v "$PWD/results:/work/results" rtcb make bench RUN=my-machine
# Containers add little overhead to compute-bound code, but for loop-jitter numbers run on the host.
FROM julia:1.11-bookworm AS julia
FROM node:22-bookworm AS node
FROM rust:1-bookworm

COPY --from=julia /usr/local/julia /usr/local/julia
COPY --from=node /usr/local/bin/node /usr/local/bin/node
ENV PATH=/usr/local/julia/bin:$PATH \
    JULIA_DEPOT_PATH=/opt/julia-depot \
    PIP_BREAK_SYSTEM_PACKAGES=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends cmake libeigen3-dev pkg-config python3 python3-pip python3-dev \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /work
COPY . /work
RUN python3 -m pip install --no-cache-dir -e "impl/python[solvers]" pyyaml \
 && julia --project=impl/julia -e 'using Pkg; Pkg.instantiate(); Pkg.precompile()' \
 && make build
CMD ["make", "check"]
