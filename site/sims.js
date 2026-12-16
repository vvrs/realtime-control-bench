// Hero, anatomy of a tick, phase/Nyquist, stability map, live solver in the loop.
{
  const { C, alpha, canvas, animate, $, radio, onRadio, fmtS, fmtHz, fmtT, logSlider, logSliderInv, drawCartPole, drawTape, recorder, logMap, lin, RM } = UI;
  const G = Sim.GAINS;
  const deg = (r) => (r * 180) / Math.PI;
  const kx = (K, x) => -(K[0] * x[0] + K[1] * x[1] + K[2] * x[2] + K[3] * x[3]);
  const latFrom = (v, max) => max * (v / 1000) ** 2;
  const latTo = (s, max) => 1000 * Math.sqrt(s / max);

  // Ornstein-Uhlenbeck "wind" on the pole, angular acceleration in rad/s^2
  function wind(sigma, tc) { let w = 0; return (t, h) => { w += (-w / tc) * h + sigma * Math.sqrt((2 * h) / tc) * Sim.gauss(); return w; }; }

  // ================= HERO =================
  const H = { gains: 'medium', rate: 50, lat: 0.005, jit: 0, paused: RM, resetAt: -1 };
  const hRec = recorder(G.medium.K, 3.2);
  const hLoop = Sim.makeLoop({
    rate: H.rate, umax: 20, dtp: 5e-4, x0: [0, 0, 0.08, 0], dist: wind(0.9, 0.35), track: 1.6,
    latency: () => H.lat + H.jit * Math.random(),
    ctrl: (x) => kx(G[H.gains].K, x),
  });
  const hCv = canvas($('heroCv'), (ctx, w, h) => {
    const tk = hRec.ticks.length ? hRec.ticks[hRec.ticks.length - 1] : null;
    drawCartPole(ctx, w, h, hLoop.x, { ghost: tk && tk.x && !hLoop.fell ? [tk.x[0], tk.x[2]] : null, F: hLoop.F, fell: hLoop.fell, umax: 20, track: 1.6 });
  });
  const hTo = {}; const hTape = canvas($('heroTape'), (ctx, w, h) => drawTape(ctx, w, h, hRec, hLoop.t, Math.min(3, Math.max(1.2, 6 / H.rate)), hTo));
  const hUi = () => {
    $('hRateO').textContent = fmtHz(H.rate) + ' · T = ' + fmtS(1 / H.rate);
    $('hLatO').textContent = fmtS(H.lat);
    $('hJitO').textContent = H.jit ? '+ ' + fmtS(H.jit) : 'none';
    const tau = 0.5 / H.rate + H.lat + H.jit / 2;
    $('hTau').textContent = fmtS(tau);
    $('hDm').textContent = fmtS(G[H.gains].dm);
    $('hTau').style.color = tau > G[H.gains].dm ? C.red : tau > 0.6 * G[H.gains].dm ? C.amber : '';
  };
  const setRate = (r) => { H.rate = r; hLoop.setRate(r); };
  $('hRate').value = logSliderInv(50, 2, 1000); $('hLat').value = latTo(0.005, 0.15);
  $('hRate').addEventListener('input', (e) => { setRate(logSlider(+e.target.value, 2, 1000)); hUi(); });
  $('hLat').addEventListener('input', (e) => { H.lat = latFrom(+e.target.value, 0.15); hUi(); });
  $('hJit').addEventListener('input', (e) => { H.jit = latFrom(+e.target.value, 0.04); hUi(); });
  onRadio('hGain', (v) => { H.gains = v; hRec.K = G[v].K; hUi(); });
  $('hNudge').addEventListener('click', () => { if (hLoop.fell) return; hLoop.nudge(hLoop.x[2] > 0 ? 1.1 : -1.1); if (H.paused) togglePause(); });
  const hReset = () => { hLoop.reset([0, 0, 0.08, 0]); hRec.clear(); hLoop.misses = 0; hLoop.ticks = 0; };
  $('hReset').addEventListener('click', () => { hReset(); hCv.render(); hTape.render(); });
  const togglePause = () => { H.paused = !H.paused; $('hPause').textContent = H.paused ? 'Play' : 'Pause'; };
  $('hPause').textContent = H.paused ? 'Play' : 'Pause';
  $('hPause').addEventListener('click', togglePause);
  hUi();
  // pre-roll so the tape has history even before the first frame
  hLoop.advance(1.5, hRec);
  let hStatT = 0;
  animate($('heroCv'), (dt) => {
    if (!H.paused) {
      hLoop.advance(dt, hRec); hRec.prune(hLoop.t);
      if (hLoop.fell && hLoop.t - hLoop.fellAt > 1.8) hReset();
    }
    hCv.render(); hTape.render();
    hStatT += dt; if (hStatT > 0.2) {
      hStatT = 0;
      const st = $('hStatus');
      st.textContent = hLoop.fell ? 'Dropped. Resetting…' : 'Balancing';
      st.className = 'status' + (hLoop.fell ? ' bad' : '');
      const recent = hRec.st.filter((s) => s[0] > hLoop.t - 2);
      const rms = recent.length ? Math.sqrt(recent.reduce((a, s) => a + s[2] * s[2], 0) / recent.length) : 0;
      $('hRms').textContent = hLoop.fell ? '—' : deg(rms).toFixed(2) + '°';
      $('hMiss').textContent = hLoop.misses + ' / ' + hLoop.ticks;
    }
  });

  // ================= ANATOMY OF A TICK =================
  const T2 = { rate: 20, lat: 0.02, speed: RM ? 0 : 0.15, shift: true };
  const tRec = recorder(G.medium.K, 6);
  const tLoop = Sim.makeLoop({ rate: T2.rate, umax: 20, dtp: 5e-4, x0: [0, 0, 0.03, 0], dist: wind(2.2, 0.25), latency: () => T2.lat, ctrl: (x) => kx(G.medium.K, x) });
  let uScale = 6;
  const tCv = canvas($('tickCv'), (ctx, w, h) => {
    const T = 1 / T2.rate, win = Math.min(3, Math.max(0.25, 4.5 * T + T2.lat)), now = tLoop.t;
    const padL = 12, padR = 12, x0 = padL, x1 = w - padR;
    const X = (t) => x1 - ((now - t) / win) * (x1 - x0);
    const A0 = 30, A1 = h * 0.42, B0 = h * 0.47, B1 = h * 0.56, U0 = h * 0.62, U1 = h - 12;

    const vis = tRec.st.filter((s) => X(s[0]) >= x0 - 2);
    let amax = 0.02; for (const s of vis) amax = Math.max(amax, Math.abs(s[2]));
    let um = 1; for (const s of vis) um = Math.max(um, Math.abs(s[3]), Math.abs(s[4]));
    uScale += (um - uScale) * 0.08;
    const am = (A0 + A1) / 2, as = (A1 - A0) / 2 / (amax * 1.15);
    const um0 = (U0 + U1) / 2, us = (U1 - U0) / 2 / (uScale * 1.1);
    // sample lines
    for (const tk of tRec.ticks) { const x = X(tk.t); if (x < x0) continue; ctx.strokeStyle = alpha(C.blue, 0.22); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, A0 - 4); ctx.lineTo(x, U1); ctx.stroke(); }
    // angle curve
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.beginPath(); vis.forEach((s, i) => { const x = X(s[0]), y = am - s[2] * as; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke();
    for (const tk of tRec.ticks) { if (!tk.x) continue; const x = X(tk.t); if (x < x0) continue; ctx.fillStyle = C.blue; ctx.beginPath(); ctx.arc(x, am - tk.x[2] * as, 4.5, 0, 7); ctx.fill(); }
    // compute blocks with arrows down to the command lane
    for (const tk of tRec.ticks) {
      const xa = X(tk.t), xb = X(tk.t + tk.c); if (xb < x0) continue;
      ctx.fillStyle = C.amber; ctx.fillRect(Math.max(x0, xa), B0, Math.max(2, xb - Math.max(x0, xa)), B1 - B0);
      if (xb <= x1) { ctx.strokeStyle = alpha(C.amber, 0.9); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(xb, B1); ctx.lineTo(xb, U0 + 2); ctx.stroke(); ctx.fillStyle = C.amber; ctx.beginPath(); ctx.moveTo(xb, U0 + 6); ctx.lineTo(xb - 4, U0 - 1); ctx.lineTo(xb + 4, U0 - 1); ctx.fill(); }
    }
    // zero line, ideal (dashed), shifted ideal, staircase
    ctx.strokeStyle = alpha(C.mut, 0.4); ctx.setLineDash([2, 4]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, um0); ctx.lineTo(x1, um0); ctx.stroke();
    ctx.setLineDash([6, 5]); ctx.strokeStyle = alpha(C.mut, 0.9); ctx.lineWidth = 1.8; ctx.beginPath(); vis.forEach((s, i) => { const x = X(s[0]), y = um0 - s[4] * us; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke();
    if (T2.shift) { const tau = T / 2 + T2.lat; ctx.strokeStyle = C.amber; ctx.lineWidth = 2.2; ctx.beginPath(); let f = true; for (const s of vis) { const x = X(s[0] + tau); if (x > x1) break; const y = um0 - s[4] * us; f ? ctx.moveTo(x, y) : ctx.lineTo(x, y); f = false; } ctx.stroke(); }
    ctx.setLineDash([]);
    ctx.strokeStyle = C.blue; ctx.lineWidth = 3; ctx.beginPath(); let py = null;
    vis.forEach((s, i) => { const x = X(s[0]), y = um0 - s[3] * us; if (!i) ctx.moveTo(x, y); else { ctx.lineTo(x, py); ctx.lineTo(x, y); } py = y; }); ctx.stroke();
    // annotate one full period: bracket T between the two most recent complete samples, and c over its block
    const tks = tRec.ticks.filter((tk) => X(tk.t) > x0 + 40 && X(tk.t + T) < x1 - 10);
    if (tks.length >= 2) {
      const tk = tks[tks.length - 2], xa = X(tk.t), xb = X(tk.t + T), y = A1 + 6;
      ctx.strokeStyle = C.ink; ctx.fillStyle = C.ink; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(xa, y - 4); ctx.lineTo(xa, y); ctx.lineTo(xb, y); ctx.lineTo(xb, y - 4); ctx.stroke();
      ctx.font = 'italic 500 14px Newsreader, serif'; ctx.textAlign = 'center'; ctx.fillText('T = ' + fmtS(T), (xa + xb) / 2, y + 16); ctx.textAlign = 'left';
      const xc = X(tk.t + tk.c); if (tk.c > 0 && xc - xa > 22) { ctx.fillStyle = C.bg; ctx.font = 'italic 500 13px Newsreader, serif'; ctx.textAlign = 'center'; ctx.fillText('c', (xa + xc) / 2, (B0 + B1) / 2 + 5); ctx.textAlign = 'left'; }
    }
    // lane labels on a soft pill so blocks never hide them
    ctx.font = '600 13px Roboto, sans-serif'; ctx.textBaseline = 'alphabetic';
    for (const [lab, y] of [['the world: pole angle, with each snapshot', 18], ['thinking', B0 - 5], ['push on the cart', U0 - 8]]) { const tw = ctx.measureText(lab).width; ctx.fillStyle = alpha(C.soft, 0.92); ctx.fillRect(x0 - 2, y - 13, tw + 10, 18); ctx.fillStyle = C.mut; ctx.fillText(lab, x0 + 3, y); }
    // in-place legend for the command lane
    ctx.font = '12.5px Roboto, sans-serif'; ctx.textAlign = 'right';
    ctx.fillStyle = C.blue; ctx.fillText('held command', x1, U0 + 12);
    ctx.fillStyle = C.mut; ctx.fillText('ideal, instant controller', x1, U0 + 28);
    if (T2.shift) { ctx.fillStyle = C.amber; ctx.fillText('ideal, delayed by T/2 + c', x1, U0 + 44); }
    ctx.textAlign = 'left';
  });
  const tUi = () => {
    const T = 1 / T2.rate, tau = T / 2 + T2.lat;
    $('tRateO').textContent = fmtHz(T2.rate) + ' · T = ' + fmtS(T);
    $('tLatO').textContent = fmtS(T2.lat);
    $('tTau').textContent = fmtS(tau);
    $('tWc').textContent = G.medium.wc + ' rad/s';
    const phi = deg(G.medium.wc * tau);
    $('tPhi').textContent = phi.toFixed(0) + '°'; $('tPhi').style.color = phi > G.medium.pm ? C.red : '';
    $('tPm').textContent = G.medium.pm.toFixed(0) + '°';
  };
  $('tRate').value = logSliderInv(20, 4, 250); $('tLat').value = latTo(0.02, 0.08);
  $('tRate').addEventListener('input', (e) => { T2.rate = logSlider(+e.target.value, 4, 250); tLoop.setRate(T2.rate); tUi(); });
  $('tLat').addEventListener('input', (e) => { T2.lat = latFrom(+e.target.value, 0.08); tUi(); });
  $('tShift').addEventListener('change', (e) => { T2.shift = e.target.checked; tCv.render(); });
  let tSpeedSlow = true;
  const tBtn = () => { $('tSlow').textContent = tSpeedSlow ? 'Real time' : 'Slow motion'; $('tPause').textContent = T2.speed ? 'Pause' : 'Play'; };
  $('tSlow').addEventListener('click', () => { tSpeedSlow = !tSpeedSlow; if (T2.speed) T2.speed = tSpeedSlow ? 0.15 : 1; tBtn(); });
  $('tPause').addEventListener('click', () => { T2.speed = T2.speed ? 0 : tSpeedSlow ? 0.15 : 1; tBtn(); });
  tBtn(); tUi();
  tLoop.advance(3, tRec);
  animate($('tickCv'), (dt) => {
    if (T2.speed) { tLoop.advance(dt * T2.speed, tRec); tRec.prune(tLoop.t); if (tLoop.fell) { tLoop.reset([0, 0, 0.03, 0]); tRec.clear(); } }
    tCv.render();
  });

  // ================= PHASE: phasor + Nyquist =================
  // continuous linearized cart-pole (same as the Python design)
  const cp = Sim.CP, tot = cp.mc + cp.mp, den = cp.l * (4 / 3 - cp.mp / tot);
  const Ac = [[0, 1, 0, 0], [0, 0, (-cp.mp * cp.l * (cp.g / den)) / tot, 0], [0, 0, 0, 1], [0, 0, cp.g / den, 0]];
  const b3 = -1 / (tot * den), Bc = [0, 1 / tot - (cp.mp * cp.l * b3) / tot, 0, b3];
  function Ljw(K, w) { // K (jwI - A)^-1 B via complex Gaussian elimination
    const n = 4, re = [], im = [];
    for (let i = 0; i < n; i++) { re.push(Ac[i].map((v) => -v).concat([Bc[i]])); im.push([0, 0, 0, 0, 0]); im[i][i] = w; }
    for (let c = 0; c < n; c++) {
      let p = c, best = 0; for (let r = c; r < n; r++) { const m = Math.hypot(re[r][c], im[r][c]); if (m > best) { best = m; p = r; } }
      [re[c], re[p]] = [re[p], re[c]]; [im[c], im[p]] = [im[p], im[c]];
      const pr = re[c][c], pi = im[c][c], d = pr * pr + pi * pi;
      for (let r = 0; r < n; r++) { if (r === c) continue; const fr = (re[r][c] * pr + im[r][c] * pi) / d, fi = (im[r][c] * pr - re[r][c] * pi) / d;
        for (let k = c; k <= n; k++) { const ar = re[c][k], ai = im[c][k]; re[r][k] -= fr * ar - fi * ai; im[r][k] -= fr * ai + fi * ar; } }
    }
    let Lr = 0, Li = 0;
    for (let i = 0; i < n; i++) { const pr = re[i][i], pi = im[i][i], d = pr * pr + pi * pi, zr = (re[i][n] * pr + im[i][n] * pi) / d, zi = (im[i][n] * pr - re[i][n] * pi) / d; Lr += K[i] * zr; Li += K[i] * zi; }
    return [Lr, Li];
  }
  const NYQ = {};
  for (const g in G) { const pts = []; for (let k = 0; k <= 900; k++) { const w = 10 ** (-1.2 + (k / 900) * 3.9); pts.push([w, ...Ljw(G[g].K, w)]); } NYQ[g] = pts; }
  const P = { tau: 0.02, shown: 0.02, gains: 'medium', ph: 0 };
  const phCv = canvas($('phCv'), (ctx, w, h) => {
    const R = Math.min(h * 0.36, w * 0.2), cx = R + 18, cy = h / 2;
    const phi = G[P.gains].wc * P.shown, a = P.ph;
    ctx.strokeStyle = alpha(C.mut, 0.45); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - R - 8, cy); ctx.lineTo(w - 8, cy); ctx.stroke();
    // waves, time flowing right = older
    const wx0 = cx + R + 30, span = w - 12 - wx0, cyc = 1.6;
    const wave = (off, col, lw) => { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); for (let i = 0; i <= 200; i++) { const x = wx0 + (i / 200) * span, ang = a - off - (i / 200) * cyc * 2 * Math.PI; const y = cy - R * Math.sin(ang); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke(); };
    wave(0, C.blue, 2.5); wave(phi, C.amber, 2.5);
    const tip = (ang) => [cx + R * Math.cos(ang), cy - R * Math.sin(ang)];
    const [bx, by] = tip(a), [ax, ay] = tip(a - phi);
    ctx.setLineDash([3, 4]); ctx.lineWidth = 1; ctx.strokeStyle = alpha(C.blue, 0.6); ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(wx0, by); ctx.stroke(); ctx.strokeStyle = alpha(C.amber, 0.8); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(wx0, ay); ctx.stroke(); ctx.setLineDash([]);
    // arc of the lag
    ctx.strokeStyle = C.amber; ctx.lineWidth = 6; ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(cx, cy, R * 0.42, -a, -a + phi, false); ctx.stroke(); ctx.globalAlpha = 1;
    const vec = (x, y, col) => { ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill(); };
    vec(ax, ay, C.amber); vec(bx, by, C.blue);
    ctx.fillStyle = C.ink; ctx.font = 'italic 500 15px Newsreader, serif';
    ctx.textAlign = 'center'; ctx.fillText('ωτ = ' + deg(phi).toFixed(0) + '°', cx, cy + R + 22); ctx.textAlign = 'left';
    ctx.font = '12.5px Roboto, sans-serif'; ctx.fillStyle = C.blue; ctx.fillText('signal', wx0 + 4, 16); ctx.fillStyle = C.amber; ctx.fillText('same signal, ' + fmtS(P.shown) + ' later', wx0 + 56, 16);
    ctx.fillStyle = C.mut; ctx.fillText('at ω = ' + G[P.gains].wc + ' rad/s, slowed down', 4, h - 8); ctx.textAlign = 'right'; ctx.fillText('now ←   → further in the past', w - 12, h - 8); ctx.textAlign = 'left';
  });
  const nyCv = canvas($('nyCv'), (ctx, w, h) => {
    const xr = [-2.7, 1.3], s = Math.min((w - 20) / (xr[1] - xr[0]), (h - 20) / 3.4), ox = 10 - xr[0] * s, oy = h / 2;
    const X = (v) => ox + v * s, Y = (v) => oy - v * s;
    ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, oy); ctx.lineTo(w, oy); ctx.moveTo(X(0), 0); ctx.lineTo(X(0), h); ctx.stroke();
    ctx.setLineDash([4, 5]); ctx.strokeStyle = C.mut; ctx.beginPath(); ctx.arc(X(0), Y(0), s, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    const tau = P.shown, pts = NYQ[P.gains];
    const rot = (p) => { const c = Math.cos(p[0] * tau), sn = Math.sin(p[0] * tau); return [p[1] * c + p[2] * sn, p[2] * c - p[1] * sn]; };
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
    const draw = (sgn, col, lw) => { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); pts.forEach((p, i) => { const [r, m] = rot(p); const x = X(r), y = Y(sgn * m); const cx = Math.max(-5000, Math.min(5000, x)), cyv = Math.max(-5000, Math.min(5000, y)); i ? ctx.lineTo(cx, cyv) : ctx.moveTo(cx, cyv); }); ctx.stroke(); };
    draw(-1, alpha(C.blue, 0.25), 1.5); draw(1, C.blue, 2.6);
    ctx.restore();
    // crossover point and margin arc
    const g = G[P.gains], pc = rot([g.wc, ...Ljw(g.K, g.wc)]);
    const ang = Math.atan2(pc[1], pc[0]); // radians
    const left = g.pm - deg(g.wc * tau);
    // remaining margin: clockwise from the crossover point to -1 (math angle ang -> -pi, i.e. canvas angle -ang -> pi)
    if (left > 0 && ang < 0) { ctx.strokeStyle = C.amber; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(X(0), Y(0), s, -ang, Math.PI, false); ctx.stroke(); }
    ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(X(pc[0]), Y(pc[1]), 5.5, 0, 7); ctx.fill();
    ctx.fillStyle = C.red; ctx.beginPath(); ctx.arc(X(-1), Y(0), 6.5, 0, 7); ctx.fill();
    ctx.font = 'italic 500 15px Newsreader, serif'; ctx.fillStyle = C.red; ctx.fillText('−1', X(-1) - 22, Y(0) - 10);
    ctx.fillStyle = C.ink; ctx.font = '12.5px Roboto, sans-serif'; ctx.fillText('|L| = 1 at ω_c', X(pc[0]) + 9, Y(pc[1]) + 16);
    ctx.fillStyle = C.mut; ctx.fillText('Re', w - 24, oy - 6); ctx.fillText('Im', X(0) + 6, 14);
  });
  const pUi = () => {
    const g = G[P.gains], left = g.pm - deg(g.wc * P.tau);
    $('pTauO').textContent = fmtS(P.tau);
    $('pLeft').textContent = left.toFixed(0) + '°'; $('pLeft').style.color = left < 0 ? C.red : '';
    $('pMeter').style.width = Math.max(0, Math.min(100, (left / g.pm) * 100)) + '%';
    $('pMeter').style.background = left < 0 ? C.red : left < 20 ? C.amber : C.blue;
    $('pNote').textContent = left > 0 ? `Stable. This controller tolerates up to ${fmtS(g.dm)} of pure delay.` : `Past the delay margin of ${fmtS(g.dm)}: the loop is unstable.`;
  };
  $('pTau').value = latTo(0.02, 0.16);
  $('pTau').addEventListener('input', (e) => { P.tau = latFrom(+e.target.value, 0.16); pUi(); if (RM) { P.shown = P.tau; nyCv.render(); phCv.render(); } });
  onRadio('pGain', (v) => { P.gains = v; pUi(); phCv.render(); nyCv.render(); });
  pUi();
  animate($('phase'), (dt) => {
    if (!RM) P.ph += dt * (2 * Math.PI / 2.6);
    P.shown += (P.tau - P.shown) * Math.min(1, dt * 8);
    phCv.render(); nyCv.render();
  });

  // ================= STABILITY MAP =================
  const NX = 40, NY = 35, FMIN = 2, FMAX = 1000, LMAX = 0.15;
  const fOf = (i) => FMIN * (FMAX / FMIN) ** ((i + 0.5) / NX), lOf = (j) => (LMAX * (j + 0.5)) / NY;
  const maps = {}; let mGain = 'medium', mSel = null, mHover = null;
  function mapState(g) { if (!maps[g]) maps[g] = { res: new Array(NX * NY), done: 0 }; return maps[g]; }
  const pad = { l: 50, r: 12, t: 12, b: 42 };
  const mapCv = canvas($('mapCv'), (ctx, w, h) => {
    const M = mapState(mGain), pw = w - pad.l - pad.r, ph = h - pad.t - pad.b, cw = pw / NX, chh = ph / NY;
    let cmin = Infinity, cmax = 0; for (const r of M.res) if (r && !r.fell && !r.ring) { cmin = Math.min(cmin, r.cost); cmax = Math.max(cmax, r.cost); }
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const r = M.res[j * NX + i]; const x = pad.l + i * cw, y = pad.t + ph - (j + 1) * chh;
      if (!r) { ctx.fillStyle = alpha(C.mut, 0.08); ctx.fillRect(x + 0.5, y + 0.5, cw - 1, chh - 1); continue; }
      if (r.fell) ctx.fillStyle = alpha(C.red, 0.26);
      else if (r.ring) ctx.fillStyle = alpha(C.amber, 0.75);
      else { const t = Math.log(r.cost / cmin) / Math.log(Math.max(cmax / cmin, 1.0001)); ctx.fillStyle = UI.ramp(0.95 - 0.75 * Math.min(1, t)); }
      ctx.fillRect(x + 0.5, y + 0.5, cw - 1, chh - 1);
    }
    const X = (f) => pad.l + logMap(f, FMIN, FMAX, 0, pw), Y = (l) => pad.t + ph - (l / LMAX) * ph;
    // axes
    ctx.fillStyle = C.mut; ctx.font = '12px Roboto, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const f of [2, 5, 10, 20, 50, 100, 200, 500, 1000]) { const x = X(f); ctx.fillRect(x, pad.t + ph, 1, 5); ctx.fillText(f >= 1000 ? '1k' : String(f), x, pad.t + ph + 8); }
    ctx.fillText('control rate (Hz)', pad.l + pw / 2, h - 16);
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let l = 0; l <= 0.15; l += 0.025) { const y = Y(l); ctx.fillRect(pad.l - 5, y, 5, 1); ctx.fillText(Math.round(l * 1000) + '', pad.l - 8, y); }
    ctx.save(); ctx.translate(13, pad.t + ph / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillText('latency, snapshot to force (ms)', 0, 0); ctx.restore();
    // rule-of-thumb lines
    const g = G[mGain], fc = g.wc / (2 * Math.PI);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    for (const [m, lab] of [[10, w < 560 ? '10×' : '10× crossover'], [30, '30×']]) { const x = X(m * fc); if (x < pad.l || x > pad.l + pw) continue; ctx.strokeStyle = alpha(C.ink, 0.55); ctx.lineWidth = 1; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, pad.t + ph); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = C.ink; ctx.font = '12px Roboto, sans-serif'; ctx.fillText(lab, x + 4, pad.t + 14); }
    // theory curve
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2.2; ctx.setLineDash([8, 6]); ctx.beginPath(); let f0 = true;
    for (let k = 0; k <= 300; k++) { const f = FMIN * (FMAX / FMIN) ** (k / 300), c = g.dm - 0.5 / f; if (c < 0) continue; const y = Y(Math.min(LMAX, c)); f0 ? ctx.moveTo(X(f), y) : ctx.lineTo(X(f), y); f0 = false; if (c > LMAX) break; }
    ctx.stroke(); ctx.setLineDash([]);
    { const f = 400, c = g.dm - 0.5 / f; if (c < LMAX) { ctx.fillStyle = C.ink; ctx.font = 'italic 500 14px Newsreader, serif'; ctx.textAlign = 'right'; ctx.fillText('T/2 + c = τ_dm', X(f), Y(c) - 8); ctx.textAlign = 'left'; } }
    const box = (cell, col, lw) => { if (!cell) return; const x = pad.l + cell[0] * cw, y = pad.t + ph - (cell[1] + 1) * chh; ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.strokeRect(x + 1, y + 1, cw - 2, chh - 2); };
    box(mHover, alpha(C.ink, 0.6), 1.5); box(mSel, C.ink, 2.5);
  });
  // replay panel
  const R = { f: 50, l: 0.02, loop: null, rec: null, endAt: 0 };
  function startReplay() {
    R.rec = recorder(G[mGain].K, 3);
    R.loop = Sim.makeLoop({ rate: R.f, latency: () => R.l, ctrl: (x) => kx(G[mGain].K, x), umax: 30, dtp: 5e-4, x0: [0, 0, 0.12, 0], pipelined: true });
    R.kicked = false;
  }
  const mapSim = canvas($('mapSim'), (ctx, w, h) => { if (R.loop) drawCartPole(ctx, w, h, R.loop.x, { F: R.loop.F, fell: R.loop.fell, umax: 30 }); });
  const mTo = {}; const mapTape = canvas($('mapTape'), (ctx, w, h) => { if (R.loop) drawTape(ctx, w, h, R.rec, R.loop.t, Math.min(3, Math.max(1.2, 6 / R.f)), mTo); });
  function pickText() {
    if (!mSel) return; const r = mapState(mGain).res[mSel[1] * NX + mSel[0]];
    $('mPick').textContent = `Replaying ${fmtHz(R.f)} with ${fmtS(R.l)} latency (τ_eff ≈ ${fmtS(0.5 / R.f + R.l)}). ` + (r ? (r.fell ? 'In the sweep this robot dropped the pole.' : r.ring ? 'In the sweep this robot never settled.' : 'In the sweep this robot settled.') : '');
  }
  function pick(i, j) { mSel = [i, j]; R.f = fOf(i); R.l = lOf(j); startReplay(); pickText(); mapCv.render(); }
  const cellAt = (e) => { const r = $('mapCv').getBoundingClientRect(), pw = r.width - pad.l - pad.r, ph = r.height - pad.t - pad.b; const i = Math.floor(((e.clientX - r.left - pad.l) / pw) * NX), j = Math.floor(((r.bottom - pad.b - e.clientY) / ph) * NY); return i >= 0 && j >= 0 && i < NX && j < NY ? [i, j] : null; };
  $('mapCv').addEventListener('pointermove', (e) => { const c = cellAt(e); mHover = c; mapCv.render(); if (!c) return UI.tip.hide(); const r = mapState(mGain).res[c[1] * NX + c[0]]; UI.tip.show(e, [UI.txt(`${fmtHz(fOf(c[0]))}, ${fmtS(lOf(c[1]))} latency`), UI.br(), UI.txt(r ? (r.fell ? 'dropped the pole' : r.ring ? 'never settled' : 'settled') : 'not simulated yet')]); });
  $('mapCv').addEventListener('pointerleave', () => { mHover = null; UI.tip.hide(); mapCv.render(); });
  $('mapCv').addEventListener('click', (e) => { const c = cellAt(e); if (c) pick(c[0], c[1]); });
  onRadio('mGain', (v) => { mGain = v; if (mSel) pick(mSel[0], mSel[1]); mapCv.render(); });
  // fill the map progressively (cheap: about 0.2 ms per robot)
  const order = []; for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) order.push(j * NX + i);
  order.sort((a, b) => ((a * 7919) % 1400) - ((b * 7919) % 1400));
  let mapIdle = 0;
  animate($('map'), (dt) => {
    const M = mapState(mGain);
    if (M.done < NX * NY) {
      const t0 = performance.now();
      while (M.done < NX * NY && performance.now() - t0 < 9) { const k = order[M.done++]; const i = k % NX, j = (k / NX) | 0; M.res[k] = Sim.trial(fOf(i), lOf(j), mGain); }
      if (M.done >= NX * NY) pickText();
      $('mapProg').textContent = M.done < NX * NY ? `Simulating robot ${M.done} of ${NX * NY}…` : `${NX * NY} robots simulated in your browser.`;
      mapCv.render();
    }
    if (!mSel) pick(Math.round(NX * 0.56), 4);
    if (R.loop && !RM) {
      R.loop.advance(dt, R.rec); R.rec.prune(R.loop.t);
      if (!R.kicked && R.loop.t > 2) { R.loop.nudge(-0.8); R.kicked = true; }
      if (R.loop.t > (R.loop.fell ? R.loop.fellAt + 1.5 : 6.5)) startReplay();
      mapSim.render(); mapTape.render();
    } else if (R.loop && RM && !mapIdle) { R.loop.advance(3, R.rec); mapIdle = 1; mapSim.render(); mapTape.render(); }
  });

  // ================= SOLVER IN THE LOOP =================
  const Q = [10, 0, 0, 0, 0, 1, 0, 0, 0, 0, 50, 0, 0, 0, 0, 1];
  const LP = { ctl: 'mpc', rate: 50, N: 20, K: 1024, src: 'live', os: '', paused: RM, data: null, comp: [], its: [], resetCount: 0 };
  const lRec = recorder(null, 3.2);
  let lLoop = null, solver = null, pred = null;
  const quant = (q) => { const u = Math.random() * (q.length - 1), i = Math.floor(u), f = u - i; return q[i] + (q[Math.min(q.length - 1, i + 1)] - q[i]) * f; };
  // Browser timers are too coarse for one solve, so calibrate: repeat until ~30 ms has elapsed.
  function calibrate(fn) { let n = 0; const t0 = performance.now(); let t = t0; while (t - t0 < 30 || n < 3) { fn(); n++; t = performance.now(); if (n > 2e6) break; } return (t - t0) / 1000 / n; }
  function build() {
    const T = 1 / LP.rate, xt = [0.1, 0, 0.1, 0];
    if (LP.ctl === 'mpc') {
      const { A, B } = Ctl.cartpoleLin(Sim.CP, T); const Pt = Ctl.dare(A, B, Q, 0.1); const c = Ctl.condense(A, B, Q, 0.1, Pt, LP.N);
      const m = Ctl.makeMPC(c.H, c.F, c.L, LP.N, 20);
      const probe = Ctl.makeMPC(c.H, c.F, c.L, LP.N, 20); const perIt = calibrate(() => probe.solve(xt, 50, false, 0)) / 50;
      solver = { kind: 'mpc', m, A, B, perIt, run: (x) => { const r = m.solve(x, 6000, true, 1e-3); LP.its.push(r.iters); return { u: r.u0, cost: perIt * Math.max(1, r.iters) }; } };
    } else if (LP.ctl === 'mppi') {
      const N = Math.max(10, Math.min(120, Math.round(0.6 / T)));
      const mk = (seed) => Ctl.makeMPPI({ K: LP.K, N, dt: T, sigma: 4, lam: 1, w: [20, 0.5, 50, 0.5], r: 0.01, umax: 20, p: Sim.CP, seed });
      const m = mk(7), probe = mk(9); const per = calibrate(() => probe.solve(xt, true));
      solver = { kind: 'mppi', m, N, T, per, run: (x) => ({ u: m.solve(x, true), cost: per }) };
    } else {
      const K = G.medium.K; let sink = 0; const per = calibrate(() => { for (let i = 0; i < 1000; i++) sink += kx(K, xt); }) / 1000;
      solver = { kind: 'lqr', per, run: (x) => ({ u: kx(K, x), cost: per + sink * 0 }) };
    }
    LP.comp = []; LP.its = [];
    lLoop = Sim.makeLoop({
      rate: LP.rate, umax: 20, dtp: 5e-4, x0: [0, 0, 0.1, 0], dist: wind(0.7, 0.35), track: 1.6,
      step: (x) => {
        const r = solver.run(x), u = r.u;
        let c;
        if (LP.src === 'live') c = r.cost; else if (LP.src === 'x10') c = r.cost * 10; else if (LP.src === 'x50') c = r.cost * 50;
        else { const run = LP.data && LP.data.runs.find((q) => q.impl + '|' + q.algo === LP.src); c = run ? quant(run.q) / 1e9 : r.cost; }
        if (LP.os) c += quant(LP.data.loops[LP.os].q) / 1e9;
        LP.comp.push(c); if (LP.comp.length > 100) LP.comp.shift();
        pred = { x: x.slice() };
        return { u, c };
      },
    });
    lRec.clear(); $('lStatus').className = 'status';
  }
  function srcOptions() {
    const sel = $('lSrc'), keep = LP.src; sel.textContent = '';
    const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.append(o); };
    add('live', 'This browser (calibrated when you pick a controller)'); add('x10', 'This browser × 10 (about an embedded ARM board)'); add('x50', 'This browser × 50 (about a microcontroller)');
    if (LP.data) {
      const algo = LP.ctl === 'lqr' ? 'lqr' : LP.ctl === 'mpc' ? 'mpc' + LP.N : 'mppi';
      const runs = LP.data.runs.filter((r) => r.algo === algo).sort((a, b) => b.p50 - a.p50);
      for (const r of runs) add(r.impl + '|' + r.algo, `Replay measured ${r.lang} · ${r.name} (median ${fmtT(r.p50)})`);
    }
    sel.value = [...sel.options].some((o) => o.value === keep) ? keep : 'live'; LP.src = sel.value;
  }
  function osOptions() {
    const sel = $('lOs'), loops = LP.data.loops; if (!loops[LP.os]) LP.os = '';
    sel.replaceChildren(new Option('None', ''), ...Object.entries(loops).map(([id, r]) => new Option('Measured loop: ' + r.name, id))); sel.value = LP.os;
  }
  const lCv = canvas($('loopCv'), (ctx, w, h) => { if (lLoop) { const tk = lRec.ticks[lRec.ticks.length - 1]; drawCartPole(ctx, w, h, lLoop.x, { F: lLoop.F, fell: lLoop.fell, umax: 20, track: 1.6, ghost: tk && tk.x && !lLoop.fell ? [tk.x[0], tk.x[2]] : null }); } });
  const lTo = {}; const lTape = canvas($('loopTape'), (ctx, w, h) => { if (lLoop) drawTape(ctx, w, h, lRec, lLoop.t, Math.min(3, Math.max(1.4, 40 / LP.rate)), lTo); });
  const fanS = {};
  const fanCv = canvas($('fanCv'), (ctx, w, h) => {
    if (!solver || !pred || solver.kind === 'lqr') { ctx.fillStyle = C.mut; ctx.font = '13px Roboto, sans-serif'; ctx.fillText('LQR has no prediction: it is a fixed gain on the current state.', 8, h / 2); return; }
    const padL = 64, x0 = padL, x1 = w - 8, y0 = 8, y1 = h - 16, ym = (y0 + y1) / 2;
    // scale to the predicted swing (nominal rollout or MPC prediction), smoothed
    let amp = Math.abs(pred.x[2]);
    if (solver.kind === 'mppi') { const m = solver.m, N = solver.N, T = solver.T; let xd = pred.x[1], th = pred.x[2], thd = pred.x[3]; for (let t = 0; t < N; t++) { const [xa, tha] = Ctl.cartpoleAcc(Sim.CP, xd, th, thd, Math.max(-20, Math.min(20, m.Un[t]))); xd += T * xa; th += T * thd; thd += T * tha; amp = Math.max(amp, Math.abs(th)); } }
    else { const A = solver.A, B = solver.B; let x = pred.x.slice(); for (let k = 0; k < LP.N; k++) { const nx = [0, 0, 0, 0]; for (let i = 0; i < 4; i++) { let a = B[i] * solver.m.u[k]; for (let j = 0; j < 4; j++) a += A[i * 4 + j] * x[j]; nx[i] = a; } x = nx; amp = Math.max(amp, Math.abs(x[2])); } }
    const tgt = Math.max(0.02, amp * 1.6); fanS.a = fanS.a ? fanS.a + (tgt - fanS.a) * (tgt > fanS.a ? 0.3 : 0.05) : tgt; const ys = (y1 - y0) / 2 / fanS.a;
    ctx.fillStyle = C.mut; ctx.font = '12px Roboto, sans-serif'; ctx.textBaseline = 'middle'; ctx.fillText(solver.kind === 'mppi' ? 'rollouts' : 'prediction', 4, ym - 8); ctx.fillText('±' + (fanS.a * 180 / Math.PI).toFixed(1) + '°', 4, ym + 8);
    ctx.strokeStyle = C.line; ctx.beginPath(); ctx.moveTo(x0, ym); ctx.lineTo(x1, ym); ctx.stroke();
    if (solver.kind === 'mppi') {
      const m = solver.m, N = solver.N, T = solver.T, K = m.S.length; let wmax = 0; for (let k = 0; k < K; k++) wmax = Math.max(wmax, m.W[k]);
      const X = (t) => x0 + (t / (N * T)) * (x1 - x0);
      const roll = (k, col, lw) => { let x = pred.x[0], xd = pred.x[1], th = pred.x[2], thd = pred.x[3]; ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(X(0), ym - th * ys); for (let t = 0; t < N; t++) { const u = Math.max(-20, Math.min(20, m.Un[t] + (k >= 0 ? m.E[k * N + t] : 0))); const [xa, tha] = Ctl.cartpoleAcc(Sim.CP, xd, th, thd, u); x += T * xd; xd += T * xa; th += T * thd; thd += T * tha; ctx.lineTo(X((t + 1) * T), Math.max(y0, Math.min(y1, ym - th * ys))); } ctx.stroke(); };
      const step = Math.max(1, Math.floor(K / 48));
      for (let k = 0; k < K; k += step) roll(k, alpha(C.amber, 0.08 + 0.7 * (m.W[k] / (wmax || 1))), 1.2);
      roll(-1, C.blue, 2.6);
      ctx.fillStyle = C.mut; ctx.textAlign = 'right'; ctx.fillText(`${K} samples × ${N} steps; ${Math.ceil(K / step)} drawn, darker = lower cost`, x1, y1 + 8); ctx.textAlign = 'left';
    } else {
      const m = solver.m, N = LP.N, A = solver.A, B = solver.B, T = 1 / LP.rate; const X = (t) => x0 + (t / (N * T)) * (x1 - x0);
      let x = pred.x.slice(); ctx.strokeStyle = C.blue; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(X(0), ym - x[2] * ys);
      for (let k = 0; k < N; k++) { const u = m.u[k]; const nx = [0, 0, 0, 0]; for (let i = 0; i < 4; i++) { let a = B[i] * u; for (let j = 0; j < 4; j++) a += A[i * 4 + j] * x[j]; nx[i] = a; } x = nx; ctx.lineTo(X((k + 1) * T), Math.max(y0, Math.min(y1, ym - x[2] * ys))); }
      ctx.stroke(); ctx.fillStyle = C.mut; ctx.textAlign = 'right'; ctx.fillText(`predicted over N = ${N} steps (${fmtS(N * T)})`, x1, y1 + 8); ctx.textAlign = 'left';
    }
  });
  const lUi = () => { $('lNbox').style.display = LP.ctl === 'mpc' ? '' : 'none'; $('lKbox').style.display = LP.ctl === 'mppi' ? '' : 'none'; };
  const rebuild = () => { lUi(); srcOptions(); build(); };
  $('lCtl').addEventListener('change', (e) => { LP.ctl = e.target.value; rebuild(); });
  $('lRate').addEventListener('change', (e) => { LP.rate = +e.target.value; rebuild(); });
  $('lN').addEventListener('change', (e) => { LP.N = +e.target.value; rebuild(); });
  $('lK').addEventListener('change', (e) => { LP.K = +e.target.value; rebuild(); });
  $('lSrc').addEventListener('change', (e) => { LP.src = e.target.value; LP.comp = []; lLoop.misses = 0; lLoop.ticks = 0; });
  $('lOs').addEventListener('change', (e) => { LP.os = e.target.value; LP.comp = []; lLoop.misses = 0; lLoop.ticks = 0; });
  $('lNudge').addEventListener('click', () => { if (lLoop && !lLoop.fell) lLoop.nudge(lLoop.x[2] > 0 ? 1.1 : -1.1); if (LP.paused) lPause(); });
  const lPause = () => { LP.paused = !LP.paused; $('lPause').textContent = LP.paused ? 'Play' : 'Pause'; };
  $('lPause').textContent = LP.paused ? 'Play' : 'Pause';
  $('lPause').addEventListener('click', lPause);
  $('lReset').addEventListener('click', build);
  UI.data.then((d) => { LP.data = d; srcOptions(); osOptions(); }).catch(() => {});
  UI.onData((d) => { LP.data = d; srcOptions(); osOptions(); });
  rebuild();
  lLoop.advance(1.2, lRec);
  let lStat = 0;
  animate($('loop'), (dt) => {
    if (!LP.paused && lLoop) {
      lLoop.advance(dt, lRec); lRec.prune(lLoop.t);
      if (lLoop.fell && lLoop.t - lLoop.fellAt > 1.8) build();
    }
    lCv.render(); lTape.render(); fanCv.render();
    lStat += dt; if (lStat > 0.25 && lLoop) {
      lStat = 0;
      const s = [...LP.comp].sort((a, b) => a - b), T = 1 / LP.rate;
      const med = s.length ? s[s.length >> 1] : 0, mx = s.length ? s[s.length - 1] : 0;
      $('lMed').textContent = s.length ? fmtS(med) : '–'; $('lMax').textContent = s.length ? fmtS(mx) : '–';
      $('lMax').style.color = mx > T ? C.red : '';
      $('lMiss').textContent = lLoop.misses + ' / ' + lLoop.ticks; $('lMiss').style.color = lLoop.misses ? C.red : '';
      const ut = (med / T) * 100; $('lUtil').textContent = ut < 1 ? ut.toFixed(2) + '%' : ut < 10 ? ut.toFixed(1) + '%' : Math.round(ut) + '%'; $('lUtil').style.color = ut > 100 ? C.red : '';
      $('lStatus').textContent = lLoop.fell ? 'Dropped. Resetting…' : 'Balancing'; $('lStatus').className = 'status' + (lLoop.fell ? ' bad' : '');
      let note = `Budget per tick: ${fmtS(T)}. `;
      if (solver.kind === 'mpc') { const it = [...LP.its.slice(-100)].sort((a, b) => a - b); note += `MPC, N = ${LP.N}: a ${LP.N}×${LP.N} QP each tick, warm-started. One iteration costs ${fmtS(solver.perIt)} in this browser; iterations over the last 100 ticks: median ${it[it.length >> 1] || 0}, max ${it[it.length - 1] || 0}.`; }
      else if (solver.kind === 'mppi') note += `MPPI: ${LP.K} rollouts × ${solver.N} steps = ${(LP.K * solver.N).toLocaleString()} model evaluations per tick, ${fmtS(solver.per)} per solve in this browser. A faster loop needs more steps for the same 0.6 s look-ahead, so the work per tick rises as the time available falls.`;
      else note += `LQR: four multiplies and three adds, ${fmtS(solver.per)} per call in this browser. At any rate you can pick, it is effectively free.`;
      if (LP.src.includes('|')) note += ' Replaying measured times draws each tick from the benchmark distribution of a cold, fixed-iteration solve, so it is pessimistic for a warm-started MPC.';
      $('lNote').textContent = note;
    }
  });

  UI.tex();
}
