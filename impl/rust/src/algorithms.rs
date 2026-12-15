//! Rust implementations: plain arrays, nalgebra (fixed size), rayon.
//! Each one is a struct that implements `ControlUpdate`.
use crate::harness::{ControlUpdate, NoiseKind};
use crate::params::*;
use nalgebra::{DMatrix, DVector, SMatrix, SVector};
use rand::{rngs::SmallRng, SeedableRng};
use rand_distr::{Distribution, Normal};
use rayon::prelude::*;
use std::hint::black_box;

#[inline] pub fn clampd(v: f64, lo: f64, hi: f64) -> f64 { if v < lo { lo } else if v > hi { hi } else { v } }

// ---------------------------------------------------------------- PID
#[derive(Default)]
pub struct Pid { i: f64, ep: f64, df: f64, k: usize, u: [f64; 1] }
impl Pid {
    #[inline] pub fn step(&mut self, r: f64, y: f64) -> f64 {
        let e = r - y;
        self.i = clampd(self.i + e * PID_DT, -PID_IMAX, PID_IMAX);
        let d = (e - self.ep) / PID_DT; self.ep = e;
        self.df = PID_ALPHA * self.df + (1.0 - PID_ALPHA) * d;
        clampd(PID_KP * e + PID_KI * self.i + PID_KD * self.df, -PID_UMAX, PID_UMAX)
    }
}

impl ControlUpdate for Pid {
    fn update(&mut self) -> &[f64] {
        self.k = (self.k + 1) & 1023;
        let y = black_box(YMEAS[self.k]);
        self.u[0] = self.step(1.0, y);
        &self.u
    }
}

// ---------------------------------------------------------------- LQR
pub fn lqr_plain(x: &[f64; LQR_N]) -> [f64; LQR_M] {
    let mut u = [0.0; LQR_M];
    for i in 0..LQR_M { let mut a = 0.0; for j in 0..LQR_N { a += K12[i * LQR_N + j] * x[j]; } u[i] = -a; }
    u
}

pub struct LqrPlain { x: [f64; LQR_N], u: [f64; LQR_M] }
impl LqrPlain { pub fn new() -> Self { Self { x: X12, u: [0.0; LQR_M] } } }
impl ControlUpdate for LqrPlain {
    fn update(&mut self) -> &[f64] { self.u = lqr_plain(black_box(&self.x)); &self.u }
}

fn lqr_nalgebra(k: &SMatrix<f64, LQR_M, LQR_N>, x: &SVector<f64, LQR_N>) -> SVector<f64, LQR_M> { -(k * x) }

pub struct LqrNa { k: SMatrix<f64, LQR_M, LQR_N>, x: SVector<f64, LQR_N>, u: SVector<f64, LQR_M> }
impl LqrNa {
    pub fn new() -> Self { Self { k: SMatrix::from_row_slice(&K12), x: SVector::from_row_slice(&X12), u: SVector::zeros() } }
}
impl ControlUpdate for LqrNa {
    fn update(&mut self) -> &[f64] { self.u = lqr_nalgebra(&self.k, black_box(&self.x)); self.u.as_slice() }
}

// ---------------------------------------------------------------- MPC (condensed QP, FISTA)
pub fn mpc_plain<const N: usize>(h: &[f64], fm: &[f64], l: f64, it: usize) -> [f64; N] {
    let mut f = [0.0; N]; let mut u = [0.0; N]; let mut y = [0.0; N]; let mut un = [0.0; N];
    for i in 0..N { let mut a = 0.0; for j in 0..4 { a += fm[i * 4 + j] * X0[j]; } f[i] = a; }
    let mut t = 1.0f64;
    for _ in 0..it {
        for i in 0..N {
            let hi = &h[i * N..(i + 1) * N];
            let mut g = f[i];
            for j in 0..N { g += hi[j] * y[j]; }
            un[i] = clampd(y[i] - g / l, -UMAX, UMAX);
        }
        let tn = (1.0 + (1.0 + 4.0 * t * t).sqrt()) / 2.0; let c = (t - 1.0) / tn;
        for i in 0..N { y[i] = un[i] + c * (un[i] - u[i]); u[i] = un[i]; }
        t = tn;
    }
    u
}

pub struct MpcPlain<const N: usize> { h: &'static [f64], f: &'static [f64], l: f64, it: usize, u: [f64; N] }
impl<const N: usize> MpcPlain<N> {
    pub fn new(h: &'static [f64], f: &'static [f64], l: f64, it: usize) -> Self { Self { h, f, l, it, u: [0.0; N] } }
}
impl<const N: usize> ControlUpdate for MpcPlain<N> {
    fn update(&mut self) -> &[f64] { self.u = mpc_plain::<N>(black_box(self.h), self.f, self.l, self.it); &self.u }
}

pub struct MpcNa<const N: usize> { h: SMatrix<f64, N, N>, f: SMatrix<f64, N, 4>, l: f64, it: usize, u: SVector<f64, N> }
impl<const N: usize> MpcNa<N> {
    pub fn new(h: &[f64], f: &[f64], l: f64, it: usize) -> Self {
        Self { h: SMatrix::<f64, N, N>::from_row_slice(h), f: SMatrix::<f64, N, 4>::from_row_slice(f), l, it, u: SVector::zeros() }
    }
    fn solve(&self) -> SVector<f64, N> {
        let x0 = SVector::<f64, 4>::from_row_slice(&X0);
        let f = self.f * x0;
        let mut u = SVector::<f64, N>::zeros(); let mut y = u; let mut g = u;
        let mut t = 1.0f64;
        for _ in 0..self.it {
            self.h.mul_to(&y, &mut g); g += f;
            let un = (y - g / self.l).map(|v| clampd(v, -UMAX, UMAX));
            let tn = (1.0 + (1.0 + 4.0 * t * t).sqrt()) / 2.0;
            y = un + (un - u) * ((t - 1.0) / tn); u = un; t = tn;
        }
        u
    }
}

impl<const N: usize> ControlUpdate for MpcNa<N> {
    fn update(&mut self) -> &[f64] { self.u = black_box(&*self).solve(); self.u.as_slice() }
}

// ---------------------------------------------------------------- MPPI
#[inline] pub fn rollout(un: &[f64], e: &[f64]) -> f64 {
    let tot = MC + MP; let pml = MP * LP;
    let (mut x, mut xd, mut th, mut thd) = (X0[0], X0[1], X0[2], X0[3]); let mut c = 0.0;
    for t in 0..MPPI_N {
        let u = clampd(un[t] + e[t], -UMAX, UMAX);
        let (st, ct) = th.sin_cos();
        let tmp = (u + pml * thd * thd * st) / tot;
        let tha = (G * st - ct * tmp) / (LP * (4.0 / 3.0 - MP * ct * ct / tot));
        let xa = tmp - pml * tha * ct / tot;
        x += MPPI_DT * xd; xd += MPPI_DT * xa; th += MPPI_DT * thd; thd += MPPI_DT * tha;
        c += MPPI_W[0] * x * x + MPPI_W[1] * xd * xd + MPPI_W[2] * th * th + MPPI_W[3] * thd * thd + MPPI_R * u * u;
    }
    c
}

/// Where MPPI's perturbations come from, chosen before timing starts. `Seeded` gives every rollout its own generator, so
/// rollouts can be drawn in parallel.
enum NoiseSource { Sequential(SmallRng), Seeded(SmallRng), Fixed }

fn draw(e: &mut [f64], rng: &mut SmallRng) {
    let nd = Normal::new(0.0, MPPI_SIGMA).unwrap();
    for v in e.iter_mut() { *v = nd.sample(rng); }
}
fn fixed(e: &mut [f64], k: usize) {
    for (t, v) in e.iter_mut().enumerate() { *v = MPPI_SIGMA * NORMALS[(k * MPPI_N + t) % NORMALS.len()]; }
}

pub struct Mppi { un: Vec<f64>, e: Vec<f64>, s: Vec<f64>, noise: NoiseSource, par: bool }
impl Mppi {
    pub fn new(noise: NoiseKind, par: bool) -> Self {
        let rng = SmallRng::seed_from_u64(1);
        let noise = match (noise, par) {
            (NoiseKind::Fixed, _) => NoiseSource::Fixed,
            (NoiseKind::Random, true) => NoiseSource::Seeded(rng),
            (NoiseKind::Random, false) => NoiseSource::Sequential(rng),
        };
        Self { un: vec![0.0; MPPI_N], e: vec![0.0; MPPI_K * MPPI_N], s: vec![0.0; MPPI_K], noise, par }
    }
    fn rollouts(&mut self) {
        let un = &self.un;
        // One seed per update; None unless rollouts have their own generators.
        let seed: Option<u64> = if let NoiseSource::Seeded(rng) = &mut self.noise { Some(rand::Rng::r#gen(rng)) } else { None };
        if self.par {
            self.e.par_chunks_mut(MPPI_N).zip(self.s.par_iter_mut()).enumerate().for_each(|(k, (ek, sk))| {
                match seed {
                    Some(seed) => draw(ek, &mut SmallRng::seed_from_u64(seed ^ (k as u64).wrapping_mul(0x9E3779B97F4A7C15))),
                    None => fixed(ek, k),
                }
                *sk = rollout(un, ek);
            });
        } else {
            for (k, (ek, sk)) in self.e.chunks_mut(MPPI_N).zip(self.s.iter_mut()).enumerate() {
                match &mut self.noise { NoiseSource::Sequential(rng) => draw(ek, rng), _ => fixed(ek, k) }
                *sk = rollout(un, ek);
            }
        }
    }
}
impl ControlUpdate for Mppi {
    fn update(&mut self) -> &[f64] {
        self.rollouts();
        let smin = self.s.iter().cloned().fold(f64::INFINITY, f64::min);
        let w: Vec<f64> = self.s.iter().map(|s| (-(s - smin) / MPPI_LAMBDA).exp()).collect();
        let ws: f64 = w.iter().sum();
        for t in 0..MPPI_N {
            let mut a = 0.0;
            for k in 0..MPPI_K { a += w[k] * self.e[k * MPPI_N + t]; }
            self.un[t] = clampd(self.un[t] + a / ws, -UMAX, UMAX);
        }
        &self.un
    }
}

// ---------------------------------------------------------------- matrix-vector product y = A x, size known only at run time
pub struct MvPlain { n: usize, a: Vec<f64>, x: Vec<f64>, y: Vec<f64> } // a is row-major
impl MvPlain {
    pub fn new(n: usize) -> Self { Self { n, a: (0..n * n).map(|i| NORMALS[i % NORMALS.len()]).collect(), x: NORMALS[..n].to_vec(), y: vec![0.0; n] } }
}
impl ControlUpdate for MvPlain {
    fn update(&mut self) -> &[f64] {
        let (n, x) = (self.n, &black_box(&self.x)[..self.n]);
        for i in 0..n {
            let row = &self.a[i * n..(i + 1) * n];
            let mut a = 0.0;
            for j in 0..n { a += row[j] * x[j]; }
            self.y[i] = a;
        }
        &self.y
    }
}

pub struct MvNaDyn { a: DMatrix<f64>, x: DVector<f64>, y: DVector<f64> }
impl MvNaDyn {
    pub fn new(n: usize) -> Self {
        Self { a: DMatrix::from_fn(n, n, |i, j| NORMALS[(i * n + j) % NORMALS.len()]), x: DVector::from_row_slice(&NORMALS[..n]), y: DVector::zeros(n) }
    }
}
impl ControlUpdate for MvNaDyn {
    fn update(&mut self) -> &[f64] { self.a.mul_to(black_box(&self.x), &mut self.y); self.y.as_slice() }
}
