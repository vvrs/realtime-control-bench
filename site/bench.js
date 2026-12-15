// Measured benchmark views: facts, matrix, per-algorithm chart, distribution, warm-up, size sweep, OS jitter, MPC iteration tail.
{
  const { C, $, fmtT, logMap, alpha, onTheme } = UI;
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, a = {}, parent) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); if (parent) parent.append(e); return e; };
  const text = (p, x, y, s, a = {}) => { const t = el('text', { x, y, 'font-size': 12.5, fill: C.mut, 'font-family': 'Roboto, sans-serif', ...a }, p); t.textContent = s; return t; };
  const clear = (svg) => { while (svg.firstChild) svg.firstChild.remove(); };
  const LANGC = { Python: 'teal', 'C++': 'blue', Rust: 'rust', JavaScript: 'mustard', Julia: 'plum' };
  const col = (lang) => C[LANGC[lang]] || C.ink;
  const ALGOS = [['pid', 'PID'], ['lqr', 'LQR 12×4'], ['mpc10', 'MPC N=10'], ['mpc20', 'MPC N=20'], ['mpc40', 'MPC N=40'], ['mppi', 'MPPI 1024×30']];
  const IMPL = [
    ['py-pure', 'plain'], ['py-numpy', 'NumPy'], ['py-numba', 'Numba'], ['py-numba-par', 'Numba, all threads'], ['py-osqp', 'OSQP, sparse QP'], ['py-clarabel', 'Clarabel, sparse QP'], ['py-cvxpy', 'cvxpy → OSQP'],
    ['js-plain', 'V8, typed arrays'],
    ['jl-plain', 'plain loops'], ['jl-blas', 'LinearAlgebra (BLAS)'], ['jl-static', 'StaticArrays'], ['jl-threads', 'Threads, all threads'],
    ['cpp-plain', 'plain loops'], ['cpp-eigen', 'Eigen, fixed size'], ['cpp-eigen-dyn', 'Eigen, dynamic size'], ['cpp-omp', 'OpenMP, all threads'],
    ['rs-plain', 'plain loops'], ['rs-nalgebra', 'nalgebra'], ['rs-rayon', 'rayon, all threads'],
  ];
  const LANGOF = (impl) => (impl.startsWith('py') ? 'Python' : impl.startsWith('js') ? 'JavaScript' : impl.startsWith('jl') ? 'Julia' : impl.startsWith('cpp') ? 'C++' : 'Rust');
  const LABEL0 = (impl) => LABEL[impl] || impl;
  const LABEL = Object.fromEntries(IMPL);
  const full = (impl) => LANGOF(impl) + ' · ' + (LABEL[impl] || impl);
  const S = { algo: 'mpc20', impl: 'cpp-eigen', loop: 'cpp_load', D: null };
  const get = (impl, algo) => S.D.runs.find((r) => r.impl === impl && r.algo === algo);
  const W = (svg) => svg.clientWidth || svg.getBoundingClientRect().width || 600;
  const decades = (a, b) => { const out = []; for (let e = Math.floor(Math.log10(a)); e <= Math.ceil(Math.log10(b)); e++) out.push(10 ** e); return out; };
  const tickLab = (ns) => (ns >= 1e9 ? ns / 1e9 + ' s' : ns >= 1e6 ? ns / 1e6 + ' ms' : ns >= 1e3 ? ns / 1e3 + ' µs' : ns + ' ns');

  function facts() {
    const f = $('facts'); f.textContent = '';
    const add = (big, small) => { const d = document.createElement('div'); d.className = 'stat'; const b = document.createElement('b'); b.textContent = big; const p = document.createElement('p'); p.textContent = small; d.append(b, p); f.append(d); };
    const all = S.D.runs, minPid = all.filter((r) => r.algo === 'pid').sort((a, b) => a.p50 - b.p50)[0], minMppi = all.filter((r) => r.algo === 'mppi').sort((a, b) => a.p50 - b.p50)[0];
    const ratio = minMppi.p50 / minPid.p50, mag = 10 ** Math.floor(Math.log10(ratio)); add('≈ ' + (Math.round(ratio / mag * 10) / 10 * mag).toLocaleString() + '×', `between the fastest PID (${full(minPid.impl)}, ${fmtT(minPid.p50)}) and the fastest MPPI (${full(minMppi.impl)}, ${fmtT(minMppi.p50)}). The algorithm choice spans five orders of magnitude.`);
    const pp = get('py-pure', 'pid'), pn = get('py-numpy', 'pid');
    if (!pp || !pn || !get('py-osqp', 'mpc40') || !get('cpp-eigen', 'mpc40') || !get('py-numba', 'mppi')) return;
    add((pn.p50 / pp.p50).toFixed(0) + '× slower', `NumPy runs a scalar PID ${(pn.p50 / pp.p50).toFixed(0)}× slower than plain Python (${fmtT(pn.p50)} vs ${fmtT(pp.p50)}): every NumPy operation pays a fixed call overhead, and a PID is nothing but small operations.`);
    const os = get('py-osqp', 'mpc40'), ce = get('cpp-eigen', 'mpc40');
    add((ce.p50 / os.p50).toFixed(1) + '× faster', `OSQP called from Python (${fmtT(os.p50)}) beats the hand-written dense C++ solver (${fmtT(ce.p50)}) at N = 40. The dense problem gets ill-conditioned and needs ${S.D.mpc_iters['40'].toLocaleString()} iterations; the sparse formulation doesn't.`);
    const nb = get('py-numba', 'mppi');
    add(fmtT(nb.first), `for Numba's first MPPI call, which compiles the function. After that the median is ${fmtT(nb.p50)}. A JIT that compiles on the robot's first tick causes a deadline miss.`);
  }

  function matrix() {
    const t = $('mtx'); t.textContent = '';
    const hr = t.insertRow(); const h0 = document.createElement('th'); h0.textContent = 'Implementation'; hr.append(h0);
    for (const [, l] of ALGOS) { const th = document.createElement('th'); th.className = 'c'; th.textContent = l; hr.append(th); }
    let lastLang = '';
    const present = new Set(S.D.runs.map((r) => r.impl));
    const extra = [...present].filter((i) => !LABEL[i]).map((i) => [i, i]);
    for (const [impl] of [...IMPL, ...extra]) {
      if (!present.has(impl)) continue;
      const lang = LANGOF(impl);
      if (lang !== lastLang) { const g = t.insertRow(); g.className = 'grp'; const c = g.insertCell(); c.colSpan = 7; c.textContent = lang; lastLang = lang; }
      const r = t.insertRow(); const lc = r.insertCell(); lc.className = 'lab'; const sw = document.createElement('i'); sw.style.background = col(lang); lc.append(sw, document.createTextNode(LABEL0(impl)));
      for (const [a] of ALGOS) {
        const c = r.insertCell(); const run = get(impl, a);
        if (!run) { c.textContent = '·'; c.className = 'na'; continue; }
        const v = (Math.log10(run.p50) - 0) / 9; // 1 ns .. 1 s
        const k = Math.max(0.06, Math.min(0.92, v * 1.05));
        c.style.background = UI.ramp(k); c.style.color = k > 0.55 ? '#fff' : C.ink;
        c.textContent = fmtT(run.p50); c.tabIndex = 0; c.dataset.k = impl + '|' + a;
        if (impl === S.impl && a === S.algo) c.classList.add('sel');
        const go = () => { S.impl = impl; S.algo = a; renderAll(); };
        c.addEventListener('click', go); c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
      }
    }
  }

  function algoSeg() {
    const s = $('algoSeg'); s.textContent = '';
    for (const [a, l] of ALGOS) { const lab = document.createElement('label'); lab.className = 'chip'; const i = document.createElement('input'); i.type = 'radio'; i.name = 'cAlgo'; i.value = a; i.checked = a === S.algo; i.addEventListener('change', () => { S.algo = a; if (!get(S.impl, a)) S.impl = S.D.runs.filter((r) => r.algo === a).sort((x, y) => x.p50 - y.p50)[0].impl; renderAll(); }); lab.append(i, document.createTextNode(l)); s.append(lab); }
  }

  function chart() {
    const svg = $('costChart'); clear(svg);
    const runs = S.D.runs.filter((r) => r.algo === S.algo).sort((a, b) => a.p50 - b.p50);
    const w = W(svg), narrow = w < 560, labW = narrow ? 118 : 230, rowH = 30, top = narrow ? 44 : 30, h = top + runs.length * rowH + 34;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('height', h);
    const lo = Math.min(...runs.map((r) => r.q[2])) / 2, hi = Math.max(...runs.map((r) => r.max)) * 2;
    const ds = decades(lo, hi), a = ds[0], b = ds[ds.length - 1], x0 = labW, x1 = w - (narrow ? 64 : 84);
    const X = (v) => logMap(Math.max(a, Math.min(b, v)), a, b, x0, x1);
    for (const d of ds) { el('line', { x1: X(d), x2: X(d), y1: top - 6, y2: h - 30, stroke: C.line }, svg); text(svg, X(d), h - 12, tickLab(d), { 'text-anchor': 'middle' }); }
    let bi = 0; for (const [ns, lab] of [[1e5, '10 kHz'], [1e6, '1 kHz'], [1e7, '100 Hz'], [1e8, '10 Hz']]) { if (ns < a || ns > b) continue; const yo = narrow && bi++ % 2 ? 13 : 0; el('line', { x1: X(ns), x2: X(ns), y1: top - 14, y2: h - 30, stroke: C.red, 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }, svg); const nearEnd = X(ns) > x1 - (narrow ? 40 : 90); text(svg, X(ns) + (nearEnd ? -4 : 4), top - 16 - (narrow ? 13 : 0) + yo, narrow ? lab : lab + ' budget', { fill: C.red, 'font-weight': 600, 'text-anchor': nearEnd ? 'end' : 'start', 'font-size': narrow ? 11.5 : 12.5 }); }
    text(svg, w - 4, top - 16, 'median', { 'text-anchor': 'end' });
    runs.forEach((r, i) => {
      const y = top + i * rowH + rowH / 2, c = col(r.lang), sel = r.impl === S.impl;
      const g = el('g', { style: 'cursor:pointer' }, svg);
      if (sel) el('rect', { x: 0, y: y - rowH / 2 + 2, width: w, height: rowH - 4, fill: alpha(C.ink, 0.06), rx: 6 }, g);
      text(g, 6, y + 4, narrow ? LABEL0(r.impl) : full(r.impl), { fill: C.ink, 'font-size': narrow ? 12 : 13.5, 'font-weight': sel ? 600 : 400 });
      el('rect', { x: 6, y: y + 8, width: 0, height: 0 }, g);
      el('line', { x1: X(r.q[2]), x2: X(r.q[198]), y1: y, y2: y, stroke: alpha(c, 0.4), 'stroke-width': 9, 'stroke-linecap': 'round' }, g);
      el('line', { x1: X(r.max), x2: X(r.max), y1: y - 7, y2: y + 7, stroke: c, 'stroke-width': 2 }, g);
      el('circle', { cx: X(r.p50), cy: y, r: 6, fill: c, stroke: C.bg, 'stroke-width': 2 }, g);
      text(g, w - 4, y + 4, fmtT(r.p50), { fill: C.ink, 'font-size': 12.5, 'text-anchor': 'end', 'font-weight': 600 });
      g.addEventListener('click', () => { S.impl = r.impl; renderAll(); });
    });
    $('chartTitle').textContent = 'Every implementation against the clock: ' + ALGOS.find((x) => x[0] === S.algo)[1];
  }

  function hist() {
    const svg = $('costHist'); clear(svg); const r = get(S.impl, S.algo); if (!r) return;
    const w = W(svg), h = 230; svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('height', h);
    const per = S.D.edges.per_decade, edge = (k) => 10 ** (k / per);
    const lo = edge(r.hlo) / 1.5, hi = edge(r.hlo + r.h.length) * 1.5, ds = decades(lo, hi), a = ds[0], b = ds[ds.length - 1];
    const X = (v) => logMap(v, a, b, 26, w - 26), mx = Math.max(...r.h), base = h - 34, c = col(r.lang);
    for (const d of ds) { el('line', { x1: X(d), x2: X(d), y1: 10, y2: base, stroke: C.line }, svg); text(svg, X(d), h - 14, tickLab(d), { 'text-anchor': 'middle' }); }
    r.h.forEach((n, i) => { if (!n) return; const k = r.hlo + i, x = X(edge(k)), x2 = X(edge(k + 1)); const hh = Math.max(1.5, (Math.sqrt(n / mx)) * (base - 24)); el('rect', { x: x + 0.5, y: base - hh, width: Math.max(1, x2 - x - 1), height: hh, fill: alpha(c, 0.75) }, svg); });
    for (const [v, lab] of [[r.p50, 'median'], [r.p99, 'p99'], [r.max, 'worst']]) { el('line', { x1: X(v), x2: X(v), y1: 14, y2: base, stroke: C.ink, 'stroke-dasharray': lab === 'median' ? '' : '3 3' }, svg); text(svg, X(v) + 3, 22 + (lab === 'p99' ? 14 : lab === 'worst' ? 28 : 0), lab + ' ' + fmtT(v), { fill: C.ink, 'font-size': 12 }); }
    $('histTitle').textContent = full(S.impl) + ', ' + ALGOS.find((x) => x[0] === S.algo)[1];
    $('histCap').textContent = `${r.n.toLocaleString()} timed samples${r.batch > 1 ? `, each the mean of ${r.batch} calls` : ''}. Median ${fmtT(r.p50)}, 99th percentile ${fmtT(r.p99)}, 99.9th ${fmtT(r.p999)}, worst ${fmtT(r.max)}: the worst is ${(r.max / r.p50).toFixed(1)}× the median. Bar height is the square root of the count, so rare slow calls stay visible.`;
  }

  function warm() {
    const svg = $('costWarm'); clear(svg); const r = get(S.impl, S.algo); if (!r) return;
    const w = W(svg), h = 230; svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('height', h);
    const v = r.cold, lo = Math.min(...v, r.p50) / 1.5, hi = Math.max(...v) * 1.5, ds = decades(lo, hi), a = ds[0], b = ds[ds.length - 1];
    const x0 = 56, x1 = w - 10, base = h - 30, Y = (t) => logMap(t, a, b, base, 10), X = (i) => x0 + (i / Math.max(1, v.length - 1)) * (x1 - x0);
    for (const d of ds) { el('line', { x1: x0, x2: x1, y1: Y(d), y2: Y(d), stroke: C.line }, svg); text(svg, x0 - 6, Y(d) + 4, tickLab(d), { 'text-anchor': 'end' }); }
    el('line', { x1: x0, x2: x1, y1: Y(r.p50), y2: Y(r.p50), stroke: C.ink, 'stroke-dasharray': '4 4' }, svg); text(svg, x1, Y(r.p50) - 6, 'steady-state median', { 'text-anchor': 'end', fill: C.ink });
    const c = col(r.lang); el('polyline', { points: v.map((t, i) => X(i) + ',' + Y(t)).join(' '), fill: 'none', stroke: alpha(c, 0.5), 'stroke-width': 1.5 }, svg);
    v.forEach((t, i) => el('circle', { cx: X(i), cy: Y(t), r: 3.2, fill: c }, svg));
    text(svg, x0, h - 8, 'call 1', {}); text(svg, x1, h - 8, 'call ' + v.length, { 'text-anchor': 'end' });
    text(svg, X(0) + 2, Math.max(14, Y(v[0]) - 10), 'first call ' + fmtT(v[0]), { fill: C.ink, 'font-weight': 600 });
  }

  function sweep() {
    const svg = $('sweepSvg'); clear(svg); const sw = S.D.sweep, sizes = sw.sizes;
    const w = W(svg), h = Math.max(300, Math.min(420, w * 0.5)); svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('height', h);
    const lines = [['py-pure', 'Python plain', 'Python'], ['py-numpy', 'NumPy', 'Python'], ['py-numba', 'Numba', 'Python'], ['js-plain', 'JavaScript', 'JavaScript'], ['jl-plain', 'Julia loops', 'Julia'], ['jl-blas', 'Julia BLAS', 'Julia'], ['cpp-plain', 'C++ loops', 'C++'], ['cpp-eigen-dyn', 'Eigen', 'C++'], ['rs-plain', 'Rust loops', 'Rust'], ['rs-nalgebra-dyn', 'nalgebra', 'Rust']].filter(([k]) => sw[k]);
    const a = 1, b = 1e7, x0 = 56, x1 = w - (w < 560 ? 82 : 110), base = h - 34, sf = w < 560 ? 11 : 12.5;
    const X = (n) => logMap(n, 2, 512, x0, x1), Y = (t) => logMap(Math.max(a, t), a, b, base, 10);
    for (const d of decades(a, b)) { el('line', { x1: x0, x2: x1, y1: Y(d), y2: Y(d), stroke: C.line }, svg); text(svg, x0 - 6, Y(d) + 4, tickLab(d), { 'text-anchor': 'end' }); }
    for (const n of sizes) text(svg, X(n), h - 14, n + '', { 'text-anchor': 'middle' });
    text(svg, (x0 + x1) / 2, h - 0, 'matrix size n (n×n)', { 'text-anchor': 'middle' });
    const ends = [];
    for (const [k, lab, lang] of lines) {
      const ys = sw[k]; const pts = sizes.map((n, i) => (ys[i] ? [X(n), Y(ys[i])] : null)).filter(Boolean);
      el('polyline', { points: pts.map((p) => p.join(',')).join(' '), fill: 'none', stroke: col(lang), 'stroke-width': k === 'py-numpy' || k === 'cpp-eigen-dyn' || k === 'rs-nalgebra-dyn' || k === 'jl-blas' ? 3 : 2, 'stroke-dasharray': k === 'py-numba' || k === 'cpp-plain' || k === 'jl-plain' || k === 'rs-plain' ? '6 4' : '' }, svg);
      pts.forEach((p) => el('circle', { cx: p[0], cy: p[1], r: 2.8, fill: col(lang) }, svg));
      const lp = pts[pts.length - 1]; ends.push({ y: lp[1], x: lp[0], lab, c: col(lang) });
    }
    ends.sort((p, q) => p.y - q.y); for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < sf + 2) ends[i].y = ends[i - 1].y + sf + 2;
    for (const e of ends) text(svg, e.x + 6, e.y + 4, e.lab, { fill: e.c, 'font-weight': 600, 'font-size': sf });
    const np2 = sw['py-numpy'][0], pp = sw['py-pure'];
    text(svg, X(8), Y(np2) - 12, 'NumPy floor ≈ ' + fmtT(np2) + ' per call', { fill: C.ink, 'font-size': 12.5, 'text-anchor': 'middle' });
    const cross = sizes.findIndex((n, i) => pp[i] && pp[i] > sw['py-numpy'][i]);
    const ep = sw['cpp-eigen-dyn'], cp = sw['cpp-plain'];
    $('sweepNote').textContent = `Three regimes. Tiny problems are pure overhead: a NumPy call never costs less than about ${fmtT(np2)}. For one whole matrix-vector product NumPy already beats plain Python at n = ${sizes[cross]}; it lost on PID because a PID is a dozen separate scalar operations, each paying that floor. Mid-size problems are interpreter-bound: plain Python grows as n² × about ${fmtT(pp[6] / (sizes[6] ** 2))} per multiply-add, and at n = 128 it is ${Math.round(pp[6] / ep[6])}× slower than Eigen. Large problems are compute- and memory-bound: Eigen and NumPy (which calls BLAS) converge, ${fmtT(ep[8])} vs ${fmtT(sw['py-numpy'][8])} at n = 512, while naive loops fall ${(cp[8] / ep[8]).toFixed(1)}× behind because the compiler won't vectorize a floating-point sum without permission to reorder it.`;
  }

  // ---------- OS jitter ----------
  const LOOPS = [['cpp_idle', 'C++, idle'], ['py_idle', 'Python, idle'], ['cpp_load', 'C++, CPU loaded'], ['py_load', 'Python, CPU loaded'], ['cpp_fifo_load', 'C++, SCHED_FIFO, loaded']];
  function loops() {
    const svg = $('loopSvg'); clear(svg); const L = S.D.loops;
    const LS0 = LOOPS.filter(([k]) => L[k]); const w = W(svg), narrow = w < 600, labW = narrow ? 0 : 190, rowH = narrow ? 70 : 58, h = Math.max(1, LS0.length) * rowH + 40;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('height', h);
    const a = 1e3, b = 1e8, x0 = labW + 8, x1 = w - (narrow ? 8 : 120), X = (v) => logMap(Math.max(a, Math.min(b, v)), a, b, x0, x1), per = S.D.edges.per_decade, edge = (k) => 10 ** (k / per);
    for (const d of decades(a, b)) { el('line', { x1: X(d), x2: X(d), y1: 6, y2: h - 30, stroke: C.line }, svg); text(svg, X(d), h - 12, tickLab(d), { 'text-anchor': 'middle' }); }
    el('line', { x1: X(1e6), x2: X(1e6), y1: 0, y2: h - 30, stroke: C.red, 'stroke-dasharray': '5 4', 'stroke-width': 1.5 }, svg);
    text(svg, X(1e6) + 4, 12, 'one whole 1 kHz period', { fill: C.red, 'font-weight': 600 });
    const LS = LOOPS.filter(([k]) => L[k]);
    LS.forEach(([k, lab], i) => {
      const r = L[k], yb = 18 + (i + 1) * rowH - (narrow ? 14 : 8), ht = rowH - (narrow ? 30 : 18), c = k.startsWith('py') ? C.teal : C.blue;
      const g = el('g', { style: 'cursor:pointer' }, svg);
      if (k === S.loop) el('rect', { x: 0, y: yb - rowH + (narrow ? 14 : 8), width: w, height: rowH, fill: alpha(C.ink, 0.05), rx: 6 }, g);
      const mx = Math.max(...r.h); const pts = [[X(edge(r.hlo)), yb]];
      r.h.forEach((n, j) => { const xm = X(Math.sqrt(edge(r.hlo + j) * edge(r.hlo + j + 1))); pts.push([xm, yb - (Math.sqrt(n / mx)) * ht]); });
      pts.push([X(edge(r.hlo + r.h.length)), yb]);
      el('polygon', { points: pts.map((p) => p.join(',')).join(' '), fill: alpha(c, 0.28), stroke: c, 'stroke-width': 1.5 }, g);
      el('circle', { cx: X(r.p50), cy: yb, r: 5, fill: c }, g);
      el('line', { x1: X(r.p99), x2: X(r.p99), y1: yb - 9, y2: yb + 4, stroke: C.ink, 'stroke-width': 2 }, g);
      el('path', { d: `M${X(r.max) - 5},${yb - 5}l10,10m0,-10l-10,10`, stroke: C.red, 'stroke-width': 2 }, g);
      if (narrow) text(g, 4, yb - ht - 4, lab, { fill: C.ink, 'font-weight': 600 }); else text(g, 6, yb - 4, lab, { fill: C.ink, 'font-size': 13.5, 'font-weight': k === S.loop ? 600 : 400 });
      if (!narrow) { text(g, x1 + 10, yb - 18, 'p99 ' + fmtT(r.p99), { 'font-size': 12 }); text(g, x1 + 10, yb - 4, 'worst ' + fmtT(r.max), { fill: C.red, 'font-size': 12 }); }
      else text(g, x1, yb - ht - 4, 'p99 ' + fmtT(r.p99) + ' · worst ' + fmtT(r.max), { 'text-anchor': 'end', 'font-size': 12 });
      g.addEventListener('click', () => { S.loop = k; loops(); trace(); });
    });
    const ci = L.cpp_idle, cl = L.cpp_load, cf = L.cpp_fifo_load;
    if (!ci || !cl) { $('loopNote').textContent = 'This result set has no loop-jitter measurements.'; return; }
    $('loopNote').textContent = `Median lateness is set by the kernel's timer slack (about ${fmtT(ci.p50)} here), and it's the same whether the loop is in C++ or Python, because the OS does the sleeping. Load is what hurts: with two CPU hogs the C++ loop's p99 went from ${fmtT(ci.p99)} to ${fmtT(cl.p99)}, and ${cl.over1ms} of 10,000 ticks woke more than a full period late. ${cf ? `Real-time priority (SCHED_FIFO) brought the median to ${fmtT(cf.p50)} and p99 to ${fmtT(cf.p99)} under the same load.` : 'SCHED_FIFO was not permitted on this machine.'} Remaining millisecond spikes come from the shared virtual machine; on dedicated hardware with a PREEMPT_RT kernel and an isolated core, worst-case wake-up is typically tens of microseconds (about).`;
  }
  function trace() {
    const svg = $('traceSvg'); clear(svg); if (!S.D.loops[S.loop]) S.loop = Object.keys(S.D.loops)[0]; const r = S.D.loops[S.loop]; if (!r) return;
    const w = W(svg), h = 190; svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('height', h);
    const a = 1, b = 1e5, x0 = 56, x1 = w - 10, base = h - 26, Y = (us) => logMap(Math.max(a, Math.min(b, us)), a, b, base, 8), X = (i) => x0 + (i / (r.trace.length - 1)) * (x1 - x0);
    for (const d of [1, 10, 100, 1e3, 1e4, 1e5]) { el('line', { x1: x0, x2: x1, y1: Y(d), y2: Y(d), stroke: d === 1e3 ? C.red : C.line, 'stroke-dasharray': d === 1e3 ? '5 4' : '' }, svg); text(svg, x0 - 6, Y(d) + 4, tickLab(d * 1e3), { 'text-anchor': 'end' }); }
    const c = S.loop.startsWith('py') ? C.teal : C.blue;
    let path = ''; r.trace.forEach((v, i) => { path += `M${X(i).toFixed(1)},${Y(v).toFixed(1)}h1.6`; });
    el('path', { d: path, stroke: c, 'stroke-width': 2.2, 'stroke-linecap': 'round' }, svg);
    r.trace.forEach((v, i) => { if (v > 1000) el('circle', { cx: X(i), cy: Y(v), r: 3.5, fill: C.red }, svg); });
    text(svg, x0, h - 6, '0 s'); text(svg, x1, h - 6, '3 s · ' + LOOPS.find((x) => x[0] === S.loop)[1], { 'text-anchor': 'end', fill: C.ink });
  }

  // ---------- MPC iteration tail, simulated live ----------
  let IT = null;
  function runIters() {
    const rate = 50, N = 40, T = 1 / rate, Q = [10, 0, 0, 0, 0, 1, 0, 0, 0, 0, 50, 0, 0, 0, 0, 1];
    const { A, B } = Ctl.cartpoleLin(Sim.CP, T); const Pt = Ctl.dare(A, B, Q, 0.1); const c = Ctl.condense(A, B, Q, 0.1, Pt, N);
    const m = Ctl.makeMPC(c.H, c.F, c.L, N, 20); const its = [];
    const loop = Sim.makeLoop({ rate, umax: 20, dtp: 1e-3, x0: [0, 0, 0.05, 0], step: (x, t) => { const r = m.solve(x, 8000, true, 1e-3); its.push([t, r.iters]); return { u: r.u0, c: 0 }; } });
    const kicks = [];
    for (let k = 0; k < 5; k++) { loop.advance(k === 0 ? 1.0 : 2.5); const dv = k % 2 ? 1.0 : -1.0; loop.nudge(dv); kicks.push(loop.t); }
    loop.advance(2.0);
    IT = { its, kicks, end: loop.t };
  }
  function iters() {
    const svg = $('itSvg'); clear(svg); if (!IT) runIters();
    const w = W(svg), h = 230; svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('height', h);
    const x0 = 46, x1 = w - 10, base = h - 28, X = (t) => x0 + (t / IT.end) * (x1 - x0), Y = (n) => logMap(Math.max(1, n), 0.6, 2000, base, 10);
    for (const d of [1, 10, 100, 1000]) { el('line', { x1: x0, x2: x1, y1: Y(d), y2: Y(d), stroke: C.line }, svg); text(svg, x0 - 6, Y(d) + 4, d + '', { 'text-anchor': 'end' }); }
    for (const k of IT.kicks) { el('line', { x1: X(k), x2: X(k), y1: 6, y2: base, stroke: C.amber, 'stroke-width': 2 }, svg); text(svg, X(k) + 4, 18, 'kick', { fill: C.amber, 'font-weight': 600 }); }
    const bw = Math.max(1, (x1 - x0) / IT.its.length - 0.5);
    for (const [t, n] of IT.its) el('rect', { x: X(t), y: Y(n), width: bw, height: Math.max(1, base - Y(n)), fill: n > 50 ? C.red : C.blue }, svg);
    text(svg, x0, h - 8, '0 s'); text(svg, x1, h - 8, IT.end.toFixed(0) + ' s', { 'text-anchor': 'end' });
    text(svg, x1, h - 8 - 14, '', {}); text(svg, x0 - 40, 12, 'iterations', { fill: C.ink });
    const s = IT.its.map((x) => x[1]).sort((a, b) => a - b), med = s[s.length >> 1], mx = s[s.length - 1], p99 = s[Math.floor(s.length * 0.99)];
    const per = (impl) => { const r = get(impl, 'mpc40'); return r ? r.p50 / S.D.mpc_iters['40'] : NaN; }; const opt = (impl, lab) => (get(impl, 'mpc40') ? `${fmtT(mx * per(impl))} ${lab}` : null);
    $('itNote').textContent = `Over ${s.length} ticks: median ${med} iteration${med === 1 ? '' : 's'}, 99th percentile ${p99}, worst ${mx}. At the measured cost per iteration for N = 40, the worst tick takes about ${[opt('cpp-eigen', 'in C++ with Eigen'), opt('jl-blas', 'in Julia with BLAS'), opt('js-plain', 'in JavaScript'), opt('py-numpy', 'in NumPy')].filter(Boolean).join(', ')}, against a 20 ms budget. Common fixes: cap the iterations and accept a suboptimal answer (real-time iteration schemes do this on purpose), shorten the horizon, or switch to a better-conditioned formulation.`;
  }

  function renderAll() { matrix(); algoSeg(); chart(); hist(); warm(); }
  function meta() {
    const m = S.D.meta || {}, t = m.toolchains || {}, dl = $('metaDl'); dl.textContent = '';
    const rows = [['Result set', m.label || S.D.id], ['Machine', `${m.cpu || '?'}, ${m.logical_cpus || '?'} logical CPUs, ${m.os || ''}${m.github_actions ? ' (GitHub Actions runner)' : ''}`],
      ['C++', [t.gpp, m.flags && m.flags.cpp, t.eigen && 'Eigen ' + t.eigen].filter(Boolean).join(', ')],
      ['Rust', [t.rustc, m.flags && m.flags.rust].filter(Boolean).join(', ')],
      ['Python', `CPython ${t.python || '?'}, NumPy ${t.numpy || '?'}, Numba ${t.numba || '?'}, OSQP ${t.osqp || '?'}, Clarabel ${t.clarabel || '?'}, cvxpy ${t.cvxpy || '?'}`],
      ['Julia', t.julia || 'not measured'], ['JavaScript', `Node ${t.node || '?'} (V8); the page runs the same file`],
      ['MPC iterations', `N = 10: ${S.D.mpc_iters['10']}, N = 20: ${S.D.mpc_iters['20']}, N = 40: ${S.D.mpc_iters['40']} (fixed; within 3×10⁻³ N of the optimum)`],
      ['Measured', [m.date, m.commit && 'commit ' + m.commit].filter(Boolean).join(', ')]];
    if (m.notes) rows.push(['Notes', m.notes]);
    for (const [k, v] of rows) { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd); }
  }
  function dsPicker() {
    const sel = $('dsSel'); if (!sel) return;
    UI.index.then((ix) => {
      sel.textContent = '';
      for (const r of ix) { const o = document.createElement('option'); o.value = r.id; o.textContent = `${r.label} (${r.date}; ${r.languages.join(', ')})`; sel.append(o); }
      sel.value = S.D.id; $('dsBox').hidden = ix.length < 2 && false;
    });
    sel.addEventListener('change', () => UI.loadDs(sel.value));
  }
  function apply(D) {
    S.D = D;
    if (!get(S.impl, S.algo)) { const r = D.runs.filter((x) => x.algo === S.algo).sort((x, y) => x.p50 - y.p50)[0] || D.runs[0]; S.impl = r.impl; S.algo = r.algo; }
    IT = null; $('facts').textContent = ''; facts(); renderAll(); sweep(); loops(); trace(); iters(); meta();
    $('dsNote').textContent = (D.meta && D.meta.notes) || '';
  }

  UI.data.then((D) => {
    apply(D); dsPicker(); UI.onData(apply);
    let rt = 0; const ro = new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => { chart(); hist(); warm(); sweep(); loops(); trace(); iters(); }, 80); });
    ro.observe($('costChart')); ro.observe($('loopSvg'));
    onTheme(() => { renderAll(); sweep(); loops(); trace(); iters(); });
  }).catch((e) => { $('facts').textContent = 'The benchmark data could not be loaded (' + e.message + ').'; });
}
