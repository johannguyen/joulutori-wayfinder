import jsQR from 'jsqr';
import {checkpointLink,trailScanLink} from './checkpoint-link.js';
const get=id=>document.getElementById(id);
const video=get('video'), status=get('status'), open=get('open'), stop=get('stop');
const query=new URLSearchParams(location.search);
const destination=query.get('to');
const trail=query.get('trail');
if(!trail)get('back').href='/planner.html';
const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true});
let stream, timer, request=0;
function close(message) {
  request++;
  clearInterval(timer);
  stream?.getTracks().forEach(track=>track.stop());
  stream=null;
  video.srcObject=null;
  video.hidden=true; stop.hidden=true; open.disabled=false;
  if (message) status.textContent=message;
}
function scan(source,w,h) {
  if(!w||!h) return false;
  const scale=Math.min(1,1000/Math.max(w,h));
  canvas.width=Math.round(w*scale); canvas.height=Math.round(h*scale);
  ctx.drawImage(source,0,0,canvas.width,canvas.height);
  const rgba=ctx.getImageData(0,0,canvas.width,canvas.height);
  const match=jsQR(rgba.data,rgba.width,rgba.height,{inversionAttempts:'attemptBoth'});
  if(!match) return false;
  const link=trail ? trailScanLink(match.data,location.origin,trail) : checkpointLink(match.data,location.origin,destination);
  if(!link) { status.textContent='That code does not match this Wayfinder site. Use a label printed from this web address.'; return false; }
  close(); location.assign(link); return true;
}
open.addEventListener('click',async ()=>{
  if(!navigator.mediaDevices?.getUserMedia) {
    status.textContent='Live camera scanning needs HTTPS on a phone. Choose a photo below, or use your phone’s Camera app on the printed code.';
    return;
  }
  open.disabled=true; stop.hidden=false; status.textContent='Waiting for camera permission…';
  const attempt=++request;
  try {
    const next=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280}},audio:false});
    if(attempt!==request) { next.getTracks().forEach(track=>track.stop()); return; }
    stream=next; video.srcObject=stream; video.hidden=false;
    await video.play();
    if(attempt!==request) return;
    status.textContent='Looking for a Wayfinder QR label…';
    timer=setInterval(()=>{
      try {scan(video,video.videoWidth,video.videoHeight);}
      catch {close('Camera could not be read. Try a photo instead.');}
    },250);
  } catch {
    if(attempt===request) close('Camera unavailable or permission denied. Try a photo instead.');
  }
});
stop.addEventListener('click',()=>close('Camera stopped.'));
addEventListener('pagehide',()=>close());
get('photo').addEventListener('change',async event=>{
  const file=event.target.files?.[0];
  if(!file) return;
  close();
  const attempt=request;
  if(file.size>20*1024*1024){status.textContent='Please choose a photo under 20 MB.'; return;}
  status.textContent='Reading photo on this phone…';
  const url=URL.createObjectURL(file);
  try {
    const img=new Image(); img.src=url; await img.decode();
    if(attempt!==request) return;
    if(!scan(img,img.naturalWidth,img.naturalHeight) && status.textContent==='Reading photo on this phone…') status.textContent='No readable QR code found. Try a closer photo without glare.';
  } catch { if(attempt===request) status.textContent='Could not open this photo. Try a JPEG or PNG.'; }
  finally { URL.revokeObjectURL(url); event.target.value=''; }
});
