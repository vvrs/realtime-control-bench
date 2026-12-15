// Matrix-vector product y = A x, with a size known only at run time.
#pragma once
#include "harness.hpp"

namespace rtcb {
ControlUpdate mv_plain(int n);
ControlUpdate mv_eigen_dyn(int n);
}  // namespace rtcb
