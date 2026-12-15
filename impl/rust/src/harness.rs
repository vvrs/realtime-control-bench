//! Timing harness, same protocol as the other languages (see docs/methodology.md).
use std::hint::black_box;
use std::io::Write;
use std::time::Instant;

/// One control update: what `bench` times and `check` validates.
pub trait ControlUpdate {
    /// Runs the update once and returns its full output.
    fn update(&mut self) -> &[f64];
}

/// MPPI's noise: random for `bench`, fixed for `check`. Other algorithms have none.
#[derive(Clone, Copy)]
pub enum NoiseKind { Random, Fixed }

#[derive(Clone, Copy)]
pub struct Budget { pub seconds: f64, pub nmax: usize, pub nmin: usize, pub ncold: usize }
impl Budget {
    pub fn full() -> Self { Self { seconds: 2.5, nmax: 5000, nmin: 8, ncold: 40 } }
    pub fn quick() -> Self { Self { seconds: 0.05, nmax: 50, nmin: 3, ncold: 3 } }
}

fn js(v: &[f64]) -> String { v.iter().map(|x| format!("{:.1}", x)).collect::<Vec<_>>().join(",") }

#[allow(clippy::too_many_arguments)]
pub fn bench(out: &mut dyn Write, imp: &str, lib: &str, algo: &str, c: &mut dyn ControlUpdate, b: Budget, batch: usize, scale: f64, nmax: usize) {
    let secs = b.seconds * scale;
    let mut f = || { black_box(c.update()); };
    let mut cold = Vec::new(); let mut acc = 0.0;
    for _ in 0..b.ncold {
        let t = Instant::now(); f(); let d = t.elapsed().as_nanos() as f64;
        cold.push(d); acc += d; if acc > secs * 0.4e9 { break; }
    }
    let mut tail: Vec<f64> = cold[cold.len().saturating_sub(10)..].to_vec();
    tail.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let est = tail[tail.len() / 2].max(1.0);
    let cap = if nmax > 0 { nmax.min(b.nmax) } else { b.nmax };
    let n = ((secs * 1e9 / (est * batch as f64)) as usize).clamp(b.nmin, cap);
    let mut s = Vec::with_capacity(n);
    for _ in 0..n {
        let t = Instant::now();
        for _ in 0..batch { f(); }
        s.push(t.elapsed().as_nanos() as f64 / batch as f64);
    }
    writeln!(out, "{{\"impl\":\"{}\",\"lang\":\"Rust\",\"lib\":\"{}\",\"algo\":\"{}\",\"batch\":{},\"ns\":[{}],\"cold\":[{}]}}", imp, lib, algo, batch, js(&s), js(&cold)).unwrap();
    out.flush().unwrap();
    let mut c = s.clone(); c.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!("  {:15} {:7} n={:5}  p50={:11.3} us  p99={:11.3} us  first={:10.1} us", imp, algo, n, c[n / 2] / 1e3, c[((n as f64 * 0.99) as usize).min(n - 1)] / 1e3, cold[0] / 1e3);
}

/// Runs the control update `bench` times, `calls` times in a row, and records the full output of every call.
pub fn check(out: &mut dyn Write, imp: &str, algo: &str, c: &mut dyn ControlUpdate, calls: usize) {
    let row = |v: &[f64]| format!("[{}]", v.iter().map(|x| format!("{:e}", x)).collect::<Vec<_>>().join(","));
    let vals = (0..calls).map(|_| row(c.update())).collect::<Vec<_>>().join(",");
    writeln!(out, "{{\"impl\":\"{}\",\"lang\":\"Rust\",\"algo\":\"{}\",\"value\":[{}]}}", imp, algo, vals).unwrap();
}
