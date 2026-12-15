// Sampled-data cart-pole: continuous physics at a fine step, a controller that samples at its own rate,
// computes for some time, then applies a zero-order-held force. Shared by the page and the Node tests.
(function (root) {
  const CP = { mc: 1.0, mp: 0.1, l: 0.5, g: 9.81 };
  // Continuous-time LQR gains (u = -K x), designed offline with scipy (see page notes)
  const GAINS = {
    gentle: { K: [-1.0, -2.316, -32.187, -8.216], wc: 8.89, pm: 61.0, dm: 0.1199 },
    medium: { K: [-7.071, -9.429, -65.523, -16.163], wc: 14.0, pm: 65.3, dm: 0.0814 },
    aggressive: { K: [-44.721, -49.431, -256.849, -57.432], wc: 36.0, pm: 75.4, dm: 0.0365 },
  };

  function accel(xd, th, thd, F) {
    const tot = CP.mc + CP.mp, pml = CP.mp * CP.l;
    const st = Math.sin(th), ct = Math.cos(th);
    const tmp = (F + pml * thd * thd * st) / tot;
    const tha = (CP.g * st - ct * tmp) / (CP.l * (4 / 3 - (CP.mp * ct * ct) / tot));
    return [tmp - (pml * tha * ct) / tot, tha];
  }

  // o: {rate, latency(k)->seconds, ctrl(xs, t)->u, umax, dtp, track, x0, noise}
  function makeLoop(o) {
    const s = {
      x: (o.x0 || [0, 0, 0.05, 0]).slice(), t: 0, F: 0, k: 0,
      nextSample: 0, busyUntil: 0, pending: [], fell: false, fellAt: -1,
      misses: 0, ticks: 0, lastCompute: 0, cost: 0, hist: null, umax: o.umax || 20, dtp: o.dtp || 5e-4,
    };
    const track = o.track || 2.4;
    const T = () => 1 / o.rate;
    s.setRate = (r) => { o.rate = r; };
    s.opts = o;
    s.nudge = (dv) => { s.x[3] += dv; };
    s.reset = (x0) => {
      s.x = (x0 || o.x0 || [0, 0, 0.05, 0]).slice(); s.t = 0; s.F = 0; s.k = 0; s.nextSample = 0; s.busyUntil = 0;
      s.pending.length = 0; s.fell = false; s.fellAt = -1; s.misses = 0; s.ticks = 0; s.cost = 0;
      if (o.onReset) o.onReset();
    };
    s.advance = (dur, rec) => {
      const end = s.t + dur;
      while (s.t < end - 1e-12) {
        // controller tick: a single-threaded loop cannot start a new tick while still computing
        if (s.t >= s.nextSample - 1e-12) {
          const start = o.pipelined ? s.nextSample : Math.max(s.nextSample, s.busyUntil);
          if (s.t >= start - 1e-12) {
            let xs = s.x.slice();
            if (o.noise) for (let i = 0; i < 4; i++) xs[i] += o.noise[i] * gauss();
            let c, u;
            if (o.step) { const r = o.step(xs, s.t, s.k); u = r.u; c = Math.max(0, r.c); }
            else { c = Math.max(0, o.latency(s.k)); u = o.ctrl(xs, s.t, c); }
            s.pending.push({ at: s.t + c, u, t0: s.t });
            s.busyUntil = s.t + c;
            s.lastCompute = c;
            if (c > T() && !o.pipelined) s.misses++;
            s.ticks++;
            if (rec) rec.tick(s.t, c, o.pipelined ? Infinity : T());
            s.k++;
            // next nominal tick on the fixed grid, skipping any slots we overran
            let nx = s.nextSample + T();
            while (!o.pipelined && nx < s.busyUntil - 1e-12) nx += T();
            s.nextSample = nx;
          }
        }
        while (s.pending.length && s.pending[0].at <= s.t + 1e-12) { const p = s.pending.shift(); s.F = Math.max(-s.umax, Math.min(s.umax, p.u)); if (rec) rec.apply(s.t, s.F, p.t0); }
        // physics: semi-implicit Euler
        const h = Math.min(s.dtp, end - s.t);
        const F = s.fell ? 0 : s.F;
        const [xa, tha] = accel(s.x[1], s.x[2], s.x[3], F);
        const dist = o.dist && !s.fell ? o.dist(s.t, h) : 0;
        s.x[1] += h * xa; s.x[3] += h * (tha + dist); s.x[0] += h * s.x[1]; s.x[2] += h * s.x[3];
        if (s.x[0] > track) { s.x[0] = track; if (s.x[1] > 0) s.x[1] = -0.3 * s.x[1]; }
        if (s.x[0] < -track) { s.x[0] = -track; if (s.x[1] < 0) s.x[1] = -0.3 * s.x[1]; }
        if (s.fell) { // pole lying on the cart: damp it to rest at +-90 deg
          s.x[3] *= 0.995; if (Math.abs(s.x[2]) > Math.PI / 2) { s.x[2] = Math.sign(s.x[2]) * Math.PI / 2; s.x[3] = 0; }
        } else if (Math.abs(s.x[2]) > 0.7) { s.fell = true; s.fellAt = s.t; }
        s.cost += h * (s.x[2] * s.x[2] + 0.05 * s.x[0] * s.x[0]);
        s.t += h;
        if (rec) rec.state(s.t, s.x, s.F);
      }
    };
    return s;
  }

  let spare = null;
  function gauss() {
    if (spare !== null) { const v = spare; spare = null; return v; }
    const u = Math.max(1e-12, Math.random()), v = Math.random(), r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v); return r * Math.cos(2 * Math.PI * v);
  }

  const lqrCtrl = (K) => (x) => -(K[0] * x[0] + K[1] * x[1] + K[2] * x[2] + K[3] * x[3]);

  // Headless trial for the stability map: start tilted, kick at 2 s, then check it settled.
  // fell: pole went past 40 deg. ring: still swinging more than 1.5 deg in the last 1.5 s (a limit cycle or slow divergence).
  function trial(rate, lat, gains, dur = 6.5) {
    const K = GAINS[gains].K;
    const s = makeLoop({ rate, latency: () => lat, ctrl: lqrCtrl(K), umax: 30, dtp: 1e-3, x0: [0, 0, 0.12, 0], pipelined: true });
    s.advance(2, null); if (!s.fell) s.nudge(-0.8);
    let amp = 0;
    if (!s.fell) { s.advance(dur - 3.5, null); const t1 = s.t; while (!s.fell && s.t < t1 + 1.5) { s.advance(0.01, null); amp = Math.max(amp, Math.abs(s.x[2])); } }
    return { fell: s.fell, ring: !s.fell && amp > 0.026, cost: s.cost / dur };
  }

  const api = { CP, GAINS, accel, makeLoop, lqrCtrl, trial, gauss };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Sim = api;
})(typeof self !== 'undefined' ? self : this);
