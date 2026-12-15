//! Rust implementations: plain arrays, nalgebra (fixed size), rayon.
use crate::params::*;
use nalgebra::{SMatrix, SVector};
use rand::SeedableRng;
use rand_distr::{Distribution, Normal};
use rayon::prelude::*;

#[inline] pub fn clampd(v: f64, lo: f64, hi: f64) -> f64 { if v < lo { lo } else if v > hi { hi } else { v } }

// ---------------------------------------------------------------- PID
#[derive(Default)]
pub struct Pid { i: f64, ep: f64, df: f64, pub k: usize }
impl Pid {
    #[inline] pub fn step(&mut self, r: f64, y: f64) -> f64 {
        let e = r - y;
        self.i = clampd(self.i + e * PID_DT, -PID_IMAX, PID_IMAX);
        let d = (e - self.ep) / PID_DT; self.ep = e;
        self.df = PID_ALPHA * self.df + (1.0 - PID_ALPHA) * d;
        clampd(PID_KP * e + PID_KI * self.i + PID_KD * self.df, -PID_UMAX, PID_UMAX)
    }
}

// ---------------------------------------------------------------- LQR
pub fn lqr_plain(x: &[f64; LQR_N]) -> [f64; LQR_M] {
    let mut u = [0.0; LQR_M];
    for i in 0..LQR_M { let mut a = 0.0; for j in 0..LQR_N { a += K12[i * LQR_N + j] * x[j]; } u[i] = -a; }
    u
}
pub fn lqr_nalgebra(k: &SMatrix<f64, LQR_M, LQR_N>, x: &SVector<f64, LQR_N>) -> SVector<f64, LQR_M> { -(k * x) }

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

pub struct MpcNa<const N: usize> { h: SMatrix<f64, N, N>, f: SMatrix<f64, N, 4>, l: f64, it: usize }
impl<const N: usize> MpcNa<N> {
    pub fn new(h: &[f64], f: &[f64], l: f64, it: usize) -> Self {
        Self { h: SMatrix::<f64, N, N>::from_row_slice(h), f: SMatrix::<f64, N, 4>::from_row_slice(f), l, it }
    }
    pub fn solve(&self) -> SVector<f64, N> {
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

pub struct Mppi { un: Vec<f64>, e: Vec<f64>, s: Vec<f64>, rng: rand::rngs::SmallRng, par: bool }
impl Mppi {
    pub fn new(par: bool) -> Self { Self { un: vec![0.0; MPPI_N], e: vec![0.0; MPPI_K * MPPI_N], s: vec![0.0; MPPI_K], rng: rand::rngs::SmallRng::seed_from_u64(1), par } }
    pub fn solve(&mut self) -> f64 {
        let nd = Normal::new(0.0, MPPI_SIGMA).unwrap();
        let un = &self.un;
        if self.par {
            let seed: u64 = rand::Rng::r#gen(&mut self.rng);
            self.e.par_chunks_mut(MPPI_N).zip(self.s.par_iter_mut()).enumerate().for_each(|(k, (ek, sk))| {
                let mut r = rand::rngs::SmallRng::seed_from_u64(seed ^ (k as u64).wrapping_mul(0x9E3779B97F4A7C15));
                for v in ek.iter_mut() { *v = nd.sample(&mut r); }
                *sk = rollout(un, ek);
            });
        } else {
            for k in 0..MPPI_K {
                let ek = &mut self.e[k * MPPI_N..(k + 1) * MPPI_N];
                for v in ek.iter_mut() { *v = nd.sample(&mut self.rng); }
                self.s[k] = rollout(un, ek);
            }
        }
        let smin = self.s.iter().cloned().fold(f64::INFINITY, f64::min);
        let w: Vec<f64> = self.s.iter().map(|s| (-(s - smin) / MPPI_LAMBDA).exp()).collect();
        let ws: f64 = w.iter().sum();
        for t in 0..MPPI_N { let mut a = 0.0; for k in 0..MPPI_K { a += w[k] * self.e[k * MPPI_N + t]; } self.un[t] += a / ws; }
        self.un[0]
    }
}
