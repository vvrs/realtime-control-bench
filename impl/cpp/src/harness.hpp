// Timing harness for the C++ implementations. Same protocol as impl/python/rtcb/harness.py:
// first calls timed one by one ("cold"), then steady-state samples; sub-microsecond work is timed in batches.
#pragma once
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <functional>
#include <memory>
#include <span>
#include <string>
#include <vector>

namespace rtcb {

template <class T> inline void escape(T* p) { asm volatile("" : : "g"(p) : "memory"); }  // keep the optimizer honest

using Output = std::span<const double>;         // the full output of one control update
using ControlUpdate = std::function<Output()>;  // what `bench` times and `check` validates
enum class Noise { random, fixed };             // MPPI's noise source: random for `bench`, fixed for `check`

// A control update that owns an S built from `args`.
template <class S, class... Args> ControlUpdate update_of(Args... args) {
  return [s = std::make_shared<S>(args...)] { return s->update(); };
}

struct Budget {
  double seconds = 2.5; int nmax = 5000, nmin = 8, ncold = 40;
  static Budget quick() { return {0.05, 50, 3, 3}; }
};

using clk = std::chrono::steady_clock;

inline void bench(FILE* out, const std::string& impl, const std::string& lib, const std::string& algo,
                  const ControlUpdate& update, const Budget& b, int batch = 1, double scale = 1.0, int nmax = 0) {
  const double secs = b.seconds * scale;
  const auto fn = [&update] { escape(update().data()); };  // the whole output counts as used
  std::vector<double> cold, s; double acc = 0;
  for (int i = 0; i < b.ncold; i++) {
    auto t = clk::now(); fn(); double d = std::chrono::duration<double, std::nano>(clk::now() - t).count();
    cold.push_back(d); acc += d; if (acc > secs * 0.4e9) break;
  }
  std::vector<double> tail(cold.end() - std::min<size_t>(10, cold.size()), cold.end());
  std::nth_element(tail.begin(), tail.begin() + tail.size() / 2, tail.end());
  const double est = std::max(1.0, tail[tail.size() / 2]);
  const int cap = nmax ? std::min(nmax, b.nmax) : b.nmax;
  const int n = (int)std::min<double>(cap, std::max<double>(b.nmin, secs * 1e9 / (est * batch)));
  s.reserve(n);
  for (int i = 0; i < n; i++) {
    auto t = clk::now();
    for (int k = 0; k < batch; k++) fn();
    s.push_back(std::chrono::duration<double, std::nano>(clk::now() - t).count() / batch);
  }
  std::fprintf(out, "{\"impl\":\"%s\",\"lang\":\"C++\",\"lib\":\"%s\",\"algo\":\"%s\",\"batch\":%d,\"ns\":[", impl.c_str(), lib.c_str(), algo.c_str(), batch);
  for (int i = 0; i < n; i++) std::fprintf(out, i ? ",%.1f" : "%.1f", s[i]);
  std::fprintf(out, "],\"cold\":[");
  for (size_t i = 0; i < cold.size(); i++) std::fprintf(out, i ? ",%.1f" : "%.1f", cold[i]);
  std::fprintf(out, "]}\n"); std::fflush(out);
  std::vector<double> c = s; std::sort(c.begin(), c.end());
  std::printf("  %-15s %-7s n=%5d  p50=%11.3f us  p99=%11.3f us  first=%10.1f us\n", impl.c_str(), algo.c_str(), n, c[n / 2] / 1e3,
              c[std::min(n - 1, (int)(n * 0.99))] / 1e3, cold[0] / 1e3);
  std::fflush(stdout);
}

// Runs the control update `bench` times, `calls` times in a row, and records the full output of every call.
inline void check(FILE* out, const std::string& impl, const std::string& algo, const ControlUpdate& update, int calls) {
  std::fprintf(out, "{\"impl\":\"%s\",\"lang\":\"C++\",\"algo\":\"%s\",\"value\":[", impl.c_str(), algo.c_str());
  for (int c = 0; c < calls; c++) {
    const Output o = update();
    std::fprintf(out, c ? ",[" : "[");
    for (std::size_t i = 0; i < o.size(); i++) std::fprintf(out, i ? ",%.17g" : "%.17g", o[i]);
    std::fprintf(out, "]");
  }
  std::fprintf(out, "]}\n");
}

}  // namespace rtcb
