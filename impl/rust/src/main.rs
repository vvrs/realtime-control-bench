//! rtcb_rs {bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]
#[allow(dead_code)]
mod params { include!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../generated/params.rs")); }
mod algorithms;
mod harness;

use algorithms::*;
use harness::{bench, check, Budget, ControlUpdate, NoiseKind};
use params::*;
use std::collections::HashSet;
use std::io::Write;

type Make = Box<dyn Fn(NoiseKind) -> Box<dyn ControlUpdate>>;
struct Entry { imp: &'static str, lib: &'static str, algo: String, make: Make, batch: usize, scale: f64, nmax: usize }

fn entry(imp: &'static str, lib: &'static str, algo: &str, make: impl Fn(NoiseKind) -> Box<dyn ControlUpdate> + 'static) -> Entry {
    Entry { imp, lib, algo: algo.into(), make: Box::new(make), batch: 1, scale: 1.0, nmax: 0 }
}

fn registry() -> Vec<Entry> {
    let mut r = vec![
        Entry { batch: 1000, ..entry("rs-plain", "plain", "pid", |_| Box::new(Pid::default())) },
        Entry { batch: 1000, ..entry("rs-plain", "plain", "lqr", |_| Box::new(LqrPlain::new())) },
        Entry { batch: 1000, ..entry("rs-nalgebra", "nalgebra", "lqr", |_| Box::new(LqrNa::new())) },
    ];
    macro_rules! mpc {
        ($n:literal, $h:ident, $f:ident, $l:ident, $it:ident, $algo:literal) => {
            r.push(entry("rs-plain", "plain", $algo, |_| Box::new(MpcPlain::<$n>::new(&$h, &$f, $l, $it))));
            r.push(entry("rs-nalgebra", "nalgebra", $algo, |_| Box::new(MpcNa::<$n>::new(&$h, &$f, $l, $it))));
        };
    }
    mpc!(10, H10, F10, L10, IT10, "mpc10");
    mpc!(20, H20, F20, L20, IT20, "mpc20");
    mpc!(40, H40, F40, L40, IT40, "mpc40");
    r.push(Entry { scale: 1.2, nmax: 2000, ..entry("rs-plain", "plain", "mppi", |noise| Box::new(Mppi::new(noise, false))) });
    r.push(Entry { scale: 1.2, nmax: 2000, ..entry("rs-rayon", "rayon, all threads", "mppi", |noise| Box::new(Mppi::new(noise, true))) });
    for (n, batch) in MV {
        let algo = format!("mv{n}");
        r.push(Entry { batch, scale: 0.2, ..entry("rs-plain", "plain", &algo, move |_| Box::new(MvPlain::new(n))) });
        r.push(Entry { batch, scale: 0.2, ..entry("rs-nalgebra-dyn", "nalgebra, dynamic size", &algo, move |_| Box::new(MvNaDyn::new(n))) });
    }
    r
}

fn check_calls(algo: &str) -> usize {
    CHECK_CALLS.iter().find(|(a, _)| *a == algo).unwrap_or_else(|| panic!("no check entry for {algo} in spec/algorithms.yaml")).1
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
        if (!algos.is_empty() && !algos.contains(&e.algo)) || (!impls.is_empty() && !impls.contains(e.imp)) { continue; }
        match mode {
            "list" => println!("{:14} {:7} {}", e.imp, e.algo, e.lib),
            "check" => check(&mut *out, e.imp, &e.algo, &mut *(e.make)(NoiseKind::Fixed), check_calls(&e.algo)),
            "bench" => { let mut c = (e.make)(NoiseKind::Random); bench(&mut *out, e.imp, e.lib, &e.algo, &mut *c, b, e.batch, if quick { 1.0 } else { e.scale }, if quick { 0 } else { e.nmax }); }
            _ => { eprintln!("unknown mode {}", mode); std::process::exit(2); }
        }
    }
}
