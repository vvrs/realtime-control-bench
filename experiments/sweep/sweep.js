// Matrix-vector product y = A x for n = 2..512 in JavaScript (V8). Prints JSON.
const sizes=[2,4,8,16,32,64,128,256,512]; const now=()=>Number(process.hrtime.bigint()); const out=[]; let sink=0;
function timeit(fn){fn();let b=1,d;for(;;){const t=now();for(let i=0;i<b;i++)fn();d=now()-t;if(d>2e6)break;b*=2;}const r=[];const reps=Math.max(5,Math.floor(0.25e9/d));for(let k=0;k<reps;k++){const t=now();for(let i=0;i<b;i++)fn();r.push((now()-t)/b);}r.sort((a,b)=>a-b);return r[r.length>>1];}
for(const n of sizes){const A=new Float64Array(n*n).map(Math.random),x=new Float64Array(n).map(Math.random),y=new Float64Array(n);
 out.push(+timeit(()=>{for(let i=0;i<n;i++){let a=0;const o=i*n;for(let j=0;j<n;j++)a+=A[o+j]*x[j];y[i]=a;}sink+=y[0];}).toFixed(1));}
console.log(JSON.stringify({'js-plain':out}));
