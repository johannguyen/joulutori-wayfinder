import {checkpointLink,trailScanLink} from '../../services/checkpoint-links.ts';
import {createQrReader} from '../../services/qr-reader.ts';

import { required } from '../../dom.ts';

const video=required('#video', HTMLVideoElement), status=required('#status', HTMLElement);
const open=required('#open', HTMLButtonElement), stop=required('#stop', HTMLButtonElement);
const back=required('#back', HTMLAnchorElement), photo=required('#photo', HTMLInputElement);
const query=new URLSearchParams(location.search);
const destination=query.get('to'), trail=query.get('trail'), view=query.get('view');
if(!trail)back.href='/planner.html';
else if(view==='map'||view==='demo')back.href=view==='demo'?'/game?demo=1':'/game';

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
photo.addEventListener('change',async ()=>{
  await reader.photo(photo.files?.[0]);
  photo.value='';open.disabled=false;stop.hidden=true;
});
