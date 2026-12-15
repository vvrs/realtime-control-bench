// Matrix-vector product y = A x for n = 2..512: plain loops and Eigen. Prints JSON.
#include <Eigen/Dense>
#include <chrono>
#include <cstdio>
#include <vector>
#include <algorithm>
template<class T> inline void escape(T* p){ asm volatile("" : : "g"(p) : "memory"); }
using clk=std::chrono::steady_clock;
template<class F> double timeit(F fn){ fn(); long b=1; double d;
  while(true){ auto t=clk::now(); for(long i=0;i<b;i++) fn(); d=std::chrono::duration<double,std::nano>(clk::now()-t).count(); if(d>2e6) break; b*=2; }
  std::vector<double> r; int reps=std::max(5,(int)(0.25e9/d));
  for(int k=0;k<reps;k++){ auto t=clk::now(); for(long i=0;i<b;i++) fn(); r.push_back(std::chrono::duration<double,std::nano>(clk::now()-t).count()/b); }
  std::nth_element(r.begin(),r.begin()+r.size()/2,r.end()); return r[r.size()/2]; }
int main(){ int sizes[]={2,4,8,16,32,64,128,256,512}; printf("{\"cpp-plain\":[");
  for(int s=0;s<9;s++){ int n=sizes[s]; std::vector<double> A(n*n),x(n),y(n); for(auto&v:A) v=rand()/(double)RAND_MAX; for(auto&v:x) v=rand()/(double)RAND_MAX;
    double t=timeit([&]{ escape(x.data()); for(int i=0;i<n;i++){ double a=0; for(int j=0;j<n;j++) a+=A[i*n+j]*x[j]; y[i]=a;} escape(y.data()); }); printf(s?",%.1f":"%.1f",t);} 
  printf("],\"cpp-eigen\":[");
  for(int s=0;s<9;s++){ int n=sizes[s]; Eigen::MatrixXd A=Eigen::MatrixXd::Random(n,n); Eigen::VectorXd x=Eigen::VectorXd::Random(n), y(n);
    double t=timeit([&]{ escape(x.data()); y.noalias()=A*x; escape(y.data()); }); printf(s?",%.1f":"%.1f",t);} 
  printf("]}\n"); }
