"""Matrix-vector product y = A x for n = 2..512 in plain Python, NumPy and Numba. usage: python sweep.py OUT.json"""
import sys
import numpy as np, time, json
from numba import njit
pc=time.perf_counter_ns
sizes=[2,4,8,16,32,64,128,256,512]
@njit
def mv(A,x,y):
    n=A.shape[0]
    for i in range(n):
        a=0.0
        for j in range(n): a+=A[i,j]*x[j]
        y[i]=a
def timeit(fn, target=0.25e9):
    fn(); b=1
    while True:
        t=pc(); [fn() for _ in range(b)]; d=pc()-t
        if d>2e6: break
        b*=2
    res=[]
    for _ in range(max(5,int(target/d))):
        t=pc(); [fn() for _ in range(b)]; res.append((pc()-t)/b)
    return float(np.median(res))
out={'py-pure':[], 'py-numpy':[], 'py-numba':[]}
for n in sizes:
    A=np.random.rand(n,n); x=np.random.rand(n); y=np.zeros(n); Al=A.tolist(); xl=x.tolist()
    out['py-pure'].append(timeit(lambda: [sum(a*b for a,b in zip(r,xl)) for r in Al]) if n<=256 else None)
    out['py-numpy'].append(timeit(lambda: A@x))
    out['py-numba'].append(timeit(lambda: mv(A,x,y)))
    print(n, [round(v[-1]) if v[-1] else None for v in out.values()], flush=True)
json.dump(dict(sizes=sizes, **out), open(sys.argv[1],'w'))
