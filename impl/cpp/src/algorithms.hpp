// C++ implementations: plain loops, Eigen (fixed and dynamic size), OpenMP.
#pragma once
#include <Eigen/Dense>
#include <cmath>
#include <random>
#include <vector>
#ifdef _OPENMP
#include <omp.h>
#endif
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

// ------------------------------------------------------------------ LQR (u = -K x)
inline void lqr_plain(const double* x, double* u) {
  for (int i = 0; i < LQR_M; i++) { double a = 0; for (int j = 0; j < LQR_N; j++) a += K12[i * LQR_N + j] * x[j]; u[i] = -a; }
}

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

template <int N> struct MpcEigen {  // fixed-size, no allocation in the loop
  Eigen::Matrix<double, N, N, Eigen::RowMajor> H; Eigen::Matrix<double, N, 4, Eigen::RowMajor> F; double L; int it;
  Eigen::Matrix<double, N, 1> u;
  MpcEigen(const double* h, const double* f, double l, int iters) : L(l), it(iters) {
    H = Eigen::Map<const Eigen::Matrix<double, N, N, Eigen::RowMajor>>(h);
    F = Eigen::Map<const Eigen::Matrix<double, N, 4, Eigen::RowMajor>>(f);
  }
  double solve() {
    const Eigen::Matrix<double, 4, 1> x0(X0[0], X0[1], X0[2], X0[3]);
    Eigen::Matrix<double, N, 1> f = F * x0, y, un, g; u.setZero(); y.setZero();
    double t = 1;
    for (int k = 0; k < it; k++) {
      g.noalias() = H * y; g += f;
      un = (y - g / L).cwiseMax(-UMAX).cwiseMin(UMAX);
      const double tn = (1 + std::sqrt(1 + 4 * t * t)) / 2;
      y = un + ((t - 1) / tn) * (un - u); u = un; t = tn;
    }
    return u[0];
  }
};

struct MpcEigenDyn {  // dynamic size; the loop allocates temporaries (a common pattern)
  Eigen::MatrixXd H, F; double L; int it; Eigen::VectorXd u;
  MpcEigenDyn(const double* h, const double* f, int N, double l, int iters) : L(l), it(iters) {
    H = Eigen::Map<const Eigen::Matrix<double, Eigen::Dynamic, Eigen::Dynamic, Eigen::RowMajor>>(h, N, N);
    F = Eigen::Map<const Eigen::Matrix<double, Eigen::Dynamic, Eigen::Dynamic, Eigen::RowMajor>>(f, N, 4);
  }
  double solve() {
    const Eigen::VectorXd x0 = Eigen::Map<const Eigen::VectorXd>(X0, 4);
    Eigen::VectorXd f = F * x0; u = Eigen::VectorXd::Zero(H.rows()); Eigen::VectorXd y = u;
    double t = 1;
    for (int k = 0; k < it; k++) {
      Eigen::VectorXd un = (y - (H * y + f) / L).cwiseMax(-UMAX).cwiseMin(UMAX);
      const double tn = (1 + std::sqrt(1 + 4 * t * t)) / 2;
      y = un + ((t - 1) / tn) * (un - u); u = un; t = tn;
    }
    return u[0];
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

struct Mppi {
  std::vector<double> Un = std::vector<double>(MPPI_N, 0.0), E = std::vector<double>(MPPI_K * MPPI_N), S = std::vector<double>(MPPI_K), w = std::vector<double>(MPPI_K);
  std::vector<std::mt19937_64> rngs; bool par;
  explicit Mppi(bool p) : par(p) { for (int i = 0; i < 256; i++) rngs.emplace_back(1 + i); }
  double solve() {
    if (par) {
#ifdef _OPENMP
#pragma omp parallel
      {
        std::normal_distribution<double> nd(0.0, MPPI_SIGMA); auto& g = rngs[omp_get_thread_num() % rngs.size()];
#pragma omp for schedule(static)
        for (int k = 0; k < MPPI_K; k++) { for (int t = 0; t < MPPI_N; t++) E[k * MPPI_N + t] = nd(g); S[k] = rollout(Un.data(), &E[k * MPPI_N]); }
      }
#endif
    } else {
      std::normal_distribution<double> nd(0.0, MPPI_SIGMA);
      for (int k = 0; k < MPPI_K; k++) { for (int t = 0; t < MPPI_N; t++) E[k * MPPI_N + t] = nd(rngs[0]); S[k] = rollout(Un.data(), &E[k * MPPI_N]); }
    }
    double smin = *std::min_element(S.begin(), S.end()), ws = 0;
    for (int k = 0; k < MPPI_K; k++) { w[k] = std::exp(-(S[k] - smin) / MPPI_LAMBDA); ws += w[k]; }
    for (int t = 0; t < MPPI_N; t++) { double a = 0; for (int k = 0; k < MPPI_K; k++) a += w[k] * E[k * MPPI_N + t]; Un[t] += a / ws; }
    return Un[0];
  }
};

struct MppiEigen {  // vectorized across samples, NumPy style
  Eigen::VectorXd Un = Eigen::VectorXd::Zero(MPPI_N); Eigen::MatrixXd E = Eigen::MatrixXd(MPPI_K, MPPI_N); std::mt19937_64 g{1};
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
  double solve() {
    std::normal_distribution<double> nd(0.0, MPPI_SIGMA);
    for (int t = 0; t < MPPI_N; t++) for (int k = 0; k < MPPI_K; k++) E(k, t) = nd(g);
    const Eigen::ArrayXd S = rollouts(Un, E);
    const Eigen::ArrayXd w = (-(S - S.minCoeff()) / MPPI_LAMBDA).exp();
    Un += (E.transpose() * w.matrix()) / w.sum();
    return Un[0];
  }
};

}  // namespace rtcb
