import React,{useEffect,useRef,useState} from 'react';
import {trailScanLink} from './checkpoint-link.js';
import {createQrReader} from './qr-reader.js';

export function GameScanner({mode,tabletop,onClose}){
  const dialog=useRef(null), video=useRef(null), reader=useRef(null);
  const [status,setStatus]=useState('Opening the camera…');
  useEffect(()=>{
    const modal=dialog.current;
    modal.showModal();
    const read=createQrReader({
      video:video.current,onStatus:setStatus,
      onCode(code){
        const link=trailScanLink(code,location.origin,mode,tabletop?'demo':'map');
        if(!link)return false;
        location.assign(link);
        return true;
      }
    });
    reader.current=read;
    void read.camera();
    addEventListener('pagehide',read.stop);
    return ()=>{removeEventListener('pagehide',read.stop);read.stop();modal.close();};
  },[mode,tabletop]);
  return <dialog ref={dialog} className="game-scanner" aria-labelledby="camera-title" onCancel={e=>{e.preventDefault();onClose();}}>
    <header><h2 id="camera-title">Scan a {mode==='start'?'starting sign':'checkpoint'}</h2><button type="button" onClick={onClose} aria-label="Close camera">×</button></header>
    <video ref={video} muted playsInline hidden aria-label="Live QR camera"/>
    <p role="status">{status}</p>
    <label htmlFor="game-qr-photo">Or choose a QR photo</label>
    <input id="game-qr-photo" type="file" accept="image/*" onChange={e=>{void reader.current?.photo(e.target.files?.[0]);e.target.value='';}}/>
  </dialog>;
}
