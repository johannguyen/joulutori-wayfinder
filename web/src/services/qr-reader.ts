import jsQR from 'jsqr';

interface QrReaderOptions {
  video: HTMLVideoElement;
  onCode(code: string): boolean;
  onStatus(message: string): void;
  badCodeMessage?: string;
  cameraPrompt?: string;
}

// Frames stay on-device. Each reader owns and closes just its own video stream.
export function createQrReader({video,onCode,onStatus,badCodeMessage='That QR is not a stall or gate sign for this game.',cameraPrompt='Point the camera at a stall or gate QR.'}: QrReaderOptions){
  const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true});
  let stream: MediaStream | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let attempt=0;
  const stop=()=>{
    attempt++;
    clearInterval(timer);
    stream?.getTracks().forEach(track=>track.stop());
    stream=null;
    video.srcObject=null;
    video.hidden=true;
  };
  function scan(source: CanvasImageSource,w: number,h: number){
    if(!ctx||!w||!h)return false;
    const scale=Math.min(1,1000/Math.max(w,h));
    canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    const match=jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'attemptBoth'});
    if(!match)return false;
    if(!onCode(match.data)){onStatus(badCodeMessage);return null;}
    stop();
    return true;
  }
  async function camera(){
    stop();
    if(!navigator.mediaDevices?.getUserMedia){
      onStatus('Live camera needs HTTPS on a phone. Choose a QR photo instead.');
      return;
    }
    const mine=attempt;
    onStatus('Waiting for camera permission…');
    try{
      const next=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280}},audio:false});
      if(mine!==attempt){next.getTracks().forEach(track=>track.stop());return;}
      stream=next;video.srcObject=stream;video.hidden=false;
      await video.play();
      if(mine!==attempt)return;
      onStatus(cameraPrompt);
      timer=setInterval(()=>{
        try{scan(video,video.videoWidth,video.videoHeight);}
        catch{stop();onStatus('Camera could not be read. Try a QR photo instead.');}
      },180);
    }catch{if(mine===attempt){stop();onStatus('Camera unavailable or permission denied. Try a QR photo.');}}
  }
  async function photo(file?: File){
    if(!file)return;
    stop();
    const mine=attempt;
    if(file.size>20*1024*1024){onStatus('Choose a QR photo under 20 MB.');return;}
    onStatus('Reading photo on this device…');
    const url=URL.createObjectURL(file);
    try{
      const img=new Image();img.src=url;await img.decode();
      if(mine!==attempt)return;
      if(scan(img,img.naturalWidth,img.naturalHeight)===false)onStatus('No matching QR found. Try a closer photo without glare.');
    }catch{if(mine===attempt)onStatus('Could not open this photo. Try a JPEG or PNG.');}
    finally{URL.revokeObjectURL(url);}
  }
  return {camera,photo,stop};
}
