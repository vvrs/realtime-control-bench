# Timing harness, same protocol as the other languages (docs/methodology.md).
using Printf

struct Budget
    seconds::Float64
    nmax::Int
    nmin::Int
    ncold::Int
end
const FULL = Budget(2.5, 5000, 8, 40)
const QUICK = Budget(0.05, 50, 3, 3)

# One timed call. The whole output counts as used, so the compiler cannot drop any of the work.
@inline run!(f::F) where {F} = (Base.donotdelete(f()); nothing)

fmt1(x) = @sprintf("%.1f", x)

# `first_ns`: time of the very first call, measured by the caller through dynamic dispatch so that it includes
# JIT compilation (inside this specialized function the closure would already be compiled before the clock starts).
function bench(io::IO, impl, lib, algo, f::F, b::Budget; batch::Int=1, scale::Float64=1.0, nmax::Int=0, first_ns::Float64=NaN) where {F}
    secs = b.seconds * scale
    cold = isnan(first_ns) ? Float64[] : [first_ns]; acc = isnan(first_ns) ? 0.0 : first_ns
    for _ in 1:b.ncold                         # the first call includes JIT compilation
        t = time_ns(); run!(f); d = Float64(time_ns() - t)
        push!(cold, d); acc += d
        acc > secs * 0.4e9 && break
    end
    tail = sort(cold[max(1, end - 9):end]); est = max(1.0, tail[length(tail) ÷ 2 + 1])
    cap = nmax > 0 ? min(nmax, b.nmax) : b.nmax
    n = clamp(floor(Int, secs * 1e9 / (est * batch)), b.nmin, cap)
    s = Vector{Float64}(undef, n)
    for i in 1:n
        t = time_ns()
        for _ in 1:batch
            run!(f)
        end
        s[i] = (time_ns() - t) / batch
    end
    println(io, "{\"impl\":\"", impl, "\",\"lang\":\"Julia\",\"lib\":\"", lib, "\",\"algo\":\"", algo, "\",\"batch\":", batch,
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
