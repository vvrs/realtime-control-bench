//! rtcb_rs {bench,check,list,info} [--quick] [--algos a,b] [--impls x,y] [--out FILE]
#[allow(dead_code)]
#[macro_use]
mod params { include!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../generated/params.rs")); }
mod algorithms;
mod harness;

use algorithms::*;
use harness::{bench, check, ControlUpdate, NoiseKind};
use params::*;
use std::collections::HashSet;
use std::io::Write;

type Make = Box<dyn Fn(NoiseKind) -> Box<dyn ControlUpdate>>;
struct Entry { imp: &'static str, algo: String, make: Make, batch: usize }

fn entry(imp: &'static str, algo: &str, make: impl Fn(NoiseKind) -> Box<dyn ControlUpdate> + 'static) -> Entry {
    Entry { imp, algo: algo.into(), make: Box::new(make), batch: 1 }
}

fn registry() -> Vec<Entry> {
    let mut r = vec![
        Entry { batch: 1000, ..entry("rs-plain", "pid", |_| Box::new(Pid::default())) },
        Entry { batch: 1000, ..entry("rs-plain", "lqr", |_| Box::new(LqrPlain::new())) },
        Entry { batch: 1000, ..entry("rs-nalgebra", "lqr", |_| Box::new(LqrNa::new())) },
    ];
    macro_rules! mpc {
        ($n:literal, $h:ident, $f:ident, $l:ident, $it:ident) => {
            let algo = concat!("mpc", $n);
            r.push(entry("rs-plain", algo, |_| Box::new(MpcPlain::<$n>::new(&$h, &$f, $l, $it))));
            r.push(entry("rs-nalgebra", algo, |_| Box::new(MpcNa::<$n>::new(&$h, &$f, $l, $it))));
        };
    }
    each_horizon!(mpc);
    r.push(entry("rs-plain", "mppi", |noise| Box::new(Mppi::new(noise, false))));
    r.push(entry("rs-rayon", "mppi", |noise| Box::new(Mppi::new(noise, true))));
    for (n, batch) in MV {
        let algo = format!("mv{n}");
        r.push(Entry { batch, ..entry("rs-plain", &algo, move |_| Box::new(MvPlain::new(n))) });
        r.push(Entry { batch, ..entry("rs-nalgebra-dyn", &algo, move |_| Box::new(MvNaDyn::new(n))) });
    }
    r
}

fn check_calls(algo: &str) -> usize {
    CHECK_CALLS.iter().find(|(a, _)| *a == algo).unwrap_or_else(|| panic!("no check entry for {algo} in spec/algorithms.yaml")).1
}

/// What this binary was built with (see build.rs), for the result set's machine.json.
fn info() {
    println!(r#"{{"compiler":"{}","flags":"{}","threads":{},"libraries":{{"nalgebra":"{}","rayon":"{}"}}}}"#,
             env!("RTCB_RUSTC"), env!("RTCB_FLAGS"), rayon::current_num_threads(), env!("RTCB_NALGEBRA"), env!("RTCB_RAYON"));
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 { eprintln!("usage: rtcb_rs {{bench,check,list,info}} [--quick] [--algos a,b] [--impls x,y] [--out FILE]"); std::process::exit(2); }
    let mode = args[1].as_str();
    if mode == "info" { return info(); }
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
    let b = if quick { QUICK } else { FULL };
    for e in registry() {
        if (!algos.is_empty() && !algos.contains(&e.algo)) || (!impls.is_empty() && !impls.contains(e.imp)) { continue; }
        match mode {
            "list" => println!("{:14} {}", e.imp, e.algo),
            "check" => check(&mut *out, e.imp, &e.algo, &mut *(e.make)(NoiseKind::Fixed), check_calls(&e.algo)),
            "bench" => { let mut c = (e.make)(NoiseKind::Random); bench(&mut *out, e.imp, &e.algo, &mut *c, &b, e.batch); }
            _ => { eprintln!("unknown mode {}", mode); std::process::exit(2); }
        }
    }
}
