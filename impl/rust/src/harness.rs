//! Timing harness, following the protocol in spec/algorithms.yaml.
use std::hint::black_box;
use std::io::Write;
use std::time::Instant;
use crate::params::Budget;

/// One control update: what `bench` times and `check` validates.
pub trait ControlUpdate {
    /// Runs the update once and returns its full output.
    fn update(&mut self) -> &[f64];
}

/// MPPI's noise: random for `bench`, fixed for `check`. Other algorithms have none.
#[derive(Clone, Copy)]
pub enum NoiseKind { Random, Fixed }

fn js(v: &[f64]) -> String { v.iter().map(|x| format!("{:.1}", x)).collect::<Vec<_>>().join(",") }

pub fn bench(out: &mut dyn Write, imp: &str, algo: &str, c: &mut dyn ControlUpdate, b: &Budget, batch: usize) {
    let mut timed = |calls: usize| {
        let t = Instant::now();
        for _ in 0..calls { black_box(c.update()); }
        t.elapsed().as_nanos() as f64
    };
    let mut cold = Vec::new(); let mut spent = 0.0;
    while cold.len() < b.cold_calls && spent < b.cold_seconds * 1e9 { let d = timed(1); cold.push(d); spent += d; }
    let mut s = Vec::with_capacity(b.max_samples); spent = 0.0;
    while s.len() < b.max_samples && (s.len() < b.min_samples || spent < b.seconds * 1e9) { let d = timed(batch); s.push(d / batch as f64); spent += d; }
    let n = s.len();
    writeln!(out, "{{\"impl\":\"{}\",\"lang\":\"Rust\",\"algo\":\"{}\",\"batch\":{},\"ns\":[{}],\"cold\":[{}]}}", imp, algo, batch, js(&s), js(&cold)).unwrap();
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
