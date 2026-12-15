"""1 kHz loop that sleeps to an absolute deadline; prints a JSON list of wake-up lateness (ns) per tick.
usage: python loop.py N_TICKS"""
import json
import sys
import time

n = int(sys.argv[1]); per = 1_000_000; pc = time.perf_counter_ns
late = []; nxt = pc()
for i in range(n):
    nxt += per; d = nxt - pc()
    if d > 0:
        time.sleep(d / 1e9)
    late.append(pc() - nxt)
    s = 0.0
    for k in range(200):  # a little work per tick
        s += k * 0.5
print(json.dumps(late))
