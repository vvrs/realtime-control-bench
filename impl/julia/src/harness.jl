# Timing harness, following the protocol in spec/algorithms.yaml.
using Printf

# One timed call. The whole output counts as used, so the compiler cannot drop any of the work.
@inline run!(f::F) where {F} = (Base.donotdelete(f()); nothing)

fmt1(x) = @sprintf("%.1f", x)

# `first_ns`: time of the very first call, measured by the caller through dynamic dispatch so that it includes
# JIT compilation (inside this specialized function the closure would already be compiled before the clock starts).
function bench(io::IO, impl, algo, f::F, b::Budget, batch::Int, first_ns::Float64) where {F}
    cold = [first_ns]; spent = first_ns
    while length(cold) < b.cold_calls && spent < b.cold_seconds * 1e9
        t = time_ns(); run!(f); d = Float64(time_ns() - t)
        push!(cold, d); spent += d
    end
    s = sizehint!(Float64[], b.max_samples); spent = 0.0
    while length(s) < b.max_samples && (length(s) < b.min_samples || spent < b.seconds * 1e9)
        t = time_ns()
        for _ in 1:batch
            run!(f)
        end
        d = Float64(time_ns() - t)
        push!(s, d / batch); spent += d
    end
    n = length(s)
    println(io, "{\"impl\":\"", impl, "\",\"lang\":\"Julia\",\"algo\":\"", algo, "\",\"batch\":", batch,
            ",\"ns\":[", join(fmt1.(s), ","), "],\"cold\":[", join(fmt1.(cold), ","), "]}")
    flush(io)
    c = sort(s)
    @printf("  %-15s %-7s n=%5d  p50=%11.3f us  p99=%11.3f us  first=%10.1f us\n", impl, algo, n, c[n ÷ 2 + 1] / 1e3,
            c[min(n, floor(Int, n * 0.99) + 1)] / 1e3, cold[1] / 1e3)
    flush(stdout)
end

# Runs the control update `bench` times, `calls` times in a row, and records the full output of every call.
function check(io::IO, impl, algo, f, calls::Int)
    rows = [string("[", join(repr.(Float64.(vcat(f()))), ","), "]") for _ in 1:calls]
    println(io, "{\"impl\":\"", impl, "\",\"lang\":\"Julia\",\"algo\":\"", algo, "\",\"value\":[", join(rows, ","), "]}")
end
