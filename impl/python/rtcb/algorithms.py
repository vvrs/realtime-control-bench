"""Python implementations of every benchmark algorithm: plain Python, NumPy, Numba, and QP libraries.

Each entry in REGISTRY is an `Impl`: `make(noise)` returns a control update, the zero-argument callable that gets
timed. It returns its full output, which is what `check` mode records for tools/validate.py.
`noise` is None for random draws, or the K x N array of fixed noise that `check` uses; only MPPI reads it.
To add an algorithm or a variant, write the factory and append an `Impl`.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, field
from typing import Callable

import numpy as np

from .params import P

X0 = np.array(P["x0"]); UMAX = P["umax"]
PP = P["pid"]; YM = P["ymeas"]; YMn = np.array(YM)
MP = P["mppi"]; CP = P["cartpole"]
KS, NS, DTS, SIG, LAM = MP["K"], MP["N"], MP["dt"], MP["sigma"], MP["lam"]
W = tuple(MP["w"]); RW = MP["r"]
MC, MPm, LP, G = CP["mc"], CP["mp"], CP["l"], CP["g"]
TOT = MC + MPm; PML = MPm * LP


def normals(rows, cols):
    """The spec's table of standard normals, repeated to fill a matrix row by row."""
    return np.resize(P["normals"], (rows, cols))


@dataclass
class Impl:
    impl: str            # implementation id, e.g. "py-numpy"
    lib: str             # library / variant label
    algo: str            # algorithm id from spec/algorithms.yaml
    make: Callable[[np.ndarray | None], Callable[[], object]]
    batch: int = 1
    scale: float = 1.0   # time-budget multiplier for very slow variants
    kw: dict = field(default_factory=dict)


# ============================================================ PID
def _pid_py():
    st = {"i": 0.0, "ep": 0.0, "df": 0.0}
    kp, ki, kd, dt, a, imax, umax = (PP[k] for k in ("kp", "ki", "kd", "dt", "alpha", "imax", "umax"))
    def step(r, y):
        e = r - y
        st["i"] = min(max(st["i"] + e * dt, -imax), imax)
        d = (e - st["ep"]) / dt; st["ep"] = e
        st["df"] = a * st["df"] + (1 - a) * d
        return min(max(kp * e + ki * st["i"] + kd * st["df"], -umax), umax)
    return step


def _pid_np():
    st = {"i": np.float64(0), "ep": np.float64(0), "df": np.float64(0)}
    kp, ki, kd, dt, a, imax, umax = (PP[k] for k in ("kp", "ki", "kd", "dt", "alpha", "imax", "umax"))
    def step(r, y):  # what people write when every value is an np.float64 / ndarray
        e = np.float64(r) - y
        st["i"] = np.clip(st["i"] + e * dt, -imax, imax)
        d = (e - st["ep"]) / dt; st["ep"] = e
        st["df"] = a * st["df"] + (1 - a) * d
        return np.clip(kp * e + ki * st["i"] + kd * st["df"], -umax, umax)
    return step


def _numba():
    import numba  # noqa: F401  (imported lazily so plain-Python runs don't need it)
    from numba import njit, prange
    return njit, prange


def _pid_nb():
    njit, _ = _numba()

    @njit
    def k(st, r, y, kp, ki, kd, dt, a, imax, umax):
        e = r - y
        st[0] = min(max(st[0] + e * dt, -imax), imax)
        d = (e - st[1]) / dt; st[1] = e
        st[2] = a * st[2] + (1 - a) * d
        return min(max(kp * e + ki * st[0] + kd * st[2], -umax), umax)
    st = np.zeros(3); args = tuple(PP[k] for k in ("kp", "ki", "kd", "dt", "alpha", "imax", "umax"))
    return lambda r, y: k(st, r, y, *args)


def _pid_bench(factory, ys):
    step = factory(); k = [0]
    def fn():
        k[0] = (k[0] + 1) & 1023
        return step(1.0, ys[k[0]])
    return fn


# ============================================================ LQR (4x12 state feedback)
K12 = P["K12"]; x12 = P["x12"]; K12n = np.array(K12); x12n = np.array(x12)
M_, N_ = K12n.shape


def _lqr_py():
    return lambda: [-sum(K12[i][j] * x12[j] for j in range(N_)) for i in range(M_)]


def _lqr_np():
    return lambda: -K12n @ x12n


def _lqr_nb():
    njit, _ = _numba()

    @njit
    def k(K, x, u):
        for i in range(K.shape[0]):
            a = 0.0
            for j in range(K.shape[1]):
                a += K[i, j] * x[j]
            u[i] = -a
    u = np.zeros(M_)
    def fn():
        k(K12n, x12n, u); return u
    return fn


# ============================================================ linear MPC (condensed QP, FISTA, fixed iterations)
def _mpc_data(N):
    m = P["mpc"][str(N)]
    return m["H"], m["F"], m["L"], m["iters"]


def _mpc_py(N):
    H, F, L, it = _mpc_data(N); x0 = P["x0"]
    def solve():
        f = [sum(F[i][j] * x0[j] for j in range(4)) for i in range(N)]
        u = [0.0] * N; y = [0.0] * N; t = 1.0
        for _ in range(it):
            un = []
            for i in range(N):
                Hi = H[i]; g = f[i]
                for j in range(N):
                    g += Hi[j] * y[j]
                v = y[i] - g / L
                un.append(UMAX if v > UMAX else (-UMAX if v < -UMAX else v))
            tn = (1 + math.sqrt(1 + 4 * t * t)) / 2; c = (t - 1) / tn
            y = [un[i] + c * (un[i] - u[i]) for i in range(N)]
            u = un; t = tn
        return u
    return solve


def _mpc_np(N):
    H, F, L, it = _mpc_data(N); H = np.array(H); F = np.array(F)
    def solve():
        f = F @ X0; u = np.zeros(N); y = u.copy(); t = 1.0
        for _ in range(it):
            un = np.clip(y - (H @ y + f) / L, -UMAX, UMAX)
            tn = (1 + math.sqrt(1 + 4 * t * t)) / 2
            y = un + ((t - 1) / tn) * (un - u); u = un; t = tn
        return u
    return solve


_MPC_NB = None


def _mpc_nb(N):
    global _MPC_NB
    if _MPC_NB is None:
        njit, _ = _numba()

        @njit
        def k(H, F, x0, L, it, umax, u):
            n = H.shape[0]
            f = np.zeros(n); y = np.zeros(n); un = np.zeros(n)
            for i in range(n):
                u[i] = 0.0
                for j in range(4):
                    f[i] += F[i, j] * x0[j]
            t = 1.0
            for _ in range(it):
                for i in range(n):
                    g = f[i]
                    for j in range(n):
                        g += H[i, j] * y[j]
                    un[i] = min(max(y[i] - g / L, -umax), umax)
                tn = (1 + math.sqrt(1 + 4 * t * t)) / 2; c = (t - 1) / tn
                for i in range(n):
                    y[i] = un[i] + c * (un[i] - u[i]); u[i] = un[i]
                t = tn
        _MPC_NB = k
    H, F, L, it = _mpc_data(N); H = np.array(H); F = np.array(F); u = np.zeros(N)
    def solve():
        _MPC_NB(H, F, X0, L, it, UMAX, u); return u
    return solve


# ---- QP libraries on the sparse (uncondensed) formulation of the same problem
def _sparse_qp(N):
    import scipy.sparse as sp
    A = np.array(P["A"]); B = np.array(P["B"]).reshape(4, 1)
    Qd = np.diag(P["Q"]); Rd = P["R"]
    Pt = np.array(P["Pt"])
    nx = 4
    Pm = sp.block_diag([sp.csc_matrix((nx, nx)), sp.kron(sp.eye(N - 1), Qd), Pt, sp.kron(sp.eye(N), Rd)], format="csc")
    nX = (N + 1) * nx
    Ax = sp.kron(sp.eye(N + 1), -sp.eye(nx)) + sp.kron(sp.eye(N + 1, k=-1), A)
    Bu = sp.kron(sp.vstack([sp.csc_matrix((1, N)), sp.eye(N)]), B)
    Aeq = sp.hstack([Ax, Bu]); Aineq = sp.hstack([sp.csc_matrix((N, nX)), sp.eye(N)])
    Acon = sp.vstack([Aeq, Aineq], format="csc")
    leq = np.hstack([-X0, np.zeros(N * nx)])
    lo = np.hstack([leq, -UMAX * np.ones(N)]); hi = np.hstack([leq, UMAX * np.ones(N)])
    return Pm, np.zeros(nX + N), Acon, lo, hi, nX, A, B, Qd, Rd, Pt


def _osqp(N):
    import osqp
    Pm, q, Acon, lo, hi, nX, *_ = _sparse_qp(N)
    m = osqp.OSQP(); m.setup(Pm, q, Acon, lo, hi, verbose=False, eps_abs=1e-4, eps_rel=1e-4, polish=False)
    def solve():
        m.update(l=lo, u=hi)          # a new x0 every tick (the same one here)
        return m.solve().x[nX:]
    return solve


def _cvxpy(N):
    import cvxpy as cp
    *_, A, B, Qd, Rd, Pt = _sparse_qp(N)
    x = cp.Variable((4, N + 1)); uu = cp.Variable((1, N)); x0p = cp.Parameter(4)
    cost = 0; cons = [x[:, 0] == x0p]
    for k in range(N):
        cost += cp.quad_form(x[:, k + 1], Qd if k < N - 1 else Pt) + Rd * cp.square(uu[0, k])
        cons += [x[:, k + 1] == A @ x[:, k] + B[:, 0] * uu[0, k], cp.abs(uu[0, k]) <= UMAX]
    prob = cp.Problem(cp.Minimize(cost), cons)
    def solve():
        x0p.value = X0; prob.solve(solver=cp.OSQP, warm_start=True, eps_abs=1e-4, eps_rel=1e-4)
        return uu.value[0]
    return solve


def _clarabel(N):
    import clarabel
    import scipy.sparse as sp
    Pm, q, Acon, lo, hi, nX, *_ = _sparse_qp(N)
    neq = (N + 1) * 4
    Aeq = Acon[:neq]; Ab = Acon[neq:]
    Ac = sp.vstack([Aeq, Ab, -Ab], format="csc"); b = np.hstack([hi[:neq], hi[neq:], -lo[neq:]])
    cones = [clarabel.ZeroConeT(neq), clarabel.NonnegativeConeT(2 * N)]
    st = clarabel.DefaultSettings(); st.verbose = False
    Pu = sp.triu(Pm, format="csc")
    def solve():  # interior point: no warm start, setup + solve every tick
        return np.array(clarabel.DefaultSolver(Pu, q, Ac, b, cones, st).solve().x[nX:])
    return solve


# ============================================================ MPPI on the nonlinear cart-pole
def _rollout_py(Un, e, x0):
    x, xd, th, thd = x0; c = 0.0
    for t in range(NS):
        u = Un[t] + e[t]; u = UMAX if u > UMAX else (-UMAX if u < -UMAX else u)
        st, ct = math.sin(th), math.cos(th)
        tmp = (u + PML * thd * thd * st) / TOT
        tha = (G * st - ct * tmp) / (LP * (4.0 / 3.0 - MPm * ct * ct / TOT))
        xa = tmp - PML * tha * ct / TOT
        x += DTS * xd; xd += DTS * xa; th += DTS * thd; thd += DTS * tha
        c += W[0] * x * x + W[1] * xd * xd + W[2] * th * th + W[3] * thd * thd + RW * u * u
    return c


FIXED_NOISE = SIG * normals(KS, NS)


def _mppi_py(noise=None):
    Un = [0.0] * NS; rnd = random.Random(1); x0 = list(X0)
    if noise is None:
        def draw(k): return [rnd.gauss(0.0, SIG) for _ in range(NS)]
    else:
        draw = noise.tolist().__getitem__
    def solve():
        S = [0.0] * KS; E = []
        for k in range(KS):
            ek = draw(k)
            S[k] = _rollout_py(Un, ek, x0); E.append(ek)
        smin = min(S); w = [math.exp(-(s - smin) / LAM) for s in S]; ws = sum(w)
        for t in range(NS):
            Un[t] = min(max(Un[t] + sum(w[k] * E[k][t] for k in range(KS)) / ws, -UMAX), UMAX)
        return Un
    return solve


def _rollout_np(Un, E, x0):
    K = E.shape[0]
    x = np.full(K, x0[0]); xd = np.full(K, x0[1]); th = np.full(K, x0[2]); thd = np.full(K, x0[3]); S = np.zeros(K)
    for t in range(NS):
        u = np.clip(Un[t] + E[:, t], -UMAX, UMAX)
        st, ct = np.sin(th), np.cos(th)
        tmp = (u + PML * thd * thd * st) / TOT
        tha = (G * st - ct * tmp) / (LP * (4.0 / 3.0 - MPm * ct * ct / TOT))
        xa = tmp - PML * tha * ct / TOT
        x = x + DTS * xd; xd = xd + DTS * xa; th = th + DTS * thd; thd = thd + DTS * tha
        S += W[0] * x * x + W[1] * xd * xd + W[2] * th * th + W[3] * thd * thd + RW * u * u
    return S


def _mppi_np(noise=None):
    st = {"Un": np.zeros(NS)}; rng = np.random.default_rng(1)
    if noise is None:
        def draw(): return rng.standard_normal((KS, NS)) * SIG
    else:
        def draw(): return noise
    def solve():
        E = draw()
        S = _rollout_np(st["Un"], E, X0)
        w = np.exp(-(S - S.min()) / LAM)
        st["Un"] = np.clip(st["Un"] + (w @ E) / w.sum(), -UMAX, UMAX)
        return st["Un"]
    return solve


_MPPI_NB = {}


def _mppi_nb_kernels(parallel):
    if parallel in _MPPI_NB:
        return _MPPI_NB[parallel]
    njit, prange = _numba()
    umax, w0, w1, w2, w3 = UMAX, *W

    @njit(parallel=parallel)
    def rollouts(Un, x0, E, S):
        for kk in prange(E.shape[0]):
            x, xd, th, thd = x0[0], x0[1], x0[2], x0[3]; c = 0.0
            for t in range(E.shape[1]):
                u = min(max(Un[t] + E[kk, t], -umax), umax)
                st, ct = math.sin(th), math.cos(th)
                tmp = (u + PML * thd * thd * st) / TOT
                tha = (G * st - ct * tmp) / (LP * (4.0 / 3.0 - MPm * ct * ct / TOT))
                xa = tmp - PML * tha * ct / TOT
                x += DTS * xd; xd += DTS * xa; th += DTS * thd; thd += DTS * tha
                c += w0 * x * x + w1 * xd * xd + w2 * th * th + w3 * thd * thd + RW * u * u
            S[kk] = c

    @njit
    def draw(E):
        for i in range(E.shape[0]):
            for j in range(E.shape[1]):
                E[i, j] = np.random.standard_normal() * SIG

    @njit
    def update(Un, E, S):
        smin = S.min(); ws = 0.0; w = np.empty(E.shape[0])
        for kk in range(E.shape[0]):
            w[kk] = math.exp(-(S[kk] - smin) / LAM); ws += w[kk]
        for t in range(E.shape[1]):
            a = 0.0
            for kk in range(E.shape[0]):
                a += w[kk] * E[kk, t]
            Un[t] = min(max(Un[t] + a / ws, -umax), umax)
    _MPPI_NB[parallel] = (rollouts, draw, update)
    return _MPPI_NB[parallel]


def _mppi_nb(noise=None, parallel=False):
    rollouts, draw, update = _mppi_nb_kernels(parallel)
    Un = np.zeros(NS); E = np.zeros((KS, NS)); S = np.zeros(KS)
    if noise is not None:
        def draw(E): E[:] = noise
    def solve():
        draw(E); rollouts(Un, X0, E, S); update(Un, E, S); return Un
    return solve


# ============================================================ registry
# ============================================================ matrix-vector product y = A x
def _mv_py(n):
    A = normals(n, n).tolist(); x = P["normals"][:n]
    return lambda: [sum(a * b for a, b in zip(row, x)) for row in A]


def _mv_np(n):
    A = normals(n, n); x = np.array(P["normals"][:n])
    return lambda: A @ x


_MV_NB = None


def _mv_nb(n):
    global _MV_NB
    if _MV_NB is None:
        njit, _ = _numba()

        @njit
        def k(A, x, y):
            n = A.shape[0]
            for i in range(n):
                a = 0.0
                for j in range(n):
                    a += A[i, j] * x[j]
                y[i] = a
        _MV_NB = k
    A = normals(n, n); x = np.array(P["normals"][:n]); y = np.zeros(n)
    def fn():
        _MV_NB(A, x, y); return y
    return fn


# ============================================================ registry
def _registry() -> list[Impl]:
    reg: list[Impl] = [
        Impl("py-pure", "plain", "pid", lambda noise: _pid_bench(_pid_py, YM), batch=200),
        Impl("py-numpy", "NumPy", "pid", lambda noise: _pid_bench(_pid_np, YMn), batch=50),
        Impl("py-numba", "Numba", "pid", lambda noise: _pid_bench(_pid_nb, YMn), batch=200),
        Impl("py-pure", "plain", "lqr", lambda noise: _lqr_py(), batch=50),
        Impl("py-numpy", "NumPy", "lqr", lambda noise: _lqr_np(), batch=200),
        Impl("py-numba", "Numba", "lqr", lambda noise: _lqr_nb(), batch=200),
    ]
    for N in (10, 20, 40):
        reg += [
            Impl("py-pure", "plain", f"mpc{N}", lambda noise, N=N: _mpc_py(N), scale=1.6 if N < 40 else 3.2, kw={"nmin": 5}),
            Impl("py-numpy", "NumPy", f"mpc{N}", lambda noise, N=N: _mpc_np(N), scale=1.2),
            Impl("py-numba", "Numba", f"mpc{N}", lambda noise, N=N: _mpc_nb(N)),
            Impl("py-osqp", "OSQP, sparse QP", f"mpc{N}", lambda noise, N=N: _osqp(N)),
            Impl("py-cvxpy", "cvxpy → OSQP", f"mpc{N}", lambda noise, N=N: _cvxpy(N), scale=1.6, kw={"nmax": 800}),
            Impl("py-clarabel", "Clarabel, sparse QP", f"mpc{N}", lambda noise, N=N: _clarabel(N)),
        ]
    reg += [
        Impl("py-pure", "plain", "mppi", _mppi_py, scale=2.4, kw={"nmin": 10, "nmax": 40, "ncold": 3}),
        Impl("py-numpy", "NumPy", "mppi", _mppi_np, scale=1.2, kw={"nmax": 1000}),
        Impl("py-numba", "Numba", "mppi", _mppi_nb, scale=1.2, kw={"nmax": 1500}),
        Impl("py-numba-par", "Numba, all threads", "mppi", lambda noise: _mppi_nb(noise, parallel=True), scale=1.2, kw={"nmax": 1500}),
    ]
    for n, batch in ((int(n), batch) for n, batch in P["mv"].items()):
        reg += [
            Impl("py-pure", "plain", f"mv{n}", lambda noise, n=n: _mv_py(n), batch=batch, scale=0.2),
            Impl("py-numpy", "NumPy", f"mv{n}", lambda noise, n=n: _mv_np(n), batch=batch, scale=0.2),
            Impl("py-numba", "Numba", f"mv{n}", lambda noise, n=n: _mv_nb(n), batch=batch, scale=0.2),
        ]
    return reg


REGISTRY = _registry()
# library solvers converge to the QP optimum, not the fixed-iteration FISTA answer
SOLVER_IMPLS = {"py-osqp", "py-cvxpy", "py-clarabel"}
