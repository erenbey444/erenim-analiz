// Backoff is bounded in rate, not in lifetime: a temporary outage cannot disable logon startup forever.
export function supervise(start,{delay=2000,maxDelay=60000,onRestart=()=>{},schedule=setTimeout,cancel=clearTimeout}={}){
  let child,timer,stopped=false,failures=0,startedAt=0;
  function run(){
    if(stopped)return;startedAt=Date.now();child=start();
    let ended=false;
    const retry=()=>{if(ended||stopped)return;ended=true;if(Date.now()-startedAt>300000)failures=0;const wait=Math.min(maxDelay,delay*2**Math.min(failures++,5));onRestart({attempt:failures,wait});timer=schedule(run,wait);};
    child.once('exit',retry);child.once('error',retry);
  }
  run();return {stop(){stopped=true;if(timer)cancel(timer);child?.kill();},get pid(){return child?.pid;}};
}
