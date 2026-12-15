# Matrix-vector product y = A x for n = 2..512 in Julia: plain loops and LinearAlgebra.mul! (BLAS). Prints JSON.
using LinearAlgebra
median(v) = (s = sort(v); n = length(s); isodd(n) ? s[(n + 1) ÷ 2] : (s[n ÷ 2] + s[n ÷ 2 + 1]) / 2)

function mv!(y, A, x)
    n = size(A, 1)
    @inbounds for i in 1:n
        a = 0.0
        for j in 1:n
            a += A[i, j] * x[j]
        end
        y[i] = a
    end
    return y
end

function timeit(f)
    f(); b = 1
    while true
        t = time_ns(); for _ in 1:b; f(); end; d = time_ns() - t
        d > 2_000_000 && break
        b *= 2
    end
    r = Float64[]
    for _ in 1:max(5, round(Int, 0.25e9 / (2e6)))
        t = time_ns(); for _ in 1:b; f(); end
        push!(r, (time_ns() - t) / b)
    end
    return median(r)
end

sizes = [2, 4, 8, 16, 32, 64, 128, 256, 512]
plain = Float64[]; blas = Float64[]
for n in sizes
    A = rand(n, n); x = rand(n); y = zeros(n)
    push!(plain, round(timeit(() -> mv!(y, A, x)); digits=1))
    push!(blas, round(timeit(() -> mul!(y, A, x)); digits=1))
end
println("{\"jl-plain\":[", join(plain, ","), "],\"jl-blas\":[", join(blas, ","), "]}")
