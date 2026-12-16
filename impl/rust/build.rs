//! Hands the compiler, its flags and the library versions to `rtcb_rs info`.
use std::{env, fs, process::Command};

fn main() {
    let rustc = Command::new(env::var("RUSTC").unwrap()).arg("--version").output().unwrap().stdout;
    println!("cargo:rustc-env=RTCB_RUSTC={}", String::from_utf8(rustc).unwrap().trim());
    let flags = env::var("CARGO_ENCODED_RUSTFLAGS").unwrap_or_default().replace('\u{1f}', " ");
    println!("cargo:rustc-env=RTCB_FLAGS=-C opt-level={} {}", env::var("OPT_LEVEL").unwrap(), flags);
    let lock = fs::read_to_string("Cargo.lock").unwrap();
    for name in ["nalgebra", "rayon"] {
        let version = lock.split(&format!("name = \"{name}\"\nversion = \"")).nth(1).unwrap().split('"').next().unwrap();
        println!("cargo:rustc-env=RTCB_{}={}", name.to_uppercase(), version);
    }
    println!("cargo:rerun-if-changed=Cargo.lock");
}
