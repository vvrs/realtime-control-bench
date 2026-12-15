// C++ implementations: plain loops, Eigen (fixed and dynamic size), OpenMP.
// Each one is a struct whose update() runs one control update and returns its full output.
#pragma once
#include <Eigen/Dense>
#include <algorithm>
#include <cmath>
#include <iterator>
#include <memory>
#include <random>
#include <vector>
#ifdef _OPENMP
#include <omp.h>
#endif
#include "harness.hpp"
#include "params.h"

namespace rtcb {
using namespace params;
inline double clampd(double v, double lo, double hi) { return v < lo ? lo : (v > hi ? hi : v); }

// ------------------------------------------------------------------ PID
struct PID {
  double i = 0, ep = 0, df = 0; int k = 0;
  double step(double r, double y) {
    const double e = r - y;
    i = clampd(i + e * PID_DT, -PID_IMAX, PID_IMAX);
    const double d = (e - ep) / PID_DT; ep = e;
    df = PID_ALPHA * df + (1 - PID_ALPHA) * d;
    return clampd(PID_KP * e + PID_KI * i + PID_KD * df, -PID_UMAX, PID_UMAX);
  }
};

struct PidPlain {
  PID pid; double u = 0;
  Output update() {
    pid.k = (pid.k + 1) & 1023; double y = YMEAS[pid.k]; escape(&y);
    u = pid.step(1.0, y);
    return {&u, 1};
  }
};

// ------------------------------------------------------------------ LQR (u = -K x)
inline void lqr_plain(const double* x, double* u) {
  for (int i = 0; i < LQR_M; i++) { double a = 0; for (int j = 0; j < LQR_N; j++) a += K12[i * LQR_N + j] * x[j]; u[i] = -a; }
}

struct LqrPlain {
  std::vector<double> x = std::vector<double>(X12, X12 + LQR_N); double u[LQR_M];
  Output update() {
    escape(x.data());
    double un[LQR_M]; lqr_plain(x.data(), un);  // a local: the compiler knows it cannot overlap x
    std::copy(un, un + LQR_M, u);
    return {u, LQR_M};
  }
};

using GainMap = Eigen::Map<const Eigen::Matrix<double, LQR_M, LQR_N, Eigen::RowMajor>>;
using StateMap = Eigen::Map<const Eigen::Matrix<double, LQR_N, 1>>;

struct LqrEigen {
  Eigen::Matrix<double, LQR_M, LQR_N, Eigen::RowMajor> K = GainMap(K12); Eigen::Matrix<double, LQR_N, 1> x = StateMap(X12);
  Eigen::Matrix<double, LQR_M, 1> u;
  Output update() { escape(x.data()); u = -K * x; return {u.data(), LQR_M}; }
};

struct LqrEigenDyn {  // the result is a new vector every call (a common pattern)
  Eigen::MatrixXd K = GainMap(K12); Eigen::VectorXd x = StateMap(X12), u;
  Output update() { escape(x.data()); Eigen::VectorXd un = -K * x; u.swap(un); return {u.data(), LQR_M}; }
};

// ------------------------------------------------------------------ MPC: condensed QP, FISTA, fixed iterations
template <int N> void mpc_plain(const double* H, const double* F, double L, int it, double* u) {
  double f[N], y[N] = {0}, un[N];
  for (int i = 0; i < N; i++) { double a = 0; for (int j = 0; j < 4; j++) a += F[i * 4 + j] * X0[j]; f[i] = a; u[i] = 0; }
  double t = 1;
  for (int k = 0; k < it; k++) {
    for (int i = 0; i < N; i++) {
      double g = f[i]; const double* Hi = H + i * N;
      for (int j = 0; j < N; j++) g += Hi[j] * y[j];
      un[i] = clampd(y[i] - g / L, -UMAX, UMAX);
    }
    const double tn = (1 + std::sqrt(1 + 4 * t * t)) / 2, c = (t - 1) / tn;
    for (int i = 0; i < N; i++) { y[i] = un[i] + c * (un[i] - u[i]); u[i] = un[i]; }
    t = tn;
  }
}

template <int N> struct MpcPlain {
  const double *H, *F; double L; int it; double u[N];
  MpcPlain(const double* h, const double* f, double l, int iters) : H(h), F(f), L(l), it(iters) {}
  Output update() { mpc_plain<N>(H, F, L, it, u); return {u, N}; }
};

template <int N> struct MpcEigen {  // fixed-size, no allocation in the loop
  Eigen::Matrix<double, N, N, Eigen::RowMajor> H; Eigen::Matrix<double, N, 4, Eigen::RowMajor> F; double L; int it;
  Eigen::Matrix<double, N, 1> u;
  MpcEigen(const double* h, const double* f, double l, int iters) : L(l), it(iters) {
    H = Eigen::Map<const Eigen::Matrix<double, N, N, Eigen::RowMajor>>(h);
    F = Eigen::Map<const Eigen::Matrix<double, N, 4, Eigen::RowMajor>>(f);
  }
  Output update() {
    const Eigen::Matrix<double, 4, 1> x0(X0[0], X0[1], X0[2], X0[3]);
    Eigen::Matrix<double, N, 1> f = F * x0, y, un, g; u.setZero(); y.setZero();
    double t = 1;
    for (int k = 0; k < it; k++) {
      g.noalias() = H * y; g += f;
      un = (y - g / L).cwiseMax(-UMAX).cwiseMin(UMAX);
      const double tn = (1 + std::sqrt(1 + 4 * t * t)) / 2;
      y = un + ((t - 1) / tn) * (un - u); u = un; t = tn;
    }
    return {u.data(), N};
  }
};

struct MpcEigenDyn {  // dynamic size; the loop allocates temporaries (a common pattern)
  Eigen::MatrixXd H, F; double L; int it; Eigen::VectorXd u;
  MpcEigenDyn(const double* h, const double* f, int N, double l, int iters) : L(l), it(iters) {
    H = Eigen::Map<const Eigen::Matrix<double, Eigen::Dynamic, Eigen::Dynamic, Eigen::RowMajor>>(h, N, N);
    F = Eigen::Map<const Eigen::Matrix<double, Eigen::Dynamic, Eigen::Dynamic, Eigen::RowMajor>>(f, N, 4);
  }
  Output update() {
    const Eigen::VectorXd x0 = Eigen::Map<const Eigen::VectorXd>(X0, 4);
    Eigen::VectorXd f = F * x0; u = Eigen::VectorXd::Zero(H.rows()); Eigen::VectorXd y = u;
    double t = 1;
    for (int k = 0; k < it; k++) {
      Eigen::VectorXd un = (y - (H * y + f) / L).cwiseMax(-UMAX).cwiseMin(UMAX);
      const double tn = (1 + std::sqrt(1 + 4 * t * t)) / 2;
      y = un + ((t - 1) / tn) * (un - u); u = un; t = tn;
    }
    return {u.data(), static_cast<std::size_t>(u.size())};
  }
};

// ------------------------------------------------------------------ MPPI on the nonlinear cart-pole
inline double rollout(const double* Un, const double* e) {
  const double tot = MC + MP, pml = MP * LP;
  double x = X0[0], xd = X0[1], th = X0[2], thd = X0[3], c = 0;
  for (int t = 0; t < MPPI_N; t++) {
    const double u = clampd(Un[t] + e[t], -UMAX, UMAX);
    const double st = std::sin(th), ct = std::cos(th);
    const double tmp = (u + pml * thd * thd * st) / tot;
    const double tha = (G * st - ct * tmp) / (LP * (4.0 / 3.0 - MP * ct * ct / tot));
    const double xa = tmp - pml * tha * ct / tot;
    x += MPPI_DT * xd; xd += MPPI_DT * xa; th += MPPI_DT * thd; thd += MPPI_DT * tha;
    c += MPPI_W[0] * x * x + MPPI_W[1] * xd * xd + MPPI_W[2] * th * th + MPPI_W[3] * thd * thd + MPPI_R * u * u;
  }
  return c;
}

struct NoiseSource {  // the perturbations of one rollout; chosen before timing starts, so `bench` and `check` run the same update
  virtual ~NoiseSource() = default;
  virtual void fill(int thread, int rollout, double* e, int stride) = 0;
};

struct RandomNoise : NoiseSource {  // one generator per thread
  struct Stream { std::mt19937_64 g; std::normal_distribution<double> nd{0.0, MPPI_SIGMA}; };
  std::vector<Stream> streams;
  RandomNoise() { for (int i = 0; i < 256; i++) streams.push_back({std::mt19937_64(1 + i)}); }
  void fill(int thread, int, double* e, int stride) override {
    auto& s = streams[thread % streams.size()];
    for (int t = 0; t < MPPI_N; t++) e[t * stride] = s.nd(s.g);
  }
};

struct FixedNoise : NoiseSource {
  void fill(int, int rollout, double* e, int stride) override {
    for (int t = 0; t < MPPI_N; t++) e[t * stride] = MPPI_SIGMA * MPPI_NOISE[(rollout * MPPI_N + t) % std::size(MPPI_NOISE)];
  }
};

inline std::unique_ptr<NoiseSource> make_noise(Noise n) {
  if (n == Noise::fixed) return std::make_unique<FixedNoise>();
  return std::make_unique<RandomNoise>();
}

struct Mppi {
  std::vector<double> Un = std::vector<double>(MPPI_N, 0.0), E = std::vector<double>(MPPI_K * MPPI_N), S = std::vector<double>(MPPI_K), w = std::vector<double>(MPPI_K);
  std::unique_ptr<NoiseSource> noise; bool par;
  Mppi(Noise n, bool p) : noise(make_noise(n)), par(p) {}
  void sample(int thread, int k) { double* e = &E[k * MPPI_N]; noise->fill(thread, k, e, 1); S[k] = rollout(Un.data(), e); }
  Output update() {
    if (par) {
#ifdef _OPENMP
#pragma omp parallel for schedule(static)
      for (int k = 0; k < MPPI_K; k++) sample(omp_get_thread_num(), k);
#endif
    } else {
      for (int k = 0; k < MPPI_K; k++) sample(0, k);
    }
    double smin = *std::min_element(S.begin(), S.end()), ws = 0;
    for (int k = 0; k < MPPI_K; k++) { w[k] = std::exp(-(S[k] - smin) / MPPI_LAMBDA); ws += w[k]; }
    for (int t = 0; t < MPPI_N; t++) { double a = 0; for (int k = 0; k < MPPI_K; k++) a += w[k] * E[k * MPPI_N + t]; Un[t] = clampd(Un[t] + a / ws, -UMAX, UMAX); }
    return {Un.data(), MPPI_N};
  }
};

struct MppiEigen {  // vectorized across samples, NumPy style
  Eigen::VectorXd Un = Eigen::VectorXd::Zero(MPPI_N); Eigen::MatrixXd E = Eigen::MatrixXd(MPPI_K, MPPI_N); std::unique_ptr<NoiseSource> noise;
  explicit MppiEigen(Noise n) : noise(make_noise(n)) {}
  static Eigen::ArrayXd rollouts(const Eigen::VectorXd& Un, const Eigen::MatrixXd& E) {
    const double tot = MC + MP, pml = MP * LP; const auto K = E.rows();
    Eigen::ArrayXd x = Eigen::ArrayXd::Constant(K, X0[0]), xd = Eigen::ArrayXd::Constant(K, X0[1]),
                   th = Eigen::ArrayXd::Constant(K, X0[2]), thd = Eigen::ArrayXd::Constant(K, X0[3]), S = Eigen::ArrayXd::Zero(K);
    for (int t = 0; t < MPPI_N; t++) {
      const Eigen::ArrayXd u = (Un[t] + E.col(t).array()).cwiseMax(-UMAX).cwiseMin(UMAX);
      const Eigen::ArrayXd st = th.sin(), ct = th.cos();
      const Eigen::ArrayXd tmp = (u + pml * thd * thd * st) / tot;
      const Eigen::ArrayXd tha = (G * st - ct * tmp) / (LP * (4.0 / 3.0 - MP * ct * ct / tot));
      const Eigen::ArrayXd xa = tmp - pml * tha * ct / tot;
      x += MPPI_DT * xd; xd += MPPI_DT * xa; th += MPPI_DT * thd; thd += MPPI_DT * tha;
      S += MPPI_W[0] * x * x + MPPI_W[1] * xd * xd + MPPI_W[2] * th * th + MPPI_W[3] * thd * thd + MPPI_R * u * u;
    }
    return S;
  }
  Output update() {
    for (int k = 0; k < MPPI_K; k++) noise->fill(0, k, &E(k, 0), MPPI_K);
    const Eigen::ArrayXd S = rollouts(Un, E);
    const Eigen::ArrayXd w = (-(S - S.minCoeff()) / MPPI_LAMBDA).exp();
    Un = (Un + (E.transpose() * w.matrix()) / w.sum()).cwiseMax(-UMAX).cwiseMin(UMAX);
    return {Un.data(), MPPI_N};
  }
};

}  // namespace rtcb
