# julia --project=impl/julia -t auto impl/julia/bench.jl {bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]
include(joinpath(@__DIR__, "..", "..", "generated", "params.jl"))
include(joinpath(@__DIR__, "src", "harness.jl"))
include(joinpath(@__DIR__, "src", "algorithms.jl"))

struct Entry
    impl::String; lib::String; algo::String
    make::Function      # returns the timed zero-argument closure
    check::Function     # returns the values compared with generated/reference.json
    batch::Int; scale::Float64; nmax::Int
end
Entry(impl, lib, algo, make, check; batch=1, scale=1.0, nmax=0) = Entry(impl, lib, algo, make, check, batch, scale, nmax)

function registry()
    R = Entry[]
    push!(R, Entry("jl-plain", "plain loops", "pid",
        () -> (p = PID(); k = Ref(0); () -> (k[] = (k[] + 1) & 1023; SINK[] = step!(p, 1.0, ymeas(k[])))),
        () -> (p = PID(); u = 0.0; s = 0.0; for k in 1:1000; u = step!(p, 1.0, ymeas(k)); s += u; end; [u, s]); batch=1000))
    push!(R, Entry("jl-plain", "plain loops", "lqr",
        () -> (x = copy(X12); u = zeros(LQR_M); () -> (SINK[] = lqr_plain!(u, x)[1])),
        () -> lqr_plain!(zeros(LQR_M), copy(X12)); batch=1000))
    push!(R, Entry("jl-static", "StaticArrays", "lqr",
        () -> (xr = Ref(SVector{LQR_N}(X12)); () -> (SINK[] = lqr_static(xr[])[1])),
        () -> collect(lqr_static(SVector{LQR_N}(X12))); batch=1000))
    for N in (10, 20, 40)
        a = "mpc$N"
        push!(R, Entry("jl-plain", "plain loops", a, () -> (w = MpcPlain(N); () -> (SINK[] = solve!(w)[1])), () -> copy(solve!(MpcPlain(N)))))
        push!(R, Entry("jl-blas", "LinearAlgebra (BLAS)", a, () -> (w = MpcBlas(N); () -> (SINK[] = solve!(w)[1])), () -> copy(solve!(MpcBlas(N)))))
        if N <= 20
            push!(R, Entry("jl-static", "StaticArrays", a, () -> (f = mpc_static(Val(N)); () -> (SINK[] = f()[1])), () -> collect(mpc_static(Val(N))())))
        end
    end
    nominal = () -> [rollout(zeros(MPPI_N), zeros(MPPI_N, 1), 1)]
    push!(R, Entry("jl-plain", "plain loops", "mppi", () -> (m = Mppi(false); () -> (SINK[] = solve!(m))), nominal; scale=1.2, nmax=2000))
    push!(R, Entry("jl-threads", "Threads, all threads", "mppi", () -> (m = Mppi(true); () -> (SINK[] = solve!(m))), nominal; scale=1.2, nmax=2000))
    return R
end

function main(args)
    isempty(args) && (println(stderr, "usage: bench.jl {bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]"); exit(2))
    mode = args[1]; quick = "--quick" in args
    opt(k) = (i = findfirst(==(k), args); i === nothing ? nothing : args[i + 1])
    algos = opt("--algos") === nothing ? nothing : split(opt("--algos"), ",")
    impls = opt("--impls") === nothing ? nothing : split(opt("--impls"), ",")
    outp = something(opt("--out"), "-")
    io = outp == "-" ? stdout : open(outp, mode == "bench" ? "a" : "w")
    b = quick ? QUICK : FULL
    for e in registry()
        (algos !== nothing && !(e.algo in algos)) && continue
        (impls !== nothing && !(e.impl in impls)) && continue
        if mode == "list"
            println(rpad(e.impl, 14), " ", rpad(e.algo, 7), " ", e.lib)
        elseif mode == "check"
            check(io, e.impl, e.algo, e.check())
        elseif mode == "bench"
            f = e.make()
            t = time_ns(); Base.invokelatest(f); first = Float64(time_ns() - t)   # includes compiling f
            bench(io, e.impl, e.lib, e.algo, f, b; batch=e.batch, scale=quick ? 1.0 : e.scale, nmax=quick ? 0 : e.nmax, first_ns=first)
        else
            error("unknown mode $mode")
        end
    end
    io === stdout || close(io)
end

main(ARGS)
