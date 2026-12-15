// Multi-rate navigation stack: global A* planner, sampling local planner (DWA-style), wheel-velocity PI loops,
// all scheduled on simulated threads whose compute time is the real measured JS time x a factor.
(function (root) {
  const WM = 22, HM = 12, RES = 0.2, GX = Math.round(WM / RES), GY = Math.round(HM / RES);
  const RR = 0.3, WB = 0.5, WR = 0.1, VMAX = 1.4, OMAX = 2.2;
  const SHELVES = [
    [3, 2.0, 9.4, 2.9], [12.6, 2.0, 19, 2.9], [3, 9.1, 9.4, 10.0], [12.6, 9.1, 19, 10.0],
    [4.6, 4.9, 8.4, 7.1], [13.6, 4.9, 17.4, 7.1],
  ];
  const GOALS = [[1.3, 6.0], [20.7, 6.0]];
  const PERSON = { x: 11, y0: 3.4, y1: 8.7, v: 1.3, r: 0.3 };
  const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

  // ---------- static map: occupancy, distance field, inflated grid ----------
  const occ = new Uint8Array(GX * GY);
  for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
    const x = (i + 0.5) * RES, y = (j + 0.5) * RES;
    let o = i === 0 || j === 0 || i === GX - 1 || j === GY - 1;
    for (const r of SHELVES) if (x > r[0] && x < r[2] && y > r[1] && y < r[3]) o = true;
    occ[j * GX + i] = o ? 1 : 0;
  }
  // exact-ish Euclidean distance (m) to nearest occupied cell: brute force over occupied boundary cells, done once
  const dist = new Float32Array(GX * GY);
  (function () {
    const occList = [];
    for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) if (occ[j * GX + i]) {
      let edge = false; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < GX && b < GY && !occ[b * GX + a]) edge = true; }
      if (edge) occList.push(i, j);
    }
    for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
      if (occ[j * GX + i]) { dist[j * GX + i] = 0; continue; }
      let best = 1e9; for (let k = 0; k < occList.length; k += 2) { const di = occList[k] - i, dj = occList[k + 1] - j; const d = di * di + dj * dj; if (d < best) best = d; }
      dist[j * GX + i] = Math.max(0, Math.sqrt(best) * RES - RES * 0.5);
    }
  })();
  function clearance(x, y) {
    const i = Math.floor(x / RES), j = Math.floor(y / RES);
    if (i < 0 || j < 0 || i >= GX || j >= GY) return 0;
    return dist[j * GX + i];
  }
  const INFL = RR + 0.15;
  const free = (i, j) => i >= 0 && j >= 0 && i < GX && j < GY && dist[j * GX + i] > INFL;

  // ---------- A* ----------
  function astar(sx, sy, gx, gy) {
    const snap = (x, y) => { let i = Math.floor(x / RES), j = Math.floor(y / RES); if (free(i, j)) return [i, j];
      for (let r = 1; r < 8; r++) for (let a = -r; a <= r; a++) for (const [p, q] of [[i + a, j - r], [i + a, j + r], [i - r, j + a], [i + r, j + a]]) if (free(p, q)) return [p, q];
      return [i, j]; };
    const [si, sj] = snap(sx, sy), [ti, tj] = snap(gx, gy);
    const N = GX * GY, g = new Float32Array(N).fill(Infinity), par = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const heap = []; const push = (f, k) => { heap.push([f, k]); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return top; };
    const h = (i, j) => Math.hypot(i - ti, j - tj);
    const s = sj * GX + si, t = tj * GX + ti; g[s] = 0; push(h(si, sj), s);
    let expanded = 0;
    while (heap.length) {
      const [, k] = pop(); if (closed[k]) continue; closed[k] = 1; expanded++;
      if (k === t) break;
      const i = k % GX, j = (k / GX) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue; const a = i + di, b = j + dj; if (!free(a, b)) continue;
        if (di && dj && (!free(i + di, j) || !free(i, j + dj))) continue;
        const nk = b * GX + a, ng = g[k] + (di && dj ? Math.SQRT2 : 1) + 0.6 / (dist[nk] + 0.2);
        if (ng < g[nk]) { g[nk] = ng; par[nk] = k; push(ng + h(a, b), nk); }
      }
    }
    if (par[t] < 0 && t !== s) return { path: [], expanded };
    const cells = []; for (let k = t; k >= 0; k = k === s ? -1 : par[k]) cells.push(k);
    cells.reverse();
    const pts = cells.map((k) => [((k % GX) + 0.5) * RES, (((k / GX) | 0) + 0.5) * RES]);
    // line-of-sight shortcut
    const los = (p, q) => { const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (RES * 0.5)); for (let m = 0; m <= n; m++) { const x = p[0] + ((q[0] - p[0]) * m) / n, y = p[1] + ((q[1] - p[1]) * m) / n; if (clearance(x, y) < INFL + 0.1) return false; } return true; };
    const out = [pts[0]]; let a = 0;
    while (a < pts.length - 1) { let b = pts.length - 1; while (b > a + 1 && !los(pts[a], pts[b])) b--; out.push(pts[b]); a = b; }
    out[out.length - 1] = [gx, gy];
    return { path: out, expanded };
  }

  // densify polyline into 0.1 m points for carrot lookup
  function densify(path) { const d = []; for (let k = 0; k < path.length - 1; k++) { const [x0, y0] = path[k], [x1, y1] = path[k + 1]; const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.1)); for (let m = 0; m < n; m++) d.push([x0 + ((x1 - x0) * m) / n, y0 + ((y1 - y0) * m) / n]); } if (path.length) d.push(path[path.length - 1]); return d; }

  function personPos(t) { const span = PERSON.y1 - PERSON.y0, per = (2 * span) / PERSON.v; let ph = (t % per) / per; const y = ph < 0.5 ? PERSON.y0 + 2 * ph * span : PERSON.y1 - (2 * ph - 1) * span; return { x: PERSON.x, y, vy: ph < 0.5 ? PERSON.v : -PERSON.v }; }

  function makeNav(cfg) {
    const S = {
      cfg, t: 0, pose: [1.3, 6.0, 0], wl: 0, wr: 0, tauL: 0, tauR: 0, iL: 0, iR: 0, wRef: [0, 0], cmd: [0, 0],
      goal: 1, path: [], dense: [], carrot: null, cands: [], best: null, seenPerson: null,
      lanes: { global: { next: 0 }, local: { next: 0 }, wheel: { next: 0 } }, busy: { main: 0, planner: 0, local: 0, mcu: 0 },
      pending: [], events: [], trail: [], bumps: 0, inContact: false, contactFlash: 0, legs: [], legStart: 0, minClear: 9, goalsReached: 0, stalls: 0,
      planMs: 0, localMs: 0, replanNow: true,
    };
    const thread = (lane) => (lane === 'wheel' ? 'mcu' : S.cfg.blocking ? 'main' : lane === 'global' ? 'planner' : 'local');
    S.reset = () => { Object.assign(S, { t: 0, pose: [1.3, 6.0, 0], wl: 0, wr: 0, tauL: 0, tauR: 0, iL: 0, iR: 0, wRef: [0, 0], cmd: [0, 0], goal: 1, path: [], dense: [], carrot: null, cands: [], best: null, seenPerson: null, pending: [], events: [], trail: [], bumps: 0, inContact: false, legs: [], legStart: 0, minClear: 9, goalsReached: 0, stalls: 0, replanNow: true }); for (const k in S.lanes) S.lanes[k].next = 0; for (const k in S.busy) S.busy[k] = 0; };

    function runGlobal() {
      const t0 = now(); const g = GOALS[S.goal]; const r = astar(S.pose[0], S.pose[1], g[0], g[1]); const ms = now() - t0;
      return { ms, apply: () => { S.path = r.path; S.dense = densify(r.path); } };
    }
    function runLocal() {
      const t0 = now();
      const [px, py, pth] = S.pose; const per = personPos(S.t); const seen = { x: per.x, y: per.y, vy: per.vy, t: S.t };
      let carrot = null;
      if (S.dense.length) { let bi = 0, bd = 1e9; for (let k = 0; k < S.dense.length; k++) { const d = Math.hypot(S.dense[k][0] - px, S.dense[k][1] - py); if (d < bd) { bd = d; bi = k; } } carrot = S.dense[Math.min(S.dense.length - 1, bi + 18)]; }
      const cands = []; let best = null, fallback = null;
      const vNow = (WR * (S.wl + S.wr)) / 2;
      if (carrot) {
        for (let a = -1; a < 7; a++) for (let b = 0; b < 15; b++) {
          const v = a < 0 ? -0.35 : (VMAX * a) / 6, om = -OMAX + (2 * OMAX * b) / 14;
          let x = px, y = py, th = pth, cost = 0, ok = true, minc = 9, life = 18; const pts = [[x, y]];
          for (let k = 1; k <= 18; k++) {
            const dt = 0.1; th += om * dt; x += v * Math.cos(th) * dt; y += v * Math.sin(th) * dt;
            const cs = clearance(x, y) - RR; if (cs < 0.02) { ok = false; life = k; break; }
            const tp = (k * dt); const qy = seen.y + seen.vy * tp; // constant-velocity prediction from what was perceived
            const cp = Math.hypot(x - PERSON.x, y - Math.max(PERSON.y0, Math.min(PERSON.y1, qy))) - RR - PERSON.r;
            if (cp < 0.12) { ok = false; life = k; break; }
            const c = Math.min(cs, cp); if (c < minc) minc = c;
            if (k % 3 === 0) pts.push([x, y]);
          }
          if (!ok) { const c = { pts, ok, life, v, om }; cands.push(c); if (!fallback || life > fallback.life) fallback = c; continue; }
          const dg = Math.hypot(carrot[0] - x, carrot[1] - y);
          const hd = Math.atan2(carrot[1] - py, carrot[0] - px) - th; const he = Math.abs(Math.atan2(Math.sin(hd), Math.cos(hd)));
          cost = 2.0 * dg + 0.6 * he + 1.2 * Math.max(0, 0.6 - minc) ** 2 * 10 - 0.6 * v + (v < 0 ? 1.5 : 0) + 0.15 * Math.abs(om) + 0.4 * Math.abs(v - vNow);
          const c = { pts, ok, cost, v, om }; cands.push(c); if (!best || cost < best.cost) best = c;
        }
      }
      if (!best && fallback) best = fallback;
      const ms = now() - t0;
      return { ms, apply: () => { S.cands = cands; S.best = best; S.carrot = carrot; S.seenPerson = seen; S.cmd = best ? [best.v, best.om] : [0, 0.6]; S.wRef = [(S.cmd[0] - (S.cmd[1] * WB) / 2) / WR, (S.cmd[0] + (S.cmd[1] * WB) / 2) / WR]; } };
    }
    // wheel motor: J dw/dt = tau - c w; discrete PI at the wheel-loop rate
    const J = 0.02, CF = 0.01, KP = 1.0, KI = 6.0, TMAX = 2.5;
    function runWheel(T) {
      const eL = S.wRef[0] - S.wl, eR = S.wRef[1] - S.wr;
      S.iL = Math.max(-0.5, Math.min(0.5, S.iL + eL * T)); S.iR = Math.max(-0.5, Math.min(0.5, S.iR + eR * T));
      const tl = Math.max(-TMAX, Math.min(TMAX, KP * eL + KI * S.iL)), tr = Math.max(-TMAX, Math.min(TMAX, KP * eR + KI * S.iR));
      return { ms: 0.002, apply: () => { S.tauL = tl; S.tauR = tr; } };
    }

    S.advance = (dur) => {
      const end = S.t + dur, h = 1e-3;
      while (S.t < end - 1e-9) {
        const c = S.cfg;
        // schedule layers
        for (const lane of ['wheel', 'local', 'global']) {
          const L = S.lanes[lane], rate = c.rates[lane], T = 1 / rate, th = thread(lane);
          const due = lane === 'global' && S.replanNow ? S.t : L.next;
          if (S.t + 1e-9 < due) continue;
          if (S.busy[th] > S.t + 1e-9) { if (lane !== 'wheel' && !L.waiting) { L.waiting = S.t; } continue; }
          const late = L.waiting ? S.t - L.waiting : 0; L.waiting = 0;
          if (lane === 'global') S.replanNow = false;
          const r = lane === 'global' ? runGlobal() : lane === 'local' ? runLocal() : runWheel(T);
          const factor = lane === 'global' ? c.planCost : lane === 'local' ? c.localCost : 1;
          const dur2 = lane === 'wheel' ? 2e-5 : (r.ms / 1000) * factor;
          if (lane === 'global') S.planMs = r.ms; if (lane === 'local') S.localMs = r.ms;
          S.busy[th] = S.t + dur2;
          S.pending.push({ at: S.t + dur2, apply: r.apply });
          if (lane !== 'wheel' || rate <= 200) S.events.push({ lane, t0: S.t, dur: dur2, late, T });
          if (late > T * 0.5 && lane === 'local') S.stalls++;
          let nx = L.next + T; while (nx <= S.t + 1e-9) nx += T; L.next = nx;
        }
        if (S.pending.length) { S.pending.sort((a, b) => a.at - b.at); while (S.pending.length && S.pending[0].at <= S.t + 1e-9) S.pending.shift().apply(); }
        // physics
        S.wl += (h * (S.tauL - CF * S.wl)) / J; S.wr += (h * (S.tauR - CF * S.wr)) / J;
        const v = (WR * (S.wl + S.wr)) / 2, om = (WR * (S.wr - S.wl)) / WB;
        const p = S.pose; p[2] += om * h; p[0] += v * Math.cos(p[2]) * h; p[1] += v * Math.sin(p[2]) * h;
        // collisions: push the robot out and count each new contact
        let contact = false;
        const cs = clearance(p[0], p[1]);
        if (cs < RR) { contact = true; const e = 0.02; const gx = clearance(p[0] + e, p[1]) - clearance(p[0] - e, p[1]), gy = clearance(p[0], p[1] + e) - clearance(p[0], p[1] - e); const n = Math.hypot(gx, gy) || 1; p[0] += ((RR - cs) * gx) / n; p[1] += ((RR - cs) * gy) / n; }
        const per = personPos(S.t); const dpx = p[0] - per.x, dpy = p[1] - per.y, dp = Math.hypot(dpx, dpy);
        S.minClear = Math.min(S.minClear, dp - RR - PERSON.r);
        if (dp < RR + PERSON.r) { contact = true; const k = (RR + PERSON.r - dp) / (dp || 1); p[0] += dpx * k; p[1] += dpy * k; }
        if (contact && !S.inContact) { S.bumps++; S.contactFlash = 0.6; }
        S.inContact = contact; if (S.contactFlash > 0) S.contactFlash -= h;
        // goal reached
        const g = GOALS[S.goal];
        if (Math.hypot(p[0] - g[0], p[1] - g[1]) < 0.45) { S.goalsReached++; S.legs.push(S.t - S.legStart); S.legStart = S.t; S.goal = 1 - S.goal; S.replanNow = true; S.path = []; S.dense = []; }
        if (((S.t * 1000) | 0) % 50 === 0) { S.trail.push([p[0], p[1], S.t]); if (S.trail.length > 400) S.trail.shift(); }
        S.t += h;
      }
      const cut = S.t - 4; while (S.events.length && S.events[0].t0 < cut) S.events.shift();
    };
    return S;
  }

  const api = { WM, HM, RES, GX, GY, RR, SHELVES, GOALS, PERSON, personPos, clearance, astar, makeNav, occ, dist };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Nav = api;
})(typeof self !== 'undefined' ? self : this);
