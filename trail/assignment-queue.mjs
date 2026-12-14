// The coordinator owns the forecast. Route selection and its commit need to
// happen in order, or concurrent starts will all see the same empty forecast.
export function createAssignmentQueue({maxPending=64,maxWaitMs=650}={}){
  let pending=0,tail=Promise.resolve();
  const busy=()=>Object.assign(new Error('Trail is busy. Try again shortly.'),{status:503});
  return function schedule(task){
    if(pending>=maxPending)return Promise.reject(busy());
    pending++;
    let cancelled=false,resolve,reject;
    const result=new Promise((ok,fail)=>{resolve=ok;reject=fail;});
    const timer=setTimeout(()=>{cancelled=true;reject(busy());},maxWaitMs);
    tail=tail.then(async()=>{
      clearTimeout(timer);
      if(cancelled)return;
      try{resolve(await task());}catch(error){reject(error);}
    }).finally(()=>{pending--;});
    return result;
  };
}
