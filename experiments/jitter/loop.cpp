// 1 kHz loop with absolute-deadline sleep (clock_nanosleep). Prints a JSON list of wake-up lateness (ns) per tick.
// usage: loop_cpp N_TICKS [f]   (f = SCHED_FIFO priority 80; needs root or CAP_SYS_NICE)
// 1 kHz loop with absolute-deadline sleep; records wake-up lateness (ns) per tick.
#include <time.h>
#include <cstdio>
#include <cstdlib>
#include <vector>
#include <sched.h>
int main(int argc,char**argv){
  int n=argc>1?atoi(argv[1]):5000; long period=1000000; bool fifo=argc>2&&argv[2][0]=='f';
  if(fifo){ sched_param sp{80}; if(sched_setscheduler(0,SCHED_FIFO,&sp)) {perror("fifo"); return 2;} }
  std::vector<long> late(n); timespec next; clock_gettime(CLOCK_MONOTONIC,&next);
  for(int i=0;i<n;i++){ next.tv_nsec+=period; if(next.tv_nsec>=1000000000){next.tv_nsec-=1000000000;next.tv_sec++;}
    clock_nanosleep(CLOCK_MONOTONIC,TIMER_ABSTIME,&next,nullptr); timespec now; clock_gettime(CLOCK_MONOTONIC,&now);
    late[i]=(now.tv_sec-next.tv_sec)*1000000000L+(now.tv_nsec-next.tv_nsec);
    volatile double s=0; for(int k=0;k<2000;k++) s=s+k*0.5; }
  printf("["); for(int i=0;i<n;i++) printf(i?",%ld":"%ld",late[i]); printf("]\n");
}
