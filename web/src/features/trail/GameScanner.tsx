import {useEffect,useRef,useState} from 'react';
import {trailSignId} from '../../services/checkpoint-links.ts';
import {createQrReader} from '../../services/qr-reader.ts';

import type { ScanMode } from '../../models/trail.ts';

type ScannerProps = { mode: ScanMode; onClose(): void; onScan(id: string): void };
export function GameScanner({mode,onClose,onScan}: ScannerProps){
  const dialog=useRef<HTMLDialogElement>(null), video=useRef<HTMLVideoElement>(null);
  const reader=useRef<ReturnType<typeof createQrReader> | null>(null);
  const [status,setStatus]=useState('Opening the camera…');
  useEffect(()=>{
    const modal=dialog.current;
    const target=video.current;
    if(!modal||!target)return;
    modal.showModal();
    const read=createQrReader({
      video:target,onStatus:setStatus,
      onCode(code){
        const id=trailSignId(code,location.origin);
        if(!id)return false;
        onScan(id);
        return true;
      }
    });
    reader.current=read;
    void read.camera();
    addEventListener('pagehide',read.stop);
    return ()=>{removeEventListener('pagehide',read.stop);read.stop();modal.close();};
  },[mode,onScan]);
  return <dialog ref={dialog} className="game-scanner" aria-labelledby="camera-title" onCancel={e=>{e.preventDefault();onClose();}}>
    <header><h2 id="camera-title">Scan a {mode==='start'?'starting sign':'checkpoint'}</h2><button type="button" onClick={onClose} aria-label="Close camera">×</button></header>
    <video ref={video} muted playsInline hidden aria-label="Live QR camera"/>
    <p role="status">{status}</p>
    <label htmlFor="game-qr-photo">Or choose a QR photo</label>
    <input id="game-qr-photo" type="file" accept="image/*" onChange={e=>{void reader.current?.photo(e.target.files?.[0]);e.target.value='';}}/>
  </dialog>;
}
