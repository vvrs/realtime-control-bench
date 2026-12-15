// rtcb_cpp {bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]
#include <cstring>
#include <memory>
#include <set>
#include <sstream>
#include <string>
#include "algorithms.hpp"
#include "harness.hpp"

using namespace rtcb;

struct Entry {
  std::string impl, lib, algo;
  std::function<std::function<void()>()> make;   // returns the timed callable
  std::function<std::vector<double>()> check;    // returns values compared with the reference
  int batch = 1; double scale = 1.0; int nmax = 0;
};

static std::set<std::string> split(const std::string& s) {
  std::set<std::string> out; std::stringstream ss(s); std::string x;
  while (std::getline(ss, x, ',')) if (!x.empty()) out.insert(x);
  return out;
}

static std::vector<Entry> registry() {
  [[maybe_unused]] static volatile double sink = 0;
  std::vector<Entry> R;
  // PID
  R.push_back({"cpp-plain", "plain", "pid",
    [] { auto p = std::make_shared<PID>(); return std::function<void()>([p] { p->k = (p->k + 1) & 1023; double y = YMEAS[p->k]; escape(&y); double u = p->step(1.0, y); escape(&u); sink = u; }); },
    [] { PID p; double u = 0, s = 0; for (int k = 1; k <= 1000; k++) { u = p.step(1.0, YMEAS[k & 1023]); s += u; } return std::vector<double>{u, s}; }, 1000});
  // LQR
  R.push_back({"cpp-plain", "plain", "lqr",
    [] { auto x = std::make_shared<std::vector<double>>(X12, X12 + LQR_N); return std::function<void()>([x] { escape(x->data()); double u[LQR_M]; lqr_plain(x->data(), u); escape(u); sink = u[0]; }); },
    [] { double u[LQR_M]; lqr_plain(X12, u); return std::vector<double>(u, u + LQR_M); }, 1000});
  using KM = Eigen::Matrix<double, LQR_M, LQR_N, Eigen::RowMajor>; using XV = Eigen::Matrix<double, LQR_N, 1>;
  R.push_back({"cpp-eigen", "Eigen, fixed size", "lqr",
    [] { auto K = std::make_shared<KM>(Eigen::Map<const KM>(K12)); auto x = std::make_shared<XV>(Eigen::Map<const XV>(X12));
         return std::function<void()>([K, x] { escape(x->data()); Eigen::Matrix<double, LQR_M, 1> u = -(*K) * (*x); escape(u.data()); sink = u[0]; }); },
    [] { KM K = Eigen::Map<const KM>(K12); XV x = Eigen::Map<const XV>(X12); Eigen::Matrix<double, LQR_M, 1> u = -K * x; return std::vector<double>(u.data(), u.data() + LQR_M); }, 1000});
  R.push_back({"cpp-eigen-dyn", "Eigen, dynamic size", "lqr",
    [] { auto K = std::make_shared<Eigen::MatrixXd>(Eigen::Map<const KM>(K12)); auto x = std::make_shared<Eigen::VectorXd>(Eigen::Map<const XV>(X12));
         return std::function<void()>([K, x] { escape(x->data()); Eigen::VectorXd u = -(*K) * (*x); escape(u.data()); sink = u[0]; }); },
    [] { Eigen::MatrixXd K = Eigen::Map<const KM>(K12); Eigen::VectorXd x = Eigen::Map<const XV>(X12); Eigen::VectorXd u = -K * x; return std::vector<double>(u.data(), u.data() + LQR_M); }, 1000});
  // MPC
#define RTCB_MPC(N)                                                                                                              \
  R.push_back({"cpp-plain", "plain", "mpc" #N,                                                                                    \
    [] { return std::function<void()>([] { double u[N]; mpc_plain<N>(H##N, F##N, L##N, IT##N, u); sink = u[0]; }); },          \
    [] { double u[N]; mpc_plain<N>(H##N, F##N, L##N, IT##N, u); return std::vector<double>(u, u + N); }});                    \
  R.push_back({"cpp-eigen", "Eigen, fixed size", "mpc" #N,                                                                        \
    [] { auto m = std::make_shared<MpcEigen<N>>(H##N, F##N, L##N, IT##N); return std::function<void()>([m] { sink = m->solve(); }); }, \
    [] { MpcEigen<N> m(H##N, F##N, L##N, IT##N); m.solve(); return std::vector<double>(m.u.data(), m.u.data() + N); }});     \
  R.push_back({"cpp-eigen-dyn", "Eigen, dynamic size", "mpc" #N,                                                                  \
    [] { auto m = std::make_shared<MpcEigenDyn>(H##N, F##N, N, L##N, IT##N); return std::function<void()>([m] { sink = m->solve(); }); }, \
    [] { MpcEigenDyn m(H##N, F##N, N, L##N, IT##N); m.solve(); return std::vector<double>(m.u.data(), m.u.data() + N); }});
  RTCB_MPC(10) RTCB_MPC(20) RTCB_MPC(40)
#undef RTCB_MPC
  // MPPI
  auto nominal = [] { std::vector<double> z(MPPI_N, 0.0); return std::vector<double>{rollout(z.data(), z.data())}; };
  R.push_back({"cpp-plain", "plain", "mppi", [] { auto m = std::make_shared<Mppi>(false); return std::function<void()>([m] { sink = m->solve(); }); }, nominal, 1, 1.2, 2000});
  R.push_back({"cpp-eigen", "Eigen arrays", "mppi", [] { auto m = std::make_shared<MppiEigen>(); return std::function<void()>([m] { sink = m->solve(); }); },
    [] { Eigen::MatrixXd E = Eigen::MatrixXd::Zero(1, MPPI_N); return std::vector<double>{MppiEigen::rollouts(Eigen::VectorXd::Zero(MPPI_N), E)[0]}; }, 1, 1.2, 2000});
#ifdef _OPENMP
  R.push_back({"cpp-omp", "OpenMP, all threads", "mppi", [] { auto m = std::make_shared<Mppi>(true); return std::function<void()>([m] { sink = m->solve(); }); }, nominal, 1, 1.2, 2000});
#endif
  return R;
}

int main(int argc, char** argv) {
  if (argc < 2) { std::fprintf(stderr, "usage: %s {bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]\n", argv[0]); return 2; }
  const std::string mode = argv[1]; bool quick = false; std::set<std::string> algos, impls; std::string outp = "-";
  for (int i = 2; i < argc; i++) {
    const std::string a = argv[i];
    if (a == "--quick") quick = true;
    else if (a == "--algos" && i + 1 < argc) algos = split(argv[++i]);
    else if (a == "--impls" && i + 1 < argc) impls = split(argv[++i]);
    else if (a == "--out" && i + 1 < argc) outp = argv[++i];
  }
  FILE* out = outp == "-" ? stdout : std::fopen(outp.c_str(), mode == "bench" ? "a" : "w");
  if (!out) { std::perror("open output"); return 1; }
  const Budget b = quick ? Budget::quick() : Budget();
  for (auto& e : registry()) {
    if ((!algos.empty() && !algos.count(e.algo)) || (!impls.empty() && !impls.count(e.impl))) continue;
    if (mode == "list") std::printf("%-14s %-7s %s\n", e.impl.c_str(), e.algo.c_str(), e.lib.c_str());
    else if (mode == "check") check(out, e.impl, e.algo, e.check());
    else if (mode == "bench") bench(out, e.impl, e.lib, e.algo, e.make(), b, e.batch, quick ? 1.0 : e.scale, quick ? 0 : e.nmax);
  }
  if (out != stdout) std::fclose(out);
  return 0;
}
