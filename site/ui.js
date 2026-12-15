// Shared drawing helpers: theme colours, canvases that track their size, log scales, formatting,
// the cart-pole renderer and the scrolling timeline ("tape") recorder.
(function (root) {
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const probe = document.createElement('span'); probe.style.display = 'none'; document.body.appendChild(probe);
  const C = {};
  const names = ['bg', 'ink', 'mut', 'line', 'soft', 'blue', 'red', 'amber', 'teal', 'rust', 'mustard', 'plum', 'card'];
  const listeners = [];
  function readColors() {
    for (const n of names) { probe.style.color = `var(--${n})`; C[n] = getComputedStyle(probe).color; }
    listeners.forEach((f) => f());
  }
  readColors();
  new MutationObserver(readColors).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors);
  const onTheme = (f) => listeners.push(f);
  // sky -> teal -> deep green-teal gradient used for heat colours
  const STOPS = [[0, [222, 241, 240]], [0.3, [126, 200, 227]], [0.65, [10, 143, 134]], [1, [13, 74, 69]]];
  const ramp = (t) => { t = Math.max(0, Math.min(1, t)); let i = 1; while (i < STOPS.length - 1 && STOPS[i][0] < t) i++; const [t0, a] = STOPS[i - 1], [t1, b] = STOPS[i]; const f = (t - t0) / (t1 - t0 || 1); return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(',')})`; };
  const alpha = (col, a) => { const m = col.match(/[\d.]+/g); return m ? `rgba(${m[0]},${m[1]},${m[2]},${a})` : col; };

  // canvas that keeps its backing store in sync with its CSS size; draw(ctx, w, h)
  function canvas(el, draw) {
    const o = { el, ctx: el.getContext('2d'), w: 0, h: 0, draw };
    o.resize = () => { const r = el.getBoundingClientRect(); const d = Math.min(2, window.devicePixelRatio || 1); o.w = r.width; o.h = r.height; el.width = Math.max(1, Math.round(r.width * d)); el.height = Math.max(1, Math.round(r.height * d)); o.ctx.setTransform(d, 0, 0, d, 0, 0); o.render(); };
    o.render = () => { if (o.w > 0 && o.draw) { o.ctx.clearRect(0, 0, o.w, o.h); o.draw(o.ctx, o.w, o.h); } };
    const ro = new ResizeObserver(o.resize); ro.observe(el);
    onTheme(o.render);
    return o;
  }

  // run fn(dtSeconds) every frame while el is on screen
  const tickers = [];
  function animate(el, fn) {
    const t = { el, fn, vis: false }; tickers.push(t);
    const io = new IntersectionObserver((es) => { for (const e of es) t.vis = e.isIntersecting; }, { rootMargin: '100px' });
    io.observe(el); return t;
  }
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    for (const t of tickers) if (t.vis) { try { t.fn(dt); } catch (e) { console.error(e); } }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  const logMap = (v, a, b, p0, p1) => p0 + ((Math.log10(v) - Math.log10(a)) / (Math.log10(b) - Math.log10(a))) * (p1 - p0);
  const lin = (v, a, b, p0, p1) => p0 + ((v - a) / (b - a)) * (p1 - p0);
  // slider 0..1000 -> value on a log scale
  const logSlider = (s, a, b) => a * Math.pow(b / a, s / 1000);
  const logSliderInv = (v, a, b) => (1000 * Math.log(v / a)) / Math.log(b / a);

  function fmtT(ns) { // nanoseconds -> human
    if (!isFinite(ns)) return '–';
    if (ns < 1000) return (ns < 10 ? ns.toFixed(1) : Math.round(ns)) + ' ns';
    if (ns < 1e6) { const u = ns / 1e3; return (u < 10 ? u.toFixed(2) : u < 100 ? u.toFixed(1) : Math.round(u)) + ' µs'; }
    if (ns < 1e9) { const m = ns / 1e6; return (m < 10 ? m.toFixed(2) : m < 100 ? m.toFixed(1) : Math.round(m)) + ' ms'; }
    return (ns / 1e9).toFixed(2) + ' s';
  }
  const fmtS = (s) => fmtT(s * 1e9);
  const fmtHz = (f) => (f >= 100 ? Math.round(f) : f >= 10 ? f.toFixed(0) : f.toFixed(1)) + ' Hz';

  function tex() {
    if (!root.katex) return;
    for (const el of document.querySelectorAll('[data-tex]')) {
      try { root.katex.render(el.dataset.tex, el, { displayMode: !!el.dataset.display, throwOnError: false }); } catch (e) { el.textContent = el.dataset.tex; }
    }
  }

  // ---------- cart-pole renderer ----------
  // opts: {ghost:[x,th], F, fell, track, umax}
  function drawCartPole(ctx, w, h, x, opts = {}) {
    const track = opts.track || 2.4;
    const sc = Math.min((w - 24) / (2 * track + 0.7), (h - 14) / 1.45);
    const cx = w / 2, floor = h - 16 - 0.12 * sc;
    const X = (m) => cx + m * sc;
    // floor and rail
    ctx.fillStyle = alpha(C.ink, 0.06); ctx.fillRect(X(-track - 0.3), floor + 0.1 * sc, (2 * track + 0.6) * sc, 3);
    ctx.strokeStyle = C.mut; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X(-track - 0.25), floor); ctx.lineTo(X(track + 0.25), floor); ctx.stroke();
    ctx.fillStyle = C.mut; for (const s of [-1, 1]) ctx.fillRect(X(s * (track + 0.25)) - 3, floor - 0.22 * sc, 6, 0.22 * sc);
    // ticks every 0.5 m
    ctx.fillStyle = alpha(C.mut, 0.6); for (let m = -Math.floor(track * 2) / 2; m <= track + 1e-9; m += 0.5) ctx.fillRect(X(m) - 0.5, floor + 4, 1, Math.abs(m % 1) < 1e-9 ? 7 : 4);
    const cw = 0.5 * sc, ch = 0.22 * sc, cy = floor - 0.06 * sc - ch;
    // cart shadow
    ctx.fillStyle = alpha(C.ink, 0.1); ctx.beginPath(); ctx.ellipse(X(x[0]), floor + 2, cw * 0.55, 4, 0, 0, Math.PI * 2); ctx.fill();
    const L = 1.0 * sc;
    const pole = (px, th, style) => { const bx = X(px), by = cy + ch * 0.25; const tx = bx + L * Math.sin(th), ty = by - L * Math.cos(th); style(bx, by, tx, ty); };
    if (opts.ghost) pole(opts.ghost[0], opts.ghost[1], (bx, by, tx, ty) => { ctx.setLineDash([6, 5]); ctx.strokeStyle = alpha(C.blue, 0.75); ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke(); ctx.setLineDash([]); ctx.beginPath(); ctx.arc(tx, ty, 0.055 * sc, 0, 7); ctx.stroke(); });
    // cart body with light top edge
    const bx0 = X(x[0]) - cw / 2;
    ctx.fillStyle = C.ink; roundRect(ctx, bx0, cy, cw, ch, 6); ctx.fill();
    ctx.fillStyle = alpha(C.bg, 0.25); ctx.fillRect(bx0 + 6, cy + 3, cw - 12, 2);
    ctx.fillStyle = C.bg; for (const s of [-0.28, 0.28]) { ctx.beginPath(); ctx.arc(X(x[0]) + s * cw, cy + ch, 0.06 * sc, 0, 7); ctx.fill(); ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.stroke(); }
    // force arrow
    if (opts.F && !opts.fell) {
      const umax = opts.umax || 20, len = (opts.F / umax) * 0.9 * sc, y = cy + ch / 2, sx = X(x[0]) + Math.sign(opts.F) * cw / 2;
      if (Math.abs(len) > 2) { ctx.strokeStyle = C.amber; ctx.fillStyle = C.amber; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(sx, y); ctx.lineTo(sx + len, y); ctx.stroke(); const d = Math.sign(len); ctx.beginPath(); ctx.moveTo(sx + len + d * 9, y); ctx.lineTo(sx + len - d * 2, y - 7); ctx.lineTo(sx + len - d * 2, y + 7); ctx.fill(); }
    }
    pole(x[0], x[2], (bx, by, tx, ty) => { ctx.strokeStyle = opts.fell ? C.red : C.blue; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke(); ctx.lineCap = 'butt'; ctx.fillStyle = opts.fell ? C.red : C.blue; ctx.beginPath(); ctx.arc(tx, ty, 0.065 * sc, 0, 7); ctx.fill(); ctx.fillStyle = alpha(C.bg, 0.5); ctx.beginPath(); ctx.arc(tx - 0.02 * sc, ty - 0.02 * sc, 0.022 * sc, 0, 7); ctx.fill(); ctx.fillStyle = C.bg; ctx.beginPath(); ctx.arc(bx, by, 4, 0, 7); ctx.fill(); });
  }
  function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

  // ---------- recorder for timelines ----------
  function recorder(K, keep = 3) {
    const r = { st: [], ticks: [], apps: [], keep, K, lastStateT: -1 };
    r.tick = (t, c, T) => { r.ticks.push({ t, c, T, x: null }); };
    r.apply = (t, F, t0) => { r.apps.push({ t, F, t0 }); };
    r.state = (t, x, F) => {
      if (t - r.lastStateT < 0.002) { if (r.ticks.length && r.ticks[r.ticks.length - 1].x === null) r.ticks[r.ticks.length - 1].x = x.slice(); return; }
      r.lastStateT = t; const k = r.K; const ideal = k ? -(k[0] * x[0] + k[1] * x[1] + k[2] * x[2] + k[3] * x[3]) : 0;
      r.st.push([t, x[0], x[2], F, ideal]);
      if (r.ticks.length && r.ticks[r.ticks.length - 1].x === null) r.ticks[r.ticks.length - 1].x = x.slice();
    };
    r.prune = (now) => { const c = now - r.keep; while (r.st.length && r.st[0][0] < c) r.st.shift(); while (r.ticks.length > 2 && r.ticks[1].t < c) r.ticks.shift(); while (r.apps.length > 2 && r.apps[1].t < c) r.apps.shift(); };
    r.clear = () => { r.st.length = 0; r.ticks.length = 0; r.apps.length = 0; r.lastStateT = -1; };
    return r;
  }

  // tape: three lanes (angle with samples, compute blocks, force staircase), last `win` seconds
  function drawTape(ctx, w, h, rec, now, win, o = {}) {
    const padL = 64, padR = 8, x0 = padL, x1 = w - padR;
    const X = (t) => x1 - ((now - t) / win) * (x1 - x0);
    const lanes = o.lanes || [0.42, 0.2, 0.38];
    const tops = [6]; for (let i = 0; i < lanes.length; i++) tops.push(tops[i] + lanes[i] * (h - 12));
    ctx.font = '12px Roboto, sans-serif'; ctx.textBaseline = 'middle'; ctx.fillStyle = C.mut;
    // adaptive vertical scales, smoothed so they don't jump
    let am = 0, fm = 0; for (const s of rec.st) if (X(s[0]) >= x0) { am = Math.max(am, Math.abs(s[2])); fm = Math.max(fm, Math.abs(s[3])); }
    am = Math.max(o.angMin || 0.015, am * 1.15); fm = Math.max(o.fMin || 0.5, fm * 1.1);
    o._a = o._a ? o._a + (am - o._a) * (am > o._a ? 0.5 : 0.04) : am; o._f = o._f ? o._f + (fm - o._f) * (fm > o._f ? 0.5 : 0.04) : fm;
    o.angMax = o._a; o.fMax = o._f;
    const labels = o.labels || ['angle', 'compute', 'force'];
    const subs = ['±' + (o._a * 180 / Math.PI).toFixed(o._a < 0.05 ? 1 : 0) + '°', '', '±' + (o._f < 2 ? o._f.toFixed(1) : Math.round(o._f)) + ' N'];
    for (let i = 0; i < labels.length; i++) { const ym = (tops[i] + tops[i + 1]) / 2; ctx.fillStyle = C.mut; ctx.fillText(labels[i], 4, subs[i] ? ym - 7 : ym); if (subs[i]) { ctx.fillStyle = alpha(C.mut, 0.8); ctx.font = '11px Roboto, sans-serif'; ctx.fillText(subs[i], 4, ym + 8); ctx.font = '12px Roboto, sans-serif'; } }
    ctx.strokeStyle = C.line; ctx.lineWidth = 1;
    for (let i = 1; i < 3; i++) { ctx.beginPath(); ctx.moveTo(x0, tops[i]); ctx.lineTo(x1, tops[i]); ctx.stroke(); }
    // sample instants
    for (const tk of rec.ticks) { const x = X(tk.t); if (x < x0) continue; ctx.strokeStyle = alpha(C.blue, 0.16); ctx.beginPath(); ctx.moveTo(x, tops[0]); ctx.lineTo(x, tops[3]); ctx.stroke(); }
    // angle trace
    const a0 = tops[0], a1 = tops[1], amid = (a0 + a1) / 2, ascale = (a1 - a0) / 2 / (o.angMax || 0.25);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 1.6; ctx.beginPath(); let first = true;
    for (const s of rec.st) { const x = X(s[0]); if (x < x0) continue; const y = Math.max(a0, Math.min(a1, amid - s[2] * ascale)); if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y); }
    ctx.stroke();
    ctx.fillStyle = C.blue; for (const tk of rec.ticks) { if (!tk.x) continue; const x = X(tk.t); if (x < x0) continue; ctx.beginPath(); ctx.arc(x, Math.max(a0, Math.min(a1, amid - tk.x[2] * ascale)), 3, 0, 7); ctx.fill(); }
    // compute blocks
    const c0 = tops[1] + 4, c1 = tops[2] - 4;
    for (const tk of rec.ticks) { const xa = X(tk.t), xb = X(tk.t + tk.c); if (xb < x0) continue; const miss = tk.c > tk.T; ctx.fillStyle = miss ? C.red : C.amber; ctx.fillRect(Math.max(x0, xa), c0, Math.max(1.5, xb - Math.max(x0, xa)), c1 - c0); }
    // force staircase
    const f0 = tops[2], f1 = tops[3], fmid = (f0 + f1) / 2, fs = (f1 - f0) / 2 / (o.fMax || 20);
    ctx.strokeStyle = alpha(C.mut, 0.5); ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(x0, fmid); ctx.lineTo(x1, fmid); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = C.blue; ctx.lineWidth = 2; ctx.beginPath(); first = true; let prevY = fmid;
    for (const s of rec.st) { const x = X(s[0]); if (x < x0) continue; const y = Math.max(f0, Math.min(f1, fmid - s[3] * fs)); if (first) { ctx.moveTo(x, y); first = false; } else { ctx.lineTo(x, prevY); ctx.lineTo(x, y); } prevY = y; }
    ctx.stroke();
  }

  const $ = (id) => document.getElementById(id);
  const radio = (name) => (document.querySelector(`input[name=${name}]:checked`) || {}).value;
  const onRadio = (name, f) => document.querySelectorAll(`input[name=${name}]`).forEach((i) => i.addEventListener('change', () => f(i.value)));
  const tip = { el: $('tip'), show(e, html) { this.el.textContent = ''; this.el.append(...html); this.el.style.opacity = 1; const x = Math.min(innerWidth - 270, e.clientX + 14); this.el.style.left = x + 'px'; this.el.style.top = e.clientY + 14 + 'px'; }, hide() { this.el.style.opacity = 0; } };
  const txt = (s) => document.createTextNode(s);
  const br = () => document.createElement('br');

  // Result sets: data/index.json lists runs; data/<id>.json holds one. Views subscribe with onData.
  const dsListeners = [];
  const getJSON = (p) => fetch(p).then((r) => { if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); });
  const index = getJSON('data/index.json');
  const loadDs = (id) => getJSON('data/' + encodeURIComponent(id) + '.json').then((d) => { for (const f of dsListeners) { try { f(d); } catch (e) { console.error(e); } } return d; });
  const data = index.then((ix) => getJSON('data/' + encodeURIComponent((ix.find((r) => r.default) || ix[0]).id) + '.json'));
  const onData = (f) => dsListeners.push(f);
  root.UI = { data, index, loadDs, onData, ramp, RM, C, alpha, onTheme, canvas, animate, logMap, lin, logSlider, logSliderInv, fmtT, fmtS, fmtHz, tex, drawCartPole, roundRect, recorder, drawTape, $, radio, onRadio, tip, txt, br };
})(window);
