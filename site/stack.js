// Timescale ladder and the live multi-rate navigation stack.
{
  const { C, $, alpha, canvas, animate, logMap, logSlider, logSliderInv, fmtT, fmtS, fmtHz, RM } = UI;
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, a = {}, parent) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (parent) parent.append(e); return e; };
  const text = (p, x, y, s, a = {}) => { const t = el('text', { x, y, 'font-size': 12.5, fill: C.mut, 'font-family': 'Roboto, sans-serif', ...a }, p); t.textContent = s; return t; };

  // ---------- ladder ----------
  const LAYERS = [
    ['Motor current / torque', 2e-5, 1e-4, '10–50 kHz'],
    ['Joint or wheel velocity', 2e-4, 2e-3, '0.5–5 kHz'],
    ['State estimation (IMU fusion)', 1e-3, 1e-2, '100–1000 Hz'],
    ['Trajectory tracking, MPC', 5e-3, 5e-2, '20–200 Hz'],
    ['Local planner, obstacle avoidance', 3.3e-2, 0.2, '5–30 Hz'],
    ['Perception: detection, SLAM', 3.3e-2, 0.2, '5–30 Hz'],
    ['Global planner', 0.5, 10, '0.1–2 Hz'],
    ['Mission and behaviour', 1, 60, 'seconds to minutes'],
  ];
  let D = null; const live = { astar: null, local: null };
  function ladder() {
    const svg = $('ladderSvg'); while (svg.firstChild) svg.firstChild.remove();
    const w = svg.clientWidth || 700, narrow = w < 620, labW = narrow ? 0 : 230, rowH = narrow ? 76 : 44, top = 26, h = top + LAYERS.length * rowH + 34;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('height', h);
    const a = 1e-9, b = 100, x0 = labW + 6, x1 = w - 10, X = (s) => logMap(s, a, b, x0, x1);
    const ticks = (narrow ? [[1e-9, '1 ns'], [1e-6, '1 µs'], [1e-3, '1 ms'], [1, '1 s']] : [[1e-9, '1 ns'], [1e-8, '10 ns'], [1e-7, '100 ns'], [1e-6, '1 µs'], [1e-5, '10 µs'], [1e-4, '100 µs'], [1e-3, '1 ms'], [1e-2, '10 ms'], [0.1, '100 ms'], [1, '1 s'], [10, '10 s'], [100, '100 s']]);
    for (const [s, l] of ticks) { el('line', { x1: X(s), x2: X(s), y1: top - 6, y2: h - 28, stroke: C.line }, svg); text(svg, X(s), h - 10, l, { 'text-anchor': s === a ? 'start' : s === b ? 'end' : 'middle' }); }
    text(svg, x0, 14, narrow ? 'loop period (band), compute per tick (◆)' : 'period of each loop (band) and measured compute time per tick (diamonds)', { fill: C.ink });
    const marks = [];
    if (D) {
      const g = (impl, algo) => D.runs.find((r) => r.impl === impl && r.algo === algo);
      const add = (row, r, lab) => { if (r) marks.push([row, r.p50 / 1e9, lab + ' ' + fmtT(r.p50)]); };
      add(0, g('cpp-plain', 'pid'), 'PID, C++'); add(1, g('py-pure', 'pid'), 'PID, Python'); add(3, g('cpp-eigen', 'lqr'), 'LQR 12×4, C++');
      add(3, g('cpp-eigen', 'mpc20'), 'MPC N=20, C++'); add(3, g('py-numpy', 'mpc20'), 'MPC N=20, NumPy'); add(4, g('cpp-omp', 'mppi'), 'MPPI, C++ 2 threads');
    }
    if (live.local) marks.push([4, live.local, 'local planner here ' + fmtS(live.local)]);
    if (live.astar) marks.push([6, live.astar, 'A* here ' + fmtS(live.astar)]);
    LAYERS.forEach(([lab, p0, p1, f], i) => {
      const yc = top + i * rowH + rowH / 2 + (narrow ? 6 : 0);
      if (narrow) text(svg, x0, yc - 14, lab, { fill: C.ink, 'font-weight': 600, 'font-size': 12.5 }); else text(svg, 4, yc + 4, lab, { fill: C.ink, 'font-size': 13.5 });
      el('rect', { x: X(p0), y: yc - 9, width: X(p1) - X(p0), height: 18, rx: 9, fill: alpha(C.blue, 0.22), stroke: C.blue, 'stroke-width': 1.2 }, svg);
      const right = X(p1) + 8 < x1 - 90;
      text(svg, right ? X(p1) + 8 : X(p0) - 8, yc + 4, f, { fill: C.blue, 'font-weight': 600, 'font-size': 12, 'text-anchor': right ? 'start' : 'end' });
    });
    const perRow = {};
    marks.sort((p, q) => p[1] - q[1]);
    for (const [row, sec, lab] of marks) {
      const k = (perRow[row] = (perRow[row] || 0) + 1) - 1;
      const yc = top + row * rowH + rowH / 2 + (narrow ? 6 : 0), x = X(Math.max(a, sec));
      el('path', { d: `M${x},${yc - 7}l7,7l-7,7l-7,-7z`, fill: C.amber, stroke: C.bg, 'stroke-width': 1.5 }, svg);
      const dy = narrow ? 18 + 12 * k : k % 2 ? 15 : -5;
      const t = text(svg, x + (narrow ? 0 : -9), yc + dy, lab, { fill: C.ink, 'font-size': 11.5, 'text-anchor': narrow ? 'middle' : 'end' });
      const tw = lab.length * 6.2;
      if (!narrow && x - 9 - tw < x0) { t.setAttribute('text-anchor', 'start'); t.setAttribute('x', x + 9); }
      if (narrow) { const cx = Math.max(x0 + tw / 2, Math.min(x1 - tw / 2, x)); t.setAttribute('x', cx); }
    }
  }
  UI.data.then((d) => { D = d; ladder(); }).catch(() => ladder());
  UI.onData((d) => { D = d; ladder(); });
  new ResizeObserver(() => ladder()).observe($('ladderSvg'));
  UI.onTheme(ladder);

  // ---------- navigation stack ----------
  const cfg = { rates: { global: 1, local: 20, wheel: 500 }, blocking: false, planCost: 1, localCost: 1 };
  const nav = Nav.makeNav(cfg);
  const PRESETS = [
    ['Well-tuned', { g: 1, l: 20, w: 500, p: 1, b: false }],
    ['Slow local planner', { g: 1, l: 2, w: 500, p: 1, b: false }],
    ['Slow wheel loop', { g: 1, l: 20, w: 14, p: 1, b: false }],
    ['Planner blocks control', { g: 1, l: 20, w: 500, p: 800, b: true }],
    ['Same planner, own thread', { g: 1, l: 20, w: 500, p: 800, b: false }],
  ];
  const sl = { nG: [0.1, 10, 'global'], nL: [0.5, 50, 'local'], nW: [5, 1000, 'wheel'] };
  function setUi() {
    for (const id in sl) { const [a, b, k] = sl[id]; $(id).value = logSliderInv(cfg.rates[k], a, b); $(id + 'O').textContent = fmtHz(cfg.rates[k]); }
    $('nP').value = logSliderInv(cfg.planCost, 1, 3000); $('nPO').textContent = '× ' + Math.round(cfg.planCost);
    $('nBlock').checked = cfg.blocking;
  }
  let curPreset = 0;
  function applyPreset(i) {
    const p = PRESETS[i][1]; curPreset = i; cfg.rates.global = p.g; cfg.rates.local = p.l; cfg.rates.wheel = p.w; cfg.planCost = p.p; cfg.blocking = p.b;
    nav.reset(); wob.length = 0; setUi(); presetsUi();
  }
  function presetsUi() { const box = $('nPresets'); box.textContent = ''; PRESETS.forEach(([name], i) => { const b = document.createElement('button'); b.textContent = name; if (i === curPreset) b.className = 'on'; b.addEventListener('click', () => applyPreset(i)); box.append(b); }); }
  for (const id in sl) $(id).addEventListener('input', (e) => { const [a, b, k] = sl[id]; cfg.rates[k] = logSlider(+e.target.value, a, b); $(id + 'O').textContent = fmtHz(cfg.rates[k]); curPreset = -1; presetsUi(); });
  $('nP').addEventListener('input', (e) => { cfg.planCost = logSlider(+e.target.value, 1, 3000); $('nPO').textContent = '× ' + Math.round(cfg.planCost); curPreset = -1; presetsUi(); });
  $('nBlock').addEventListener('change', (e) => { cfg.blocking = e.target.checked; curPreset = -1; presetsUi(); });
  let speed = 2, paused = RM;
  $('nSpeed').addEventListener('click', () => { speed = speed === 1 ? 2 : speed === 2 ? 4 : 1; $('nSpeed').textContent = 'Speed ' + speed + '×'; });
  $('nPause').textContent = paused ? 'Play' : 'Pause';
  $('nPause').addEventListener('click', () => { paused = !paused; $('nPause').textContent = paused ? 'Play' : 'Pause'; });
  $('nReset').addEventListener('click', () => { nav.reset(); wob.length = 0; });

  const navCv = canvas($('navCv'), (ctx, w, h) => {
    const s = Math.min(w / Nav.WM, h / Nav.HM), ox = (w - Nav.WM * s) / 2, oy = (h - Nav.HM * s) / 2;
    const X = (x) => ox + x * s, Y = (y) => oy + (Nav.HM - y) * s;
    ctx.fillStyle = C.card; ctx.fillRect(X(0), Y(Nav.HM), Nav.WM * s, Nav.HM * s);
    ctx.strokeStyle = alpha(C.mut, 0.12); ctx.lineWidth = 1; ctx.beginPath(); for (let x = 1; x < Nav.WM; x++) { ctx.moveTo(X(x), Y(0)); ctx.lineTo(X(x), Y(Nav.HM)); } for (let y = 1; y < Nav.HM; y++) { ctx.moveTo(X(0), Y(y)); ctx.lineTo(X(Nav.WM), Y(y)); } ctx.stroke();
    // walls and shelves
    ctx.strokeStyle = C.ink; ctx.lineWidth = 3; ctx.strokeRect(X(0.1), Y(Nav.HM - 0.1), (Nav.WM - 0.2) * s, (Nav.HM - 0.2) * s);
    for (const r of Nav.SHELVES) {
      ctx.fillStyle = alpha(C.ink, 0.1); ctx.fillRect(X(r[0]) + 4, Y(r[3]) + 5, (r[2] - r[0]) * s, (r[3] - r[1]) * s);
      ctx.fillStyle = alpha(C.ink, 0.78); ctx.fillRect(X(r[0]), Y(r[3]), (r[2] - r[0]) * s, (r[3] - r[1]) * s);
      ctx.strokeStyle = alpha(C.bg, 0.35); ctx.lineWidth = 1; for (let x = r[0] + 0.8; x < r[2]; x += 0.8) { ctx.beginPath(); ctx.moveTo(X(x), Y(r[3]) + 2); ctx.lineTo(X(x), Y(r[1]) - 2); ctx.stroke(); }
    }
    // goals
    Nav.GOALS.forEach((g, i) => { const on = nav.goal === i; ctx.strokeStyle = on ? C.blue : C.mut; ctx.lineWidth = 2; ctx.setLineDash(on ? [] : [3, 3]); ctx.beginPath(); ctx.arc(X(g[0]), Y(g[1]), 0.45 * s, 0, 7); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = on ? C.blue : C.mut; ctx.font = `600 ${Math.max(12, 0.42 * s)}px Newsreader, serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(i ? 'B' : 'A', X(g[0]), Y(g[1])); });
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    // person lane
    const P = Nav.PERSON; ctx.strokeStyle = alpha(C.plum, 0.35); ctx.setLineDash([4, 6]); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X(P.x), Y(P.y0)); ctx.lineTo(X(P.x), Y(P.y1)); ctx.stroke(); ctx.setLineDash([]);
    // trail
    for (const [x, y, t] of nav.trail) { const a = Math.max(0, 1 - (nav.t - t) / 20); if (a <= 0) continue; ctx.fillStyle = alpha(C.blue, 0.35 * a); ctx.beginPath(); ctx.arc(X(x), Y(y), 1.8, 0, 7); ctx.fill(); }
    // global path
    if (nav.path.length) { ctx.strokeStyle = C.blue; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.beginPath(); nav.path.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1])))); ctx.stroke(); ctx.fillStyle = C.blue; for (const p of nav.path) { ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), 3.5, 0, 7); ctx.fill(); } }
    // local candidates
    for (const c of nav.cands) { if (c === nav.best) continue; ctx.strokeStyle = c.ok ? alpha(C.mut, 0.22) : alpha(C.red, 0.16); ctx.lineWidth = 1; ctx.beginPath(); c.pts.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1])))); ctx.stroke(); }
    if (nav.best) { ctx.strokeStyle = C.amber; ctx.lineWidth = 3.5; ctx.beginPath(); nav.best.pts.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1])))); ctx.stroke(); }
    if (nav.carrot) { ctx.strokeStyle = C.amber; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(nav.carrot[0]), Y(nav.carrot[1]), 5, 0, 7); ctx.stroke(); }
    // person: where they are, and where the local planner last saw them
    const pp = Nav.personPos(nav.t);
    if (nav.seenPerson) { ctx.strokeStyle = C.plum; ctx.setLineDash([3, 3]); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(X(nav.seenPerson.x), Y(nav.seenPerson.y), P.r * s, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
    ctx.fillStyle = C.plum; ctx.beginPath(); ctx.arc(X(pp.x), Y(pp.y), P.r * s, 0, 7); ctx.fill();
    ctx.fillStyle = alpha(C.bg, 0.6); ctx.beginPath(); ctx.arc(X(pp.x), Y(pp.y + 0.08 * Math.sign(pp.vy)), P.r * s * 0.45, 0, 7); ctx.fill();
    ctx.fillStyle = C.plum; ctx.font = '600 12px Roboto, sans-serif'; ctx.fillText('person', X(pp.x) + P.r * s + 4, Y(pp.y) + 4);
    if (nav.seenPerson && Math.abs(nav.seenPerson.y - pp.y) > 0.25) { ctx.fillStyle = C.mut; ctx.font = '11.5px Roboto, sans-serif'; ctx.fillText('last seen', X(nav.seenPerson.x) + P.r * s + 4, Y(nav.seenPerson.y) + 4); }
    // robot
    const [rx, ry, th] = nav.pose, R = Nav.RR * s;
    ctx.fillStyle = alpha(C.ink, 0.12); ctx.beginPath(); ctx.ellipse(X(rx) + 3, Y(ry) + 4, R, R * 0.9, 0, 0, 7); ctx.fill();
    ctx.save(); ctx.translate(X(rx), Y(ry)); ctx.rotate(-th);
    ctx.fillStyle = C.ink; ctx.fillRect(-0.12 * s, -R - 2, 0.24 * s, 5); ctx.fillRect(-0.12 * s, R - 3, 0.24 * s, 5);
    ctx.fillStyle = C.blue; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.fill();
    ctx.fillStyle = alpha(C.bg, 0.85); ctx.beginPath(); ctx.moveTo(R * 0.85, 0); ctx.lineTo(R * 0.1, -R * 0.42); ctx.lineTo(R * 0.1, R * 0.42); ctx.fill();
    ctx.restore();
    if (nav.contactFlash > 0) { ctx.strokeStyle = C.red; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(X(rx), Y(ry), R + 6 + (0.6 - nav.contactFlash) * 30, 0, 7); ctx.stroke(); }
  });

  const navTape = canvas($('navTape'), (ctx, w, h) => {
    const win = 3, now = nav.t, x0 = 92, x1 = w - 8, X = (t) => x1 - ((now - t) / win) * (x1 - x0);
    const lanes = [['global', 'global planner', C.blue], ['local', 'local planner', C.amber], ['wheel', 'wheel loops', C.teal]];
    const lh = (h - 18) / 3;
    ctx.font = '12px Roboto, sans-serif'; ctx.textBaseline = 'middle';
    lanes.forEach(([k, lab, col], i) => {
      const y0 = 4 + i * lh, y1 = y0 + lh - 6, ym = (y0 + y1) / 2;
      ctx.fillStyle = C.mut; ctx.fillText(lab, 4, ym);
      ctx.fillStyle = alpha(col, 0.08); ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      if (k === 'wheel' && cfg.rates.wheel > 200) {
        const step = Math.max(2, ((x1 - x0) / win) / cfg.rates.wheel); ctx.fillStyle = col; for (let x = x1; x > x0; x -= step) ctx.fillRect(x, y0 + 2, 1, y1 - y0 - 4);
        return;
      }
      for (const e of nav.events) { if (e.lane !== k) continue; const xa = X(e.t0); if (xa < x0 - 50) continue; const xb = X(e.t0 + e.dur); ctx.fillStyle = col; ctx.fillRect(Math.max(x0, xa), y0 + 2, Math.max(2, xb - Math.max(x0, xa)), y1 - y0 - 4); if (e.late > e.T * 0.5) { ctx.fillStyle = C.red; ctx.fillRect(X(e.t0 - e.late), y1 + 1, Math.max(2, X(e.t0) - X(e.t0 - e.late)), 3); } }
    });
    ctx.fillStyle = C.mut; ctx.textBaseline = 'alphabetic'; ctx.fillText(w < 560 ? 'last 3 s · red: a tick that waited' : 'last 3 s of simulated time · red underline: a tick that had to wait for a busy thread', x0, h - 2);
  });

  const wob = [];
  let statT = 0, ladT = 0, nSeen = 0;
  setUi(); presetsUi();
  nav.advance(0.5);
  animate($('navCv'), (dt) => {
    if (!paused) {
      nav.advance(Math.min(0.1, dt * speed));
      const om = (0.1 * (nav.wr - nav.wl)) / 0.5; wob.push([nav.t, Math.abs(om - nav.cmd[1])]); while (wob.length && wob[0][0] < nav.t - 3) wob.shift();
    }
    navCv.render(); navTape.render();
    statT += dt; if (statT > 0.3) {
      statT = 0;
      $('nBumps').textContent = nav.bumps; $('nBumps').style.color = nav.bumps ? C.red : '';
      $('nGoals').textContent = nav.goalsReached;
      $('nStall').textContent = nav.stalls; $('nStall').style.color = nav.stalls ? C.red : '';
      const wv = wob.length ? wob.reduce((a, x) => a + x[1], 0) / wob.length : 0; $('nWob').textContent = wv.toFixed(2); $('nWob').style.color = wv > 0.15 ? C.red : '';
      const ga = nav.planMs, la = nav.localMs;
      if (ga) nSeen++;
      if (ga && nSeen > 6) { const fresh = !live.astar; live.astar = fresh ? ga / 1000 : live.astar * 0.8 + (ga / 1000) * 0.2; live.local = live.local ? live.local * 0.8 + (la / 1000) * 0.2 : la / 1000; ladT += 0.3; if (fresh || ladT > 4) { ladT = 0; ladder(); } }
      const planDur = (ga * cfg.planCost) / 1000;
      $('nNote').textContent = `In your browser, A* on this ${Nav.GX}×${Nav.GY} grid took ${fmtS(ga / 1000)} and the local planner ${fmtS(la / 1000)}. The planner-cost multiplier stands in for a bigger map or a costlier planner: each replan now occupies its thread for ${fmtS(planDur)}` + (cfg.blocking ? `, and because it shares a thread with the local planner, the robot drives blind on its last command for that long.` : `, on its own thread, so the local planner keeps reacting while it runs.`) + (cfg.rates.wheel < 30 ? ` The wheel loop is running at ${fmtHz(cfg.rates.wheel)}, slower than its gain can handle, so the wheel speeds overshoot and oscillate.` : '');
    }
  });
}
