# Julia implementations: plain loops, LinearAlgebra (BLAS), StaticArrays, and threads.
# A control update is a zero-argument closure that returns its full output.
using LinearAlgebra, Random, StaticArrays

# ------------------------------------------------------------------ PID
mutable struct PID
    i::Float64
    ep::Float64
    df::Float64
end
PID() = PID(0.0, 0.0, 0.0)
@inline function step!(p::PID, r::Float64, y::Float64)
    e = r - y
    p.i = clamp(p.i + e * PID_DT, -PID_IMAX, PID_IMAX)
    d = (e - p.ep) / PID_DT; p.ep = e
    p.df = PID_ALPHA * p.df + (1 - PID_ALPHA) * d
    return clamp(PID_KP * e + PID_KI * p.i + PID_KD * p.df, -PID_UMAX, PID_UMAX)
end
ymeas(k::Int) = @inbounds YMEAS[(k & 1023) + 1]   # 0-based index like the other languages

function pid_update()
    p = PID(); k = Ref(0)
    return () -> (k[] = (k[] + 1) & 1023; step!(p, 1.0, ymeas(k[])))
end

# ------------------------------------------------------------------ LQR (u = -K x), K stored row-major
function lqr_plain!(u::Vector{Float64}, x::Vector{Float64})
    @inbounds for i in 1:LQR_M
        a = 0.0
        for j in 1:LQR_N
            a += K12[(i - 1) * LQR_N + j] * x[j]
        end
        u[i] = -a
    end
    return u
end
const K12S = SMatrix{LQR_M,LQR_N}(permutedims(reshape(K12, LQR_N, LQR_M)))
lqr_static(x::SVector{LQR_N,Float64}) = -(K12S * x)

# ------------------------------------------------------------------ MPC: condensed QP, FISTA, fixed iterations
rowmajor(v, r, c) = Matrix{Float64}(permutedims(reshape(v, c, r)))

struct MpcPlain                     # preallocated workspace, explicit loops
    N::Int; H::Vector{Float64}; F::Vector{Float64}; L::Float64; it::Int
    f::Vector{Float64}; u::Vector{Float64}; y::Vector{Float64}; un::Vector{Float64}
end
MpcPlain(N::Int) = (d = MPC[N]; MpcPlain(N, d.H, d.F, d.L, d.iters, zeros(N), zeros(N), zeros(N), zeros(N)))
function solve!(w::MpcPlain)
    N, H, F, L, f, u, y, un = w.N, w.H, w.F, w.L, w.f, w.u, w.y, w.un
    @inbounds for i in 1:N
        a = 0.0
        for j in 1:4
            a += F[(i - 1) * 4 + j] * X0[j]
        end
        f[i] = a; u[i] = 0.0; y[i] = 0.0
    end
    t = 1.0
    @inbounds for _ in 1:w.it
        for i in 1:N
            g = f[i]; o = (i - 1) * N
            for j in 1:N
                g += H[o + j] * y[j]
            end
            un[i] = clamp(y[i] - g / L, -UMAX, UMAX)
        end
        tn = (1 + sqrt(1 + 4t * t)) / 2; c = (t - 1) / tn
        for i in 1:N
            y[i] = un[i] + c * (un[i] - u[i]); u[i] = un[i]
        end
        t = tn
    end
    return u
end

struct MpcBlas                      # LinearAlgebra.mul! (BLAS gemv), allocation-free broadcasts
    H::Matrix{Float64}; F::Matrix{Float64}; L::Float64; it::Int
    f::Vector{Float64}; u::Vector{Float64}; y::Vector{Float64}; un::Vector{Float64}; g::Vector{Float64}
end
MpcBlas(N::Int) = (d = MPC[N]; MpcBlas(rowmajor(d.H, N, N), rowmajor(d.F, N, 4), d.L, d.iters, zeros(N), zeros(N), zeros(N), zeros(N), zeros(N)))
function solve!(w::MpcBlas)
    H, L, f, u, y, un, g = w.H, w.L, w.f, w.u, w.y, w.un, w.g
    mul!(f, w.F, X0); fill!(u, 0.0); fill!(y, 0.0)
    t = 1.0
    for _ in 1:w.it
        mul!(g, H, y)
        @. un = clamp(y - (g + f) / L, -UMAX, UMAX)
        tn = (1 + sqrt(1 + 4t * t)) / 2; c = (t - 1) / tn
        @. y = un + c * (un - u)
        copyto!(u, un)
        t = tn
    end
    return u
end

function mpc_static(::Val{N}) where {N}   # fully stack-allocated; only sensible for small N
    d = MPC[N]
    H = SMatrix{N,N}(rowmajor(d.H, N, N)); F = SMatrix{N,4}(rowmajor(d.F, N, 4)); L = d.L; it = d.iters
    x0 = SVector{4}(X0)
    return function ()
        f = F * x0; u = zero(SVector{N,Float64}); y = u; t = 1.0
        for _ in 1:it
            un = clamp.(y - (H * y + f) / L, -UMAX, UMAX)
            tn = (1 + sqrt(1 + 4t * t)) / 2
            y = un + ((t - 1) / tn) * (un - u); u = un; t = tn
        end
        return u
    end
end

# ------------------------------------------------------------------ MPPI on the nonlinear cart-pole
@inline function rollout(Un::AbstractVector{Float64}, E::AbstractMatrix{Float64}, k::Int)
    tot = MC + MP; pml = MP * LP
    x, xd, th, thd = X0[1], X0[2], X0[3], X0[4]; c = 0.0
    @inbounds for t in 1:MPPI_N
        u = clamp(Un[t] + E[t, k], -UMAX, UMAX)
        st, ct = sincos(th)
        tmp = (u + pml * thd * thd * st) / tot
        tha = (G * st - ct * tmp) / (LP * (4.0 / 3.0 - MP * ct * ct / tot))
        xa = tmp - pml * tha * ct / tot
        x += MPPI_DT * xd; xd += MPPI_DT * xa; th += MPPI_DT * thd; thd += MPPI_DT * tha
        c += MPPI_W[1] * x * x + MPPI_W[2] * xd * xd + MPPI_W[3] * th * th + MPPI_W[4] * thd * thd + MPPI_R * u * u
    end
    return c
end

# MPPI's perturbations, chosen before timing starts: random for `bench`, fixed for `check`.
struct RandomNoise
    rngs::Vector{Xoshiro}                                   # one per thread
end
struct FixedNoise end
const NoiseSource = Union{RandomNoise,FixedNoise}

@inline function fill_noise!(n::RandomNoise, E::Matrix{Float64}, c::Int, k::Int)
    rng = n.rngs[c]
    @inbounds for t in 1:MPPI_N
        E[t, k] = randn(rng) * MPPI_SIGMA
    end
end
@inline function fill_noise!(::FixedNoise, E::Matrix{Float64}, c::Int, k::Int)
    for t in 1:MPPI_N
        E[t, k] = MPPI_SIGMA * NORMALS[((k - 1) * MPPI_N + t - 1) % length(NORMALS) + 1]
    end
end

struct Mppi
    Un::Vector{Float64}; E::Matrix{Float64}; S::Vector{Float64}; w::Vector{Float64}
    noise::NoiseSource; chunks::Int                         # rollouts are split into this many chunks, one per thread
end
function Mppi(noise::Symbol, threaded::Bool)
    chunks = threaded ? Threads.nthreads() : 1
    source = noise === :fixed ? FixedNoise() : RandomNoise([Xoshiro(i) for i in 1:chunks])
    return Mppi(zeros(MPPI_N), zeros(MPPI_N, MPPI_K), zeros(MPPI_K), zeros(MPPI_K), source, chunks)
end

function roll_range!(m::Mppi, c::Int, ks::UnitRange{Int})
    E, S, Un, noise = m.E, m.S, m.Un, m.noise
    @inbounds for k in ks
        fill_noise!(noise, E, c, k)
        S[k] = rollout(Un, E, k)
    end
    return nothing
end

function solve!(m::Mppi)
    nc = m.chunks
    if nc > 1
        Threads.@threads :static for c in 1:nc
            roll_range!(m, c, (div((c - 1) * MPPI_K, nc) + 1):div(c * MPPI_K, nc))
        end
    else
        roll_range!(m, 1, 1:MPPI_K)
    end
    S, w, E, Un = m.S, m.w, m.E, m.Un
    smin = minimum(S); ws = 0.0
    @inbounds for k in 1:MPPI_K
        w[k] = exp(-(S[k] - smin) / MPPI_LAMBDA); ws += w[k]
    end
    @inbounds for t in 1:MPPI_N
        a = 0.0
        for k in 1:MPPI_K
            a += w[k] * E[t, k]
        end
        Un[t] = clamp(Un[t] + a / ws, -UMAX, UMAX)
    end
    return Un
end

# ------------------------------------------------------------------ matrix-vector product y = A x
mv_matrix(n::Int) = [NORMALS[(i - 1) % length(NORMALS) + 1] for i in 1:n * n]   # row-major

struct MvPlain
    n::Int; A::Vector{Float64}; x::Vector{Float64}; y::Vector{Float64}
end
MvPlain(n::Int) = MvPlain(n, mv_matrix(n), NORMALS[1:n], zeros(n))
function solve!(w::MvPlain)
    n, A, x, y = w.n, w.A, w.x, w.y
    @inbounds for i in 1:n
        a = 0.0; o = (i - 1) * n
        for j in 1:n
            a += A[o + j] * x[j]
        end
        y[i] = a
    end
    return y
end

struct MvBlas
    A::Matrix{Float64}; x::Vector{Float64}; y::Vector{Float64}
end
MvBlas(n::Int) = MvBlas(rowmajor(mv_matrix(n), n, n), NORMALS[1:n], zeros(n))
solve!(w::MvBlas) = mul!(w.y, w.A, w.x)
