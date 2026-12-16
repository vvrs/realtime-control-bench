// Timing harness for the C++ implementations, following the protocol in spec/algorithms.yaml:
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
#include "params.h"

namespace rtcb {

template <class T> inline void escape(T* p) { asm volatile("" : : "g"(p) : "memory"); }  // keep the optimizer honest

using Output = std::span<const double>;         // the full output of one control update
using ControlUpdate = std::function<Output()>;  // what `bench` times and `check` validates
enum class Noise { random, fixed };             // MPPI's noise source: random for `bench`, fixed for `check`

// A control update that owns an S built from `args`.
template <class S, class... Args> ControlUpdate update_of(Args... args) {
  return [s = std::make_shared<S>(args...)] { return s->update(); };
}

using clk = std::chrono::steady_clock;

inline void bench(FILE* out, const std::string& impl, const std::string& algo,
                  const ControlUpdate& update, const params::Budget& b, int batch) {
  const auto timed = [&update](int calls) {  // ns for `calls` updates; the whole output of each counts as used
    const auto t = clk::now();
    for (int k = 0; k < calls; k++) escape(update().data());
    return std::chrono::duration<double, std::nano>(clk::now() - t).count();
  };
  std::vector<double> cold, s; s.reserve(b.max_samples);
  for (double spent = 0; (int)cold.size() < b.cold_calls && spent < b.cold_seconds * 1e9; spent += cold.back()) cold.push_back(timed(1));
  for (double spent = 0; (int)s.size() < b.max_samples && ((int)s.size() < b.min_samples || spent < b.seconds * 1e9);) {
    const double d = timed(batch);
    spent += d; s.push_back(d / batch);
  }
  const int n = (int)s.size();
  std::fprintf(out, "{\"impl\":\"%s\",\"lang\":\"C++\",\"algo\":\"%s\",\"batch\":%d,\"ns\":[", impl.c_str(), algo.c_str(), batch);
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
