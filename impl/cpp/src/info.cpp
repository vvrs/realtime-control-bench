#include "info.hpp"
#include <Eigen/Core>
#include <cstdio>
#ifdef _OPENMP
#include <omp.h>
#endif

void rtcb::info() {
#ifdef __clang__
  const char* compiler = __VERSION__;  // starts with "Clang" or a vendor's name for it
#else
  const char* compiler = "GCC " __VERSION__;
#endif
#ifdef _OPENMP
  const int threads = omp_get_max_threads();
#else
  const int threads = 1;
#endif
  std::printf("{\"compiler\":\"%s\",\"flags\":\"%s\",\"threads\":%d,\"libraries\":{\"Eigen\":\"%d.%d.%d\"}}\n", compiler, RTCB_FLAGS, threads,
              EIGEN_WORLD_VERSION, EIGEN_MAJOR_VERSION, EIGEN_MINOR_VERSION);
}
