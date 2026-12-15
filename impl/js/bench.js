// node bench.js {bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]
// Times site/ctl.js: the exact code the web page runs in the browser, plus a matrix-vector product.
'use strict';
const fs = require('fs');
const path = require('path');
const P = require('../../generated/params.js');
const C = require('../../site/ctl.js');

const args = process.argv.slice(2);
const mode = args[0];
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const quick = args.includes('--quick');
const algos = opt('--algos') ? opt('--algos').split(',') : null;
const impls = opt('--impls') ? opt('--impls').split(',') : null;
const outp = opt('--out') || '-';
const write = outp === '-' ? (s) => process.stdout.write(s) : (s) => fs.appendFileSync(outp, s);
if (outp !== '-' && mode === 'check') fs.writeFileSync(outp, '');

const now = () => Number(process.hrtime.bigint());
const B = quick ? { seconds: 0.05, nmax: 50, nmin: 3, ncold: 3 } : { seconds: 2.5, nmax: 5000, nmin: 8, ncold: 200 };

// Runs the control update `bench` times, `calls` times in a row, and records the full output of every call.
function check(impl, algo, fn, calls) {
  write(JSON.stringify({ impl, lang: 'JavaScript', algo, value: Array.from({ length: calls }, () => Array.from(fn())) }) + '\n');
}

function bench(impl, lib, algo, fn, batch = 1, scale = 1, nmax = 0) {
  const secs = B.seconds * (quick ? 1 : scale);
  const cold = []; let acc = 0;
  for (let i = 0; i < B.ncold; i++) { const t = now(); fn(); const d = now() - t; cold.push(d); acc += d; if (acc > secs * 0.4e9) break; }
  const tail = cold.slice(-10).sort((a, b) => a - b); const est = Math.max(1, tail[tail.length >> 1]);
  const cap = nmax && !quick ? Math.min(nmax, B.nmax) : B.nmax;
  const n = Math.min(cap, Math.max(B.nmin, Math.floor((secs * 1e9) / (est * batch))));
  const s = new Array(n);
  for (let i = 0; i < n; i++) { const t = now(); for (let b = 0; b < batch; b++) fn(); s[i] = (now() - t) / batch; }
  write(JSON.stringify({ impl, lang: 'JavaScript', lib, algo, batch, ns: s.map((v) => +v.toFixed(1)), cold: cold.slice(0, 200) }) + '\n');
  const c = [...s].sort((a, b) => a - b);
  console.log(`  ${impl.padEnd(15)} ${algo.padEnd(7)} n=${String(n).padStart(5)}  p50=${(c[n >> 1] / 1e3).toFixed(3).padStart(11)} us  p99=${(c[Math.min(n - 1, Math.floor(n * 0.99))] / 1e3).toFixed(3).padStart(11)} us  first=${(cold[0] / 1e3).toFixed(1).padStart(10)} us`);
}

const YM = Float64Array.from(P.ymeas), pp = P.pid;
const K12 = Float64Array.from(P.K12.flat()), x12 = Float64Array.from(P.x12), M = P.K12.length, N12 = P.K12[0].length;
const x0 = Float64Array.from(P.x0);
const mpcOf = (N) => { const m = P.mpc[N]; return { m, mpc: C.makeMPC(Float64Array.from(m.H.flat()), Float64Array.from(m.F.flat()), m.L, N, P.umax) }; };

// The fixed noise in place of random draws, starting over at every update.
const fixedNoise = () => { let i = 0; return { normal: () => { const v = P.normals[i % P.normals.length]; i = (i + 1) % (P.mppi.K * P.mppi.N); return v; } }; };

// Matrix-vector product y = A x, A row-major. The page has no such loop, so it lives here.
function matvec(n) {
  const A = Float64Array.from({ length: n * n }, (_, i) => P.normals[i % P.normals.length]), x = Float64Array.from(P.normals.slice(0, n)), y = new Float64Array(n);
  return () => { for (let i = 0; i < n; i++) { let a = 0; const o = i * n; for (let j = 0; j < n; j++) a += A[o + j] * x[j]; y[i] = a; } return y; };
}

// make(noise) returns a control update: a zero-argument function that returns its full output.
// Every output is a typed array that outlives the call, so V8 cannot drop the work that fills it.
const registry = [
  { impl: 'js-plain', lib: 'V8, typed arrays', algo: 'pid', batch: 1000,
    make: () => { const pid = C.makePID(pp), u = new Float64Array(1); let k = 0; return () => { k = (k + 1) & 1023; u[0] = pid.step(1, YM[k], pp.dt); return u; }; } },
  { impl: 'js-plain', lib: 'V8, typed arrays', algo: 'lqr', batch: 1000,
    make: () => { const u = new Float64Array(M), x = Float64Array.from(x12); return () => { x[0] += 1e-300; return C.lqr(K12, x, u, M, N12); }; } },
  ...[10, 20, 40].map((N) => ({ impl: 'js-plain', lib: 'V8, typed arrays', algo: 'mpc' + N,
    make: () => { const { m, mpc } = mpcOf(N); return () => { mpc.solve(x0, m.iters, false); return mpc.u; }; } })),
  { impl: 'js-plain', lib: 'V8, typed arrays', algo: 'mppi', scale: 1.2, nmax: 2000,
    make: (noise) => { const m = C.makeMPPI({ ...P.mppi, umax: P.umax, p: P.cartpole, rng: noise === 'fixed' ? fixedNoise() : null }); return () => { m.solve(x0, false); return m.Un; }; } },
  ...Object.entries(P.mv).map(([n, batch]) => ({ impl: 'js-plain', lib: 'V8, typed arrays', algo: 'mv' + n, batch, scale: 0.2, make: () => matvec(+n) })),
];

if (!['bench', 'check', 'list'].includes(mode)) { console.error('usage: node bench.js {bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]'); process.exit(2); }
for (const r of registry) {
  if ((algos && !algos.includes(r.algo)) || (impls && !impls.includes(r.impl))) continue;
  if (mode === 'list') console.log(`${r.impl.padEnd(14)} ${r.algo.padEnd(7)} ${r.lib}`);
  else if (mode === 'check') check(r.impl, r.algo, r.make('fixed'), P.check_calls[r.algo]);
  else bench(r.impl, r.lib, r.algo, r.make('random'), r.batch || 1, r.scale || 1, r.nmax || 0);
}
