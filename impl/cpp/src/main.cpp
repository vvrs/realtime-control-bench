// rtcb_cpp {bench,check,list} [--quick] [--algos a,b] [--impls x,y] [--out FILE]
#include <cstdlib>
#include <set>
#include <sstream>
#include <string>
#include "algorithms.hpp"
#include "harness.hpp"
#include "matvec.hpp"

using namespace rtcb;

struct Entry {
  std::string impl, lib, algo;
  std::function<ControlUpdate(Noise)> make;
  int batch = 1; double scale = 1.0; int nmax = 0;
};

static int check_calls(const std::string& algo) {
  for (const auto& c : CHECK_CALLS) if (algo == c.algo) return c.calls;
  std::fprintf(stderr, "no check entry for %s in spec/algorithms.yaml\n", algo.c_str()); std::exit(1);
}

static std::set<std::string> split(const std::string& s) {
  std::set<std::string> out; std::stringstream ss(s); std::string x;
  while (std::getline(ss, x, ',')) if (!x.empty()) out.insert(x);
  return out;
}

template <int N> static void add_mpc(std::vector<Entry>& R) {
  using Qp = Mpc<N>; const std::string algo = "mpc" + std::to_string(N);
  R.push_back({"cpp-plain", "plain", algo, [](Noise) { return update_of<MpcPlain<N>>(Qp::H, Qp::F, Qp::L, Qp::iters); }});
  R.push_back({"cpp-eigen", "Eigen, fixed size", algo, [](Noise) { return update_of<MpcEigen<N>>(Qp::H, Qp::F, Qp::L, Qp::iters); }});
  R.push_back({"cpp-eigen-dyn", "Eigen, dynamic size", algo, [](Noise) { return update_of<MpcEigenDyn>(Qp::H, Qp::F, N, Qp::L, Qp::iters); }});
}

static std::vector<Entry> registry() {
  std::vector<Entry> R;
  R.push_back({"cpp-plain", "plain", "pid", [](Noise) { return update_of<PidPlain>(); }, 1000});
  R.push_back({"cpp-plain", "plain", "lqr", [](Noise) { return update_of<LqrPlain>(); }, 1000});
  R.push_back({"cpp-eigen", "Eigen, fixed size", "lqr", [](Noise) { return update_of<LqrEigen>(); }, 1000});
  R.push_back({"cpp-eigen-dyn", "Eigen, dynamic size", "lqr", [](Noise) { return update_of<LqrEigenDyn>(); }, 1000});
  [&R]<int... N>(std::integer_sequence<int, N...>) { (add_mpc<N>(R), ...); }(MpcHorizons{});
  R.push_back({"cpp-plain", "plain", "mppi", [](Noise n) { return update_of<Mppi>(n, false); }, 1, 1.2, 2000});
  R.push_back({"cpp-eigen", "Eigen arrays", "mppi", [](Noise n) { return update_of<MppiEigen>(n); }, 1, 1.2, 2000});
#ifdef _OPENMP
  R.push_back({"cpp-omp", "OpenMP, all threads", "mppi", [](Noise n) { return update_of<Mppi>(n, true); }, 1, 1.2, 2000});
#endif
  for (const auto [n, batch] : MV) {
    const std::string algo = "mv" + std::to_string(n);
    R.push_back({"cpp-plain", "plain", algo, [n](Noise) { return mv_plain(n); }, batch, 0.2});
    R.push_back({"cpp-eigen-dyn", "Eigen, dynamic size", algo, [n](Noise) { return mv_eigen_dyn(n); }, batch, 0.2});
  }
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
    if ((!algos.empty() && !algos.contains(e.algo)) || (!impls.empty() && !impls.contains(e.impl))) continue;
    if (mode == "list") std::printf("%-14s %-7s %s\n", e.impl.c_str(), e.algo.c_str(), e.lib.c_str());
    else if (mode == "check") check(out, e.impl, e.algo, e.make(Noise::fixed), check_calls(e.algo));
    else if (mode == "bench") bench(out, e.impl, e.lib, e.algo, e.make(Noise::random), b, e.batch, quick ? 1.0 : e.scale, quick ? 0 : e.nmax);
  }
  if (out != stdout) std::fclose(out);
  return 0;
}
