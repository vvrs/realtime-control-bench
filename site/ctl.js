// Controllers shared by the Node benchmark and the web page (identical code in both places).
(function (root) {
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  function makePID(o) {
    const s = { i: 0, ep: 0, df: 0 };
    return {
      s,
      reset() { s.i = 0; s.ep = 0; s.df = 0; },
      step(r, y, dt) {
        const e = r - y;
        s.i = clamp(s.i + e * dt, -o.imax, o.imax);
        const d = (e - s.ep) / dt; s.ep = e;
        s.df = o.alpha * s.df + (1 - o.alpha) * d;
        return clamp(o.kp * e + o.ki * s.i + o.kd * s.df, -o.umax, o.umax);
      },
    };
  }

  function lqr(K, x, u, m, n) {
    for (let i = 0; i < m; i++) { let a = 0; for (let j = 0; j < n; j++) a += K[i * n + j] * x[j]; u[i] = -a; }
    return u;
  }

  // Condensed linear MPC solved with accelerated projected gradient (FISTA), box limits on u.
  function makeMPC(H, F, L, N, umax) {
    const f = new Float64Array(N), u = new Float64Array(N), y = new Float64Array(N), un = new Float64Array(N);
    return {
      u,
      solve(x0, iters, warm, tol) {
        for (let i = 0; i < N; i++) { let a = 0; for (let j = 0; j < 4; j++) a += F[i * 4 + j] * x0[j]; f[i] = a; }
        if (warm) { for (let i = 0; i < N - 1; i++) u[i] = u[i + 1]; } else u.fill(0);
        y.set(u);
        let t = 1, k = 0;
        for (; k < iters; k++) {
          let dmax = 0;
          for (let i = 0; i < N; i++) {
            let g = f[i]; const o = i * N;
            for (let j = 0; j < N; j++) g += H[o + j] * y[j];
            un[i] = clamp(y[i] - g / L, -umax, umax);
          }
          const tn = (1 + Math.sqrt(1 + 4 * t * t)) / 2, c = (t - 1) / tn;
          for (let i = 0; i < N; i++) { const d = un[i] - u[i]; if (Math.abs(d) > dmax) dmax = Math.abs(d); y[i] = un[i] + c * d; u[i] = un[i]; }
          t = tn;
          if (tol && dmax < tol) { k++; break; }
        }
        return { u0: u[0], iters: k };
      },
    };
  }

  // Cart-pole dynamics (theta = 0 upright), shared by MPPI rollouts and the page's physics.
  function cartpoleAcc(p, xd, th, thd, F) {
    const tot = p.mc + p.mp, pml = p.mp * p.l;
    const st = Math.sin(th), ct = Math.cos(th);
    const tmp = (F + pml * thd * thd * st) / tot;
    const tha = (p.g * st - ct * tmp) / (p.l * (4 / 3 - (p.mp * ct * ct) / tot));
    return [tmp - (pml * tha * ct) / tot, tha];
  }

  // xorshift128+ and Box-Muller: JS has no built-in normal RNG
  function makeRng(seed) {
    let a = seed >>> 0 || 1, b = 0x9e3779b9, c = 0x243f6a88, d = 0xb7e15162, spare = null;
    const next = () => { const t = a ^ (a << 11); a = b; b = c; c = d; d = (d ^ (d >>> 19) ^ (t ^ (t >>> 8))) >>> 0; return d / 4294967296; };
    return {
      uni: next,
      normal() {
        if (spare !== null) { const s = spare; spare = null; return s; }
        let u1 = next(); if (u1 < 1e-300) u1 = 1e-300;
        const r = Math.sqrt(-2 * Math.log(u1)), ph = 2 * Math.PI * next();
        spare = r * Math.sin(ph); return r * Math.cos(ph);
      },
    };
  }

  // MPPI on the nonlinear cart-pole. `rng` (anything with normal()) replaces the default random generator.
  function makeMPPI(o) {
    const { K, N, dt, sigma, lam, w, r, umax, p } = o;
    const E = new Float64Array(K * N), S = new Float64Array(K), W = new Float64Array(K), Un = new Float64Array(N);
    const rng = o.rng || makeRng(o.seed || 1);
    const tot = p.mc + p.mp, pml = p.mp * p.l;
    return {
      Un, E, S, W,
      reset() { Un.fill(0); },
      solve(x0, shift) {
        if (shift) { for (let t = 0; t < N - 1; t++) Un[t] = Un[t + 1]; Un[N - 1] = 0; }
        for (let k = 0; k < K; k++) {
          let x = x0[0], xd = x0[1], th = x0[2], thd = x0[3], c = 0; const o2 = k * N;
          for (let t = 0; t < N; t++) {
            const e = rng.normal() * sigma; E[o2 + t] = e;
            const u = clamp(Un[t] + e, -umax, umax);
            const st = Math.sin(th), ct = Math.cos(th);
            const tmp = (u + pml * thd * thd * st) / tot;
            const tha = (p.g * st - ct * tmp) / (p.l * (4 / 3 - (p.mp * ct * ct) / tot));
            const xa = tmp - (pml * tha * ct) / tot;
            x += dt * xd; xd += dt * xa; th += dt * thd; thd += dt * tha;
            c += w[0] * x * x + w[1] * xd * xd + w[2] * th * th + w[3] * thd * thd + r * u * u;
          }
          S[k] = c;
        }
        let smin = Infinity; for (let k = 0; k < K; k++) if (S[k] < smin) smin = S[k];
        let ws = 0; for (let k = 0; k < K; k++) { W[k] = Math.exp(-(S[k] - smin) / lam); ws += W[k]; }
        for (let t = 0; t < N; t++) { let a = 0; for (let k = 0; k < K; k++) a += W[k] * E[k * N + t]; Un[t] = clamp(Un[t] + a / ws, -umax, umax); }
        return Un[0];
      },
    };
  }


  // ---- small dense linear algebra for building MPC at any control period ----
  const mm = (A, B, n, k, m) => { const C = new Float64Array(n * m); for (let i = 0; i < n; i++) for (let p = 0; p < k; p++) { const a = A[i * k + p]; if (a) for (let j = 0; j < m; j++) C[i * m + j] += a * B[p * m + j]; } return C; };
  function expm(M, n) { // scaling and squaring + Taylor
    let nrm = 0; for (let i = 0; i < n * n; i++) nrm = Math.max(nrm, Math.abs(M[i]));
    let s = 0; while (nrm * n > 0.5) { nrm /= 2; s++; }
    const A = M.map((v) => v / 2 ** s); let E = new Float64Array(n * n), T = new Float64Array(n * n);
    for (let i = 0; i < n; i++) { E[i * n + i] = 1; T[i * n + i] = 1; }
    for (let k = 1; k < 14; k++) { T = mm(T, A, n, n, n).map((v) => v / k); for (let i = 0; i < n * n; i++) E[i] += T[i]; }
    for (let i = 0; i < s; i++) E = mm(E, E, n, n, n);
    return E;
  }
  // Discretize the linearized cart-pole at period T; returns A (4x4), B (4)
  function cartpoleLin(p, T) {
    const tot = p.mc + p.mp, den = p.l * (4 / 3 - p.mp / tot);
    const Ac = new Float64Array(25); // 5x5 augmented [A B; 0 0]
    Ac[0 * 5 + 1] = 1; Ac[2 * 5 + 3] = 1; Ac[3 * 5 + 2] = p.g / den; Ac[1 * 5 + 2] = (-p.mp * p.l * (p.g / den)) / tot;
    const b3 = -1 / (tot * den); Ac[3 * 5 + 4] = b3; Ac[1 * 5 + 4] = 1 / tot - (p.mp * p.l * b3) / tot;
    const E = expm(Ac.map((v) => v * T), 5);
    const A = new Float64Array(16), B = new Float64Array(4);
    for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) A[i * 4 + j] = E[i * 5 + j]; B[i] = E[i * 5 + 4]; }
    return { A, B };
  }
  // Terminal cost from the discrete Riccati recursion
  function dare(A, B, Q, R, iters = 3000) {
    let P = Float64Array.from(Q);
    for (let it = 0; it < iters; it++) {
      const PB = mm(P, B, 4, 4, 1); let s = R; for (let i = 0; i < 4; i++) s += B[i] * PB[i];
      const PA = mm(P, A, 4, 4, 4); const BtPA = new Float64Array(4); for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) BtPA[j] += B[i] * PA[i * 4 + j];
      const Pn = new Float64Array(16);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let a = Q[i * 4 + j]; for (let k = 0; k < 4; k++) a += A[k * 4 + i] * PA[k * 4 + j]; a -= (BtPA[i] * BtPA[j]) / s; Pn[i * 4 + j] = a; }
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) { const m = (Pn[i * 4 + j] + Pn[j * 4 + i]) / 2; Pn[i * 4 + j] = m; Pn[j * 4 + i] = m; }
      let d = 0; for (let i = 0; i < 16; i++) d = Math.max(d, Math.abs(Pn[i] - P[i]) / (1 + Math.abs(P[i]))); P = Pn; if (d < 1e-12) break;
    }
    return P;
  }
  // Condensed QP: H (NxN), F (Nx4), L = largest eigenvalue of H (power iteration)
  function condense(A, B, Q, R, P, N) {
    const Sx = [], Su = []; let Ak = new Float64Array(16); for (let i = 0; i < 4; i++) Ak[i * 5] = 1;
    const Apow = [Float64Array.from(Ak)];
    for (let k = 1; k <= N; k++) Apow.push(mm(Apow[k - 1], A, 4, 4, 4));
    const AB = Apow.map((Ap) => mm(Ap, B, 4, 4, 1));
    const H = new Float64Array(N * N), F = new Float64Array(N * 4);
    for (let k = 0; k < N; k++) { // state x_{k+1} = A^{k+1} x0 + sum_j A^{k-j} B u_j
      const Wt = k === N - 1 ? P : Q; const Ax = Apow[k + 1];
      for (let i = 0; i <= k; i++) {
        const bi = AB[k - i]; const Wbi = mm(Wt, bi, 4, 4, 1);
        for (let j = 0; j <= k; j++) { const bj = AB[k - j]; let a = 0; for (let r = 0; r < 4; r++) a += bj[r] * Wbi[r]; H[i * N + j] += a; }
        const WA = mm(Wt, Ax, 4, 4, 4); for (let c = 0; c < 4; c++) { let a = 0; for (let r = 0; r < 4; r++) a += bi[r] * WA[r * 4 + c]; F[i * 4 + c] += a; }
      }
    }
    for (let i = 0; i < N; i++) H[i * N + i] += R;
    let v = new Float64Array(N).fill(1), L = 0;
    for (let it = 0; it < 300; it++) { const w = mm(H, v, N, N, 1); let n = 0; for (const x of w) n += x * x; n = Math.sqrt(n); L = n; v = w.map((x) => x / n); }
    return { H, F, L: L * 1.0001 };
  }

  const api = { clamp, makePID, lqr, makeMPC, cartpoleAcc, makeRng, makeMPPI, expm, cartpoleLin, dare, condense };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Ctl = api;
})(typeof self !== 'undefined' ? self : this);
