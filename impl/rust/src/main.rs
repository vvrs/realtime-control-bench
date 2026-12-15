//! rtcb_rs {bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]
#[allow(dead_code)]
mod params { include!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../generated/params.rs")); }
mod algorithms;
mod harness;

use algorithms::*;
use harness::{bench, check, Budget};
use nalgebra::{SMatrix, SVector};
use params::*;
use std::collections::HashSet;
use std::hint::black_box;
use std::io::Write;

type Make = Box<dyn Fn() -> Box<dyn FnMut()>>;
type Check = Box<dyn Fn() -> Vec<f64>>;
struct Entry { imp: &'static str, lib: &'static str, algo: &'static str, make: Make, check: Check, batch: usize, scale: f64, nmax: usize }

macro_rules! entry {
    ($imp:expr, $lib:expr, $algo:expr, $make:expr, $check:expr) => { entry!($imp, $lib, $algo, $make, $check, 1, 1.0, 0) };
    ($imp:expr, $lib:expr, $algo:expr, $make:expr, $check:expr, $batch:expr, $scale:expr, $nmax:expr) => {
        Entry { imp: $imp, lib: $lib, algo: $algo, make: Box::new($make), check: Box::new($check), batch: $batch, scale: $scale, nmax: $nmax }
    };
}

macro_rules! mpc_entries {
    ($r:ident, $n:literal, $h:ident, $f:ident, $l:ident, $it:ident, $algo:literal) => {
        $r.push(entry!("rs-plain", "plain", $algo, || Box::new(|| { black_box(mpc_plain::<$n>(black_box(&$h), &$f, $l, $it)); }) as Box<dyn FnMut()>,
            || mpc_plain::<$n>(&$h, &$f, $l, $it).to_vec()));
        $r.push(entry!("rs-nalgebra", "nalgebra", $algo, || { let m = MpcNa::<$n>::new(&$h, &$f, $l, $it); Box::new(move || { black_box(black_box(&m).solve()); }) as Box<dyn FnMut()> },
            || MpcNa::<$n>::new(&$h, &$f, $l, $it).solve().iter().cloned().collect()));
    };
}

fn registry() -> Vec<Entry> {
    let mut r: Vec<Entry> = Vec::new();
    r.push(entry!("rs-plain", "plain", "pid",
        || { let mut p = Pid::default(); Box::new(move || { p.k = (p.k + 1) & 1023; let y = black_box(YMEAS[p.k]); black_box(p.step(1.0, y)); }) as Box<dyn FnMut()> },
        || { let mut p = Pid::default(); let (mut u, mut s) = (0.0, 0.0); for k in 1..=1000 { u = p.step(1.0, YMEAS[k & 1023]); s += u; } vec![u, s] }, 1000, 1.0, 0));
    r.push(entry!("rs-plain", "plain", "lqr",
        || { let x = X12; Box::new(move || { black_box(lqr_plain(black_box(&x))); }) as Box<dyn FnMut()> },
        || lqr_plain(&X12).to_vec(), 1000, 1.0, 0));
    r.push(entry!("rs-nalgebra", "nalgebra", "lqr",
        || { let k = SMatrix::<f64, LQR_M, LQR_N>::from_row_slice(&K12); let x = SVector::<f64, LQR_N>::from_row_slice(&X12); Box::new(move || { black_box(lqr_nalgebra(&k, black_box(&x))); }) as Box<dyn FnMut()> },
        || { let k = SMatrix::<f64, LQR_M, LQR_N>::from_row_slice(&K12); let x = SVector::<f64, LQR_N>::from_row_slice(&X12); lqr_nalgebra(&k, &x).iter().cloned().collect() }, 1000, 1.0, 0));
    mpc_entries!(r, 10, H10, F10, L10, IT10, "mpc10");
    mpc_entries!(r, 20, H20, F20, L20, IT20, "mpc20");
    mpc_entries!(r, 40, H40, F40, L40, IT40, "mpc40");
    let nominal = || { let z = vec![0.0; MPPI_N]; vec![rollout(&z, &z)] };
    r.push(entry!("rs-plain", "plain", "mppi", || { let mut m = Mppi::new(false); Box::new(move || { black_box(m.solve()); }) as Box<dyn FnMut()> }, nominal, 1, 1.2, 2000));
    r.push(entry!("rs-rayon", "rayon, all threads", "mppi", || { let mut m = Mppi::new(true); Box::new(move || { black_box(m.solve()); }) as Box<dyn FnMut()> }, nominal, 1, 1.2, 2000));
    r
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 { eprintln!("usage: rtcb_rs {{bench,check,list}} [--quick] [--algos a,b] [--impls x,y] [--out FILE]"); std::process::exit(2); }
    let mode = args[1].as_str();
    let (mut quick, mut algos, mut impls, mut outp) = (false, HashSet::new(), HashSet::new(), String::from("-"));
    let mut i = 2;
    let split = |s: &str| s.split(',').filter(|x| !x.is_empty()).map(String::from).collect::<HashSet<_>>();
    while i < args.len() {
        match args[i].as_str() {
            "--quick" => quick = true,
            "--algos" => { i += 1; algos = split(&args[i]); }
            "--impls" => { i += 1; impls = split(&args[i]); }
            "--out" => { i += 1; outp = args[i].clone(); }
            _ => {}
        }
        i += 1;
    }
    let mut out: Box<dyn Write> = if outp == "-" { Box::new(std::io::stdout()) } else {
        Box::new(std::fs::OpenOptions::new().create(true).write(true).append(mode == "bench").truncate(mode != "bench").open(&outp).expect("open output"))
    };
    let b = if quick { Budget::quick() } else { Budget::full() };
    for e in registry() {
        if (!algos.is_empty() && !algos.contains(e.algo)) || (!impls.is_empty() && !impls.contains(e.imp)) { continue; }
        match mode {
            "list" => println!("{:14} {:7} {}", e.imp, e.algo, e.lib),
            "check" => check(&mut *out, e.imp, e.algo, &(e.check)()),
            "bench" => { let mut f = (e.make)(); bench(&mut *out, e.imp, e.lib, e.algo, &mut *f, b, e.batch, if quick { 1.0 } else { e.scale }, if quick { 0 } else { e.nmax }); }
            _ => { eprintln!("unknown mode {}", mode); std::process::exit(2); }
        }
    }
}
