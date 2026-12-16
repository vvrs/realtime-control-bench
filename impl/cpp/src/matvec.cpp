// A separate source file: compiled together with algorithms.hpp, this code changes how GCC optimizes the implementations
// there (Eigen's MPC N=10 took 8% longer).
#include "matvec.hpp"
#include <Eigen/Dense>
#include <iterator>
#include "params.h"

namespace rtcb {
using params::NORMALS;

struct MvPlain {
  int n; std::vector<double> A, x, y;  // A is row-major
  explicit MvPlain(int size) : n(size), A(n * n), x(NORMALS, NORMALS + n), y(n) {
    for (int i = 0; i < n * n; i++) A[i] = NORMALS[i % std::size(NORMALS)];
  }
  Output update() {
    escape(x.data());
    for (int i = 0; i < n; i++) { double a = 0; for (int j = 0; j < n; j++) a += A[i * n + j] * x[j]; y[i] = a; }
    return y;
  }
};

struct MvEigenDyn {
  Eigen::MatrixXd A; Eigen::VectorXd x, y;
  explicit MvEigenDyn(int n) : A(n, n), x(Eigen::Map<const Eigen::VectorXd>(NORMALS, n)), y(n) {
    for (int i = 0; i < n; i++) for (int j = 0; j < n; j++) A(i, j) = NORMALS[(i * n + j) % std::size(NORMALS)];
  }
  Output update() { escape(x.data()); y.noalias() = A * x; return {y.data(), static_cast<std::size_t>(y.size())}; }
};

ControlUpdate mv_plain(int n) { return update_of<MvPlain>(n); }
ControlUpdate mv_eigen_dyn(int n) { return update_of<MvEigenDyn>(n); }

}  // namespace rtcb
