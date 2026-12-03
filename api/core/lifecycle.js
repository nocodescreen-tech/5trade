'use strict';
function create({exit=code=>process.exit(code),log=console.log,deadlineMs=15000}={}){
 let closing=false;const timers=new Set();
 function interval(fn,ms){const t=setInterval(()=>{if(!closing)fn();},ms);timers.add(t);return t;}
 function timeout(fn,ms){const t=setTimeout(()=>{timers.delete(t);if(!closing)fn();},ms);timers.add(t);return t;}
 function attach(server,{stop=[],drain=[]}={}){
  async function shutdown(signal){
   if(closing)return;closing=true;
   for(const t of timers){clearTimeout(t);clearInterval(t);}timers.clear();
   log(JSON.stringify({event:'shutdown',signal}));
   const hard=setTimeout(()=>{server.closeAllConnections?.();exit(1);},deadlineMs);
   let force;
   try{
    const closed=new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
    // Register rejection handler immediately, even while stopping producers.
    closed.catch(()=>{});
    for(const fn of stop)await fn();
    server.closeIdleConnections?.();
    force=setTimeout(()=>server.closeAllConnections?.(),5000);force.unref?.();
    await closed;
    for(const fn of drain)await fn();
    exit(0);
   }catch{exit(1);}
   finally{clearTimeout(hard);clearTimeout(force);}
  }
  process.once('SIGTERM',()=>void shutdown('SIGTERM'));process.once('SIGINT',()=>void shutdown('SIGINT'));
  return shutdown;
 }
 return {interval,timeout,attach,stopping:()=>closing};
}
module.exports={create};
