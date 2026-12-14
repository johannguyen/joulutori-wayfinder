import {checkpointLink,trailScanLink} from './checkpoint-link.js';
import {createQrReader} from './qr-reader.js';

const get=id=>document.getElementById(id);
const video=get('video'), status=get('status'), open=get('open'), stop=get('stop');
const query=new URLSearchParams(location.search);
const destination=query.get('to'), trail=query.get('trail'), view=query.get('view');
if(!trail)get('back').href='/planner.html';
else if(view==='map'||view==='demo')get('back').href=view==='demo'?'/game.html?demo=1':'/game.html';

const reader=createQrReader({
  video,
  badCodeMessage:'That code does not match this Wayfinder site. Use a label printed from this web address.',
  onStatus:message=>{status.textContent=message;},
  onCode(code){
    const link=trail?trailScanLink(code,location.origin,trail,view):checkpointLink(code,location.origin,destination);
    if(!link)return false;
    location.assign(link);
    return true;
  }
});
open.addEventListener('click',async ()=>{
  open.disabled=true;stop.hidden=false;
  await reader.camera();
  if(video.hidden){open.disabled=false;stop.hidden=true;}
});
stop.addEventListener('click',()=>{reader.stop();status.textContent='Camera stopped.';open.disabled=false;stop.hidden=true;});
addEventListener('pagehide',reader.stop);
get('photo').addEventListener('change',async event=>{
  const input=event.currentTarget;
  await reader.photo(input.files?.[0]);
  input.value='';open.disabled=false;stop.hidden=true;
});
