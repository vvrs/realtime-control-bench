# julia --project=impl/julia -t auto impl/julia/bench.jl {bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]
include(joinpath(@__DIR__, "..", "..", "generated", "params.jl"))
include(joinpath(@__DIR__, "src", "harness.jl"))
include(joinpath(@__DIR__, "src", "algorithms.jl"))

struct Entry
    impl::String; lib::String; algo::String
    make::Function      # make(noise) returns a control update: a zero-argument closure that returns its full output
    batch::Int; scale::Float64; nmax::Int
end
Entry(impl, lib, algo, make; batch=1, scale=1.0, nmax=0) = Entry(impl, lib, algo, make, batch, scale, nmax)

function registry()
    R = Entry[]
    push!(R, Entry("jl-plain", "plain loops", "pid", _ -> pid_update(); batch=1000))
    push!(R, Entry("jl-plain", "plain loops", "lqr", _ -> (x = copy(X12); u = zeros(LQR_M); () -> lqr_plain!(u, x)); batch=1000))
    push!(R, Entry("jl-static", "StaticArrays", "lqr", _ -> (x = Ref(SVector{LQR_N}(X12)); () -> lqr_static(x[])); batch=1000))
    for N in (10, 20, 40)
        a = "mpc$N"
        push!(R, Entry("jl-plain", "plain loops", a, _ -> (w = MpcPlain(N); () -> solve!(w))))
        push!(R, Entry("jl-blas", "LinearAlgebra (BLAS)", a, _ -> (w = MpcBlas(N); () -> solve!(w))))
        N <= 20 && push!(R, Entry("jl-static", "StaticArrays", a, _ -> mpc_static(Val(N))))
    end
    push!(R, Entry("jl-plain", "plain loops", "mppi", noise -> (m = Mppi(noise, false); () -> solve!(m)); scale=1.2, nmax=2000))
    push!(R, Entry("jl-threads", "Threads, all threads", "mppi", noise -> (m = Mppi(noise, true); () -> solve!(m)); scale=1.2, nmax=2000))
    for (n, batch) in MV
        push!(R, Entry("jl-plain", "plain loops", "mv$n", _ -> (w = MvPlain(n); () -> solve!(w)); batch=batch, scale=0.2))
        push!(R, Entry("jl-blas", "LinearAlgebra (BLAS)", "mv$n", _ -> (w = MvBlas(n); () -> solve!(w)); batch=batch, scale=0.2))
    end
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
            check(io, e.impl, e.algo, e.make(:fixed), CHECK_CALLS[e.algo])
        elseif mode == "bench"
            f = e.make(:random)
            t = time_ns(); Base.invokelatest(f); first = Float64(time_ns() - t)   # includes compiling f
            bench(io, e.impl, e.lib, e.algo, f, b; batch=e.batch, scale=quick ? 1.0 : e.scale, nmax=quick ? 0 : e.nmax, first_ns=first)
        else
            error("unknown mode $mode")
        end
    end
    io === stdout || close(io)
end

main(ARGS)
