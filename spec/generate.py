"""Generate the shared problem data for every implementation, and the reference outputs they must reproduce.

    python spec/generate.py            # writes generated/params.{json,h,rs,jl,js} and generated/reference.json

Everything a benchmark needs (cart-pole model, discretized matrices, condensed MPC QPs, LQR gains, PID gains,
measurement sequence, MPPI settings) is defined here once. Implementations never recompute it, so every language
solves exactly the same numerical problem.
"""
from __future__ import annotations

import json
import pathlib

import numpy as np
import yaml
from scipy.linalg import expm, solve_discrete_are

import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
CHECK = "--check" in sys.argv  # regenerate into a temp dir and compare numerically with generated/
if CHECK:
    import tempfile
    OUT = pathlib.Path(tempfile.mkdtemp())
else:
    OUT = ROOT / "generated"
SPEC = yaml.safe_load((ROOT / "spec" / "algorithms.yaml").read_text())
P = SPEC["problem"]

# ---------------------------------------------------------------- cart-pole (theta = 0 upright, gym convention)
mc, mp, l, g = (P["cartpole"][k] for k in ("mc", "mp", "l", "g"))
dt = P["mpc"]["dt"]
tot = mc + mp
den = l * (4 / 3 - mp / tot)
Ac = np.zeros((4, 4)); Bc = np.zeros((4, 1))
Ac[0, 1] = 1; Ac[2, 3] = 1
Ac[3, 2] = g / den
Ac[1, 2] = -mp * l * Ac[3, 2] / tot
Bc[3, 0] = -1 / (tot * den)
Bc[1, 0] = 1 / tot - mp * l * Bc[3, 0] / tot
M = np.zeros((5, 5)); M[:4, :4] = Ac * dt; M[:4, 4:] = Bc * dt
E = expm(M); A = E[:4, :4]; B = E[:4, 4:]

Q = np.diag(P["mpc"]["Q"]); R = np.array([[P["mpc"]["R"]]])
Pt = solve_discrete_are(A, B, Q, R)
umax = P["mpc"]["umax"]
x0 = np.array(P["mpc"]["x0"])


def condense(N: int):
    """Condensed QP  min 1/2 U'HU + (F x0)'U  s.t. |U| <= umax  over horizon N."""
    Sx = np.zeros((4 * N, 4)); Su = np.zeros((4 * N, N))
    Ak = np.eye(4)
    for k in range(N):
        Ak = A @ Ak
        Sx[4 * k:4 * k + 4] = Ak
        for j in range(k + 1):
            Su[4 * k:4 * k + 4, j:j + 1] = np.linalg.matrix_power(A, k - j) @ B
    Qb = np.kron(np.eye(N), Q); Qb[-4:, -4:] = Pt
    H = Su.T @ Qb @ Su + np.kron(np.eye(N), R)
    F = Su.T @ Qb @ Sx
    return H, F, float(np.linalg.eigvalsh(H).max())


def fista(H, f, L, iters):
    u = np.zeros(len(f)); y = u.copy(); t = 1.0
    for _ in range(iters):
        un = np.clip(y - (H @ y + f) / L, -umax, umax)
        tn = (1 + np.sqrt(1 + 4 * t * t)) / 2
        y = un + ((t - 1) / tn) * (un - u); u = un; t = tn
    return u


mpc = {}
for N, it in P["mpc"]["iters"].items():
    H, F, L = condense(int(N))
    mpc[int(N)] = dict(H=H, F=F, L=L, iters=int(it))

rng = np.random.default_rng(P["lqr"]["seed"])
K12 = rng.normal(size=(P["lqr"]["m"], P["lqr"]["n"])) * 0.5
x12 = rng.normal(size=P["lqr"]["n"])

pid = P["pid"]
ymeas = (np.sin(np.arange(1024) * 0.01) * 0.5)
mppi = P["mppi"]
mppi_noise = np.random.default_rng(P["mppi_check_noise"]["seed"]).normal(size=P["mppi_check_noise"]["n"])

# ---------------------------------------------------------------- reference outputs (what every implementation must reproduce)
# One list per algorithm: the full output of each of the `calls` control updates that `check` runs in a row.
CALLS = {a["id"]: a["check"]["calls"] for a in SPEC["algorithms"]}


def pid_reference(calls):
    i = ep = df = 0.0; out = []
    for k in range(1, calls + 1):
        e = 1.0 - ymeas[k & 1023]
        i = min(max(i + e * pid["dt"], -pid["imax"]), pid["imax"])
        d = (e - ep) / pid["dt"]; ep = e
        df = pid["alpha"] * df + (1 - pid["alpha"]) * d
        out.append([float(min(max(pid["kp"] * e + pid["ki"] * i + pid["kd"] * df, -pid["umax"]), pid["umax"]))])
    return out


def mppi_reference(calls):
    """Input sequence after each MPPI update, with the fixed noise in place of random draws."""
    K, N, h, w = mppi["K"], mppi["N"], mppi["dt"], mppi["w"]; pml = mp * l
    noise = mppi["sigma"] * mppi_noise[np.arange(K * N) % len(mppi_noise)].reshape(K, N)
    U = np.zeros(N); out = []
    for _ in range(calls):
        x, xd, th, thd = (np.full(K, v) for v in x0); c = np.zeros(K)
        for t in range(N):
            u = np.clip(U[t] + noise[:, t], -umax, umax); st, ct = np.sin(th), np.cos(th)
            tmp = (u + pml * thd * thd * st) / tot
            tha = (g * st - ct * tmp) / (l * (4.0 / 3.0 - mp * ct * ct / tot))
            xa = tmp - pml * tha * ct / tot
            x = x + h * xd; xd = xd + h * xa; th = th + h * thd; thd = thd + h * tha
            c += w[0] * x * x + w[1] * xd * xd + w[2] * th * th + w[3] * thd * thd + mppi["r"] * u * u
        weight = np.exp(-(c - c.min()) / mppi["lam"])
        U = np.clip(U + (weight @ noise) / weight.sum(), -umax, umax)
        out.append(U.tolist())
    return out


def mpc_optimum(v, tol=1e-10):
    """True QP optimum (what library solvers converge to): FISTA with adaptive restart, run to convergence."""
    H, f, L = v["H"], v["F"] @ x0, v["L"]
    u = np.zeros(len(f)); y = u.copy(); t = 1.0
    for _ in range(2_000_000):
        un = np.clip(y - (H @ y + f) / L, -umax, umax)
        if np.abs(un - u).max() < tol: return un
        tn = (1 + np.sqrt(1 + 4 * t * t)) / 2
        if (un - u) @ (un - y) > 0: tn = 1.0; y = un.copy()  # restart
        else: y = un + ((t - 1) / tn) * (un - u)
        u = un; t = tn
    return u


reference = {
    "pid": pid_reference(CALLS["pid"]),
    "lqr": [(-K12 @ x12).tolist()] * CALLS["lqr"],
    **{f"mpc{N}": [fista(v["H"], v["F"] @ x0, v["L"], v["iters"]).tolist()] * CALLS[f"mpc{N}"] for N, v in mpc.items()},
    **{f"mpc{N}_opt": [mpc_optimum(v).tolist()] * CALLS[f"mpc{N}"] for N, v in mpc.items()},
    "mppi": mppi_reference(CALLS["mppi"]),
}

# ---------------------------------------------------------------- writers
OUT.mkdir(exist_ok=True)
data = dict(
    cartpole=dict(mc=mc, mp=mp, l=l, g=g), dt=dt, A=A.tolist(), B=B[:, 0].tolist(), Q=P["mpc"]["Q"], R=P["mpc"]["R"],
    umax=umax, x0=x0.tolist(),
    mpc={str(N): dict(H=v["H"].tolist(), F=v["F"].tolist(), L=v["L"], iters=v["iters"]) for N, v in mpc.items()},
    K12=K12.tolist(), x12=x12.tolist(), pid=pid, ymeas=ymeas.tolist(), mppi=mppi, mppi_noise=mppi_noise.tolist(),
    check_calls=CALLS,
)
(OUT / "params.json").write_text(json.dumps(data))
(OUT / "reference.json").write_text("{\n" + ",\n".join(f' "{k}": {json.dumps(v)}' for k, v in reference.items()) + "\n}\n")


def flat(a):
    return ", ".join(repr(float(v)) for v in np.asarray(a).ravel())


def calls(opening, between, closing):
    return ", ".join(f'{opening}"{algo}"{between}{n}{closing}' for algo, n in CALLS.items())


hdr = "generated by spec/generate.py - do not edit"
# C++
h = ["#pragma once", f"// {hdr}", "namespace params {",
     f"constexpr double DT = {dt}, UMAX = {umax}, MC = {mc}, MP = {mp}, LP = {l}, G = {g};",
     f"constexpr double X0[4] = {{{flat(x0)}}};",
     f"constexpr int LQR_M = {K12.shape[0]}, LQR_N = {K12.shape[1]};",
     f"constexpr double K12[{K12.size}] = {{{flat(K12)}}};", f"constexpr double X12[{x12.size}] = {{{flat(x12)}}};",
     f"constexpr double PID_KP = {pid['kp']}, PID_KI = {pid['ki']}, PID_KD = {pid['kd']}, PID_DT = {pid['dt']}, PID_ALPHA = {pid['alpha']}, PID_IMAX = {pid['imax']}, PID_UMAX = {pid['umax']};",
     f"constexpr double YMEAS[1024] = {{{flat(ymeas)}}};",
     f"constexpr int MPPI_K = {mppi['K']}, MPPI_N = {mppi['N']};",
     f"constexpr double MPPI_DT = {mppi['dt']}, MPPI_SIGMA = {mppi['sigma']}, MPPI_LAMBDA = {mppi['lam']}, MPPI_R = {mppi['r']};",
     f"constexpr double MPPI_W[4] = {{{flat(mppi['w'])}}};",
     f"constexpr int MPPI_NOISE_N = {mppi_noise.size};", f"constexpr double MPPI_NOISE[{mppi_noise.size}] = {{{flat(mppi_noise)}}};",
     "struct CheckCalls { const char* algo; int calls; };",
     f"constexpr CheckCalls CHECK_CALLS[{len(CALLS)}] = {{{calls('{', ', ', '}')}}};"]
for N, v in mpc.items():
    h += [f"constexpr double H{N}[{N * N}] = {{{flat(v['H'])}}};", f"constexpr double F{N}[{N * 4}] = {{{flat(v['F'])}}};",
          f"constexpr double L{N} = {v['L']!r};", f"constexpr int IT{N} = {v['iters']};"]
h += ["}  // namespace params"]
(OUT / "params.h").write_text("\n".join(h) + "\n")

# Rust
r = [f"// {hdr}",
     f"pub const DT: f64 = {dt}; pub const UMAX: f64 = {umax}; pub const MC: f64 = {mc}; pub const MP: f64 = {mp}; pub const LP: f64 = {l}; pub const G: f64 = {g};",
     f"pub const X0: [f64; 4] = [{flat(x0)}];",
     f"pub const LQR_M: usize = {K12.shape[0]}; pub const LQR_N: usize = {K12.shape[1]};",
     f"pub const K12: [f64; {K12.size}] = [{flat(K12)}];", f"pub const X12: [f64; {x12.size}] = [{flat(x12)}];",
     f"pub const PID_KP: f64 = {pid['kp']}; pub const PID_KI: f64 = {pid['ki']}; pub const PID_KD: f64 = {pid['kd']}; pub const PID_DT: f64 = {pid['dt']}; pub const PID_ALPHA: f64 = {pid['alpha']}; pub const PID_IMAX: f64 = {pid['imax']}; pub const PID_UMAX: f64 = {pid['umax']};",
     f"pub static YMEAS: [f64; 1024] = [{flat(ymeas)}];",
     f"pub const MPPI_K: usize = {mppi['K']}; pub const MPPI_N: usize = {mppi['N']};",
     f"pub const MPPI_DT: f64 = {mppi['dt']}; pub const MPPI_SIGMA: f64 = {mppi['sigma']}; pub const MPPI_LAMBDA: f64 = {mppi['lam']}; pub const MPPI_R: f64 = {mppi['r']};",
     f"pub const MPPI_W: [f64; 4] = [{flat(mppi['w'])}];",
     f"pub static MPPI_NOISE: [f64; {mppi_noise.size}] = [{flat(mppi_noise)}];",
     f"pub const CHECK_CALLS: [(&str, usize); {len(CALLS)}] = [{calls('(', ', ', ')')}];"]
for N, v in mpc.items():
    r += [f"pub static H{N}: [f64; {N * N}] = [{flat(v['H'])}];", f"pub static F{N}: [f64; {N * 4}] = [{flat(v['F'])}];",
          f"pub const L{N}: f64 = {v['L']!r};", f"pub const IT{N}: usize = {v['iters']};"]
(OUT / "params.rs").write_text("\n".join(r) + "\n")

# Julia (matrices stored row-major as flat vectors, like the other languages)
j = [f"# {hdr}", f"const DT = {dt}; const UMAX = {umax}; const MC = {mc}; const MP = {mp}; const LP = {l}; const G = {g}",
     f"const X0 = [{flat(x0)}]",
     f"const LQR_M = {K12.shape[0]}; const LQR_N = {K12.shape[1]}",
     f"const K12 = [{flat(K12)}]  # row-major", f"const X12 = [{flat(x12)}]",
     f"const PID_KP = {pid['kp']}; const PID_KI = {pid['ki']}; const PID_KD = {pid['kd']}; const PID_DT = {pid['dt']}; const PID_ALPHA = {pid['alpha']}; const PID_IMAX = {pid['imax']}; const PID_UMAX = {pid['umax']}",
     f"const YMEAS = [{flat(ymeas)}]",
     f"const MPPI_K = {mppi['K']}; const MPPI_N = {mppi['N']}",
     f"const MPPI_DT = {mppi['dt']}; const MPPI_SIGMA = {mppi['sigma']}; const MPPI_LAMBDA = {mppi['lam']}; const MPPI_R = {mppi['r']}",
     f"const MPPI_W = ({', '.join(repr(float(v)) for v in mppi['w'])},)",
     f"const MPPI_NOISE = [{flat(mppi_noise)}]",
     f"const CHECK_CALLS = Dict({calls('', ' => ', '')})",
     "const MPC = Dict{Int,NamedTuple}()"]
for N, v in mpc.items():
    j += [f"MPC[{N}] = (H = [{flat(v['H'])}], F = [{flat(v['F'])}], L = {v['L']!r}, iters = {v['iters']})"]
(OUT / "params.jl").write_text("\n".join(j) + "\n")

# JavaScript (CommonJS, also loadable in the browser)
(OUT / "params.js").write_text(f"// {hdr}\nmodule.exports = {json.dumps(data)};\n")

def _close(a, b, path=""):
    """Numerical comparison: BLAS/LAPACK builds differ in the last bits across CPUs."""
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(_close(a[k], b[k], f"{path}/{k}") for k in a)
    if isinstance(a, list):
        return len(a) == len(b) and all(_close(x, y, path) for x, y in zip(a, b))
    if isinstance(a, float) or isinstance(b, float):
        ok = abs(a - b) <= 1e-9 + 1e-9 * abs(b)
        if not ok:
            print(f"differs at {path}: {a!r} vs {b!r}")
        return ok
    return a == b


if CHECK:
    stale = [f for f in ("params.json", "reference.json")
             if not _close(json.loads((OUT / f).read_text()), json.loads((ROOT / "generated" / f).read_text()), f)]
    print("generated/ is up to date" if not stale else f"generated/ is stale: {stale}; run python spec/generate.py")
    sys.exit(1 if stale else 0)

if __name__ == "__main__":
    for N, v in mpc.items():
        print(f"MPC N={N}: L={v['L']:.1f}, cond(H)={np.linalg.cond(v['H']):.0f}, iters={v['iters']}, u0={reference[f'mpc{N}'][0][0]:.6f}")
    print(f"PID last u={reference['pid'][-1][0]:.6f} | MPPI u0 after each call:", [round(u[0], 6) for u in reference["mppi"]])
