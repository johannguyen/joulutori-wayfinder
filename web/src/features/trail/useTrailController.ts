import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import rawMarket from '../../../../data/market.json';
import type { Market, MarketNode } from '../../models/market.ts';
import type { ScanMode, TrailGift, TrailRound } from '../../models/trail.ts';
import { chooseBackend, rememberBackend } from '../../services/backend-preference.ts';
import { printedTrailURL } from '../../services/checkpoint-links.ts';
import { errorMessage, HttpError } from '../../services/http.ts';
import { validMarket } from '../../services/planner-api.ts';
import { gameCall } from '../../services/trail-api.ts';
import { forgetRound, rememberRound, roundToken } from '../../services/trail-session.ts';
import { trailLaunch } from './trailLaunch.ts';

function checkedMarket(value: unknown): Market {
  if (!validMarket(value)) throw new Error('Invalid bundled market layout.');
  return value;
}
const market = checkedMarket(rawMarket);
function expiredRound(){
  forgetRound();
  location.replace('/');
}
const { replacement, initialScan, initialStart, mapView, tabletop, localhost } = trailLaunch(location.href);
// Old printed URLs remain valid and open the new map even in the native phone camera.
if(replacement)history.replaceState(null,'',replacement);
const pickerEnabled=localhost||tabletop;
const gameURL=tabletop?'/game?demo=1':'/game';
const cleanURL=()=>history.replaceState(null,'',mapView?gameURL:'/');
export const scannerUrl=(mode: ScanMode)=>'/checkpoint.html?'+new URLSearchParams({trail:mode,...(mapView?{view:tabletop?'demo':'map'}:{})});
export const tabletopScan=(id: string)=>'/game?'+new URLSearchParams({demo:'1',scan:id});
export const completionTitle='Congratulations, you found the mystery stall!';
export const giftWin='Congratulations, you won a gift!';
export function useTrailController(){
  const [journey,setJourney]=useState<TrailRound | null>(null), [busy,setBusy]=useState(true), [notice,setNotice]=useState('');
  const [wrong,setWrong]=useState<string | null>(null), [retry,setRetry]=useState(false), [scanMode,setScanMode]=useState<ScanMode | null>(null);
  const [labelOpen,setLabelOpen]=useState(false),[labelId,setLabelId]=useState(initialScan??initialStart??'gate-kauppakatu'),[qr,setQr]=useState('');
  const [openPrize,setOpenPrize]=useState<TrailGift | null>(null);
  useEffect(()=>{
    const latest=journey?.earned?.at(-1);
    if(notice===giftWin&&latest)setOpenPrize(latest);
  },[notice,journey]);
  const demoDrawer=useRef<HTMLDialogElement>(null);
  const [printable,setPrintable]=useState<Array<[MarketNode, string]>>([]),[printing,setPrinting]=useState(false);
  const index=useMemo(()=>new Map(market.nodes.map(n=>[n.id,n])),[]);
  const signs=useMemo(()=>market.nodes.filter(n=>n.kind==='stall'||n.kind==='gate').sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true})),[]);
  const qrUrl=(id: string)=>printedTrailURL(id,location.origin);
  const validSign=(id: string)=>{
    const kind=index.get(id)?.kind;
    return kind==='stall'||kind==='gate';
  };
  async function begin(start: string,force=false){
    const t=await gameCall('start',{start,preferred:chooseBackend(),force});
    rememberRound(t.token);
    rememberBackend(t.backend);
    return t;
  }
  async function applyScan(entry: TrailRound | null,sign: string,{newRound=false,announce=setNotice,rememberWrong=setWrong}={}){
    rememberWrong(null);
    if(!entry){
      const updated=await begin(sign);
      announce('Round started.');
      return updated;
    }
    if(entry.complete){
      if(sign===entry.marker&&!newRound){
        announce('You’ve reached this stall. Play again whenever you’re ready.');
        return entry;
      }
      const updated=await begin(sign,sign===entry.marker);
      announce('New round started.');
      return updated;
    }
    if(entry.marker===sign){
      announce('Already stamped. Find the next sign.');
      return entry;
    }
    try{
      const updated=await gameCall('scan',{token:entry.token,checkpoint:sign,index:entry.index});
      rememberBackend(updated.backend);
      announce(updated.stamp?.won&&!updated.replayed?giftWin:updated.complete?'Trail complete.':updated.stamp?.previousRoute?
        'Follow the last route.':'Checkpoint stamped. The quieter route was checked again.');
      return updated;
    }catch(error){
      if(error instanceof HttpError&&error.status===404&&mapView){expiredRound();return entry;}
      if(!(error instanceof HttpError)||error.status!==409)throw error;
      rememberWrong(sign);
      announce(mapView?'That isn’t the next checkpoint. Follow the footsteps to the next sign.':'That isn’t the next checkpoint. Follow the footsteps, or start a fresh round from this sign.');
      return entry;
    }
  }

  async function scanHere(sign: string){
    setScanMode(null);
    if(busy||!validSign(sign))return;
    setBusy(true);setRetry(false);setNotice('');
    try{
      const updated=await applyScan(journey,sign,{newRound:!!journey?.complete});
      setJourney(updated);
      if(localhost&&updated!==journey)demoDrawer.current?.close();
    }
    catch(error){setNotice(errorMessage(error));}
    finally{setBusy(false);}
  }
  useEffect(()=>{
    let mounted=true;
    async function boot(){
      const linkSign=initialScan??initialStart;
      if(linkSign&&!validSign(linkSign))throw new Error('Unrecognized QR. Scan a stall or gate sign.');
      const token=roundToken();
      let entry: TrailRound | null=null;
      if(token){
        try{entry=await gameCall('resume',{token});}
        catch(error){
          if(!(error instanceof HttpError)||error.status!==404)throw error;
          if(!mounted)return;
          if(mapView&&!linkSign){expiredRound();return;}
          forgetRound();
        }
      }
      if(!mounted)return;
      if(linkSign)entry=await applyScan(entry,linkSign,{
        newRound:mapView&&!!initialStart,
        announce:message=>{if(mounted)setNotice(message);},
        rememberWrong:id=>{if(mounted)setWrong(id);}
      });
      if(!mounted)return;
      setJourney(entry);cleanURL();
    }
    boot().catch(error=>{if(mounted){setNotice(errorMessage(error));setRetry(true);}}).finally(()=>{if(mounted)setBusy(false);});
    return()=>{mounted=false;};
  },[]);
  useEffect(()=>{
    if(!mapView)return;
    const token=journey?.token;if(!token)return;
    let active=true,checking=false;
    async function verifyRound(){
      if(!active||checking||document.visibilityState==='hidden'||roundToken()!==token)return;
      checking=true;
      try{await gameCall('resume',{token});}
      catch(error){if(active&&error instanceof HttpError&&error.status===404&&roundToken()===token)expiredRound();}
      finally{checking=false;}
    }
    function onReturn(event: PageTransitionEvent){if(event.persisted)void verifyRound();}
    document.addEventListener('visibilitychange',verifyRound);
    addEventListener('pageshow',onReturn);
    return()=>{
      active=false;document.removeEventListener('visibilitychange',verifyRound);removeEventListener('pageshow',onReturn);
    };
  },[journey?.token]);
  useEffect(()=>{
    if(!labelOpen||!validSign(labelId)||mapView)return;let stop=false;setQr('');
    QRCode.toDataURL(qrUrl(labelId),{width:300,margin:4,errorCorrectionLevel:'M'}).then(data=>{if(!stop)setQr(data);}).catch(()=>{if(!stop)setNotice('Could not generate that label.');});
    return()=>{stop=true;};
  },[labelOpen,labelId,index]);
  async function replay(id: string){
    if(busy||!validSign(id))return;
    setBusy(true);setRetry(false);
    try{const j=await begin(id,true);setJourney(j);setWrong(null);setNotice('New mystery round started. Follow the footsteps to your next checkpoint.');}
    catch(error){setNotice(errorMessage(error));}
    finally{setBusy(false);}
  }
  async function leave(){
    if(busy||!journey?.token||!window.confirm('Leave this trail?'))return;
    setBusy(true);
    try{
      await gameCall('leave',{token:journey.token});
      forgetRound();
      setJourney(null);setWrong(null);setNotice('');setRetry(false);setScanMode(null);
      setLabelId('gate-kauppakatu');setQr('');setLabelOpen(false);
      demoDrawer.current?.close();cleanURL();
    }catch(error){setNotice(errorMessage(error));}
    finally{setBusy(false);}
  }
  async function printLabels(){
    setPrinting(true);
    try{
      const next: Array<[MarketNode, string]>=[];for(const n of signs)next.push([n,await QRCode.toDataURL(qrUrl(n.id),{width:255,margin:4,errorCorrectionLevel:'M'})]);
      setPrintable(next);setTimeout(()=>window.print(),120);
    }catch{setNotice('Could not generate the print sheet.');}
    finally{setPrinting(false);}
  }
  return { journey, busy, notice, wrong, retry, scanMode, setScanMode, labelOpen, setLabelOpen, labelId, setLabelId,
    qr, openPrize, setOpenPrize, demoDrawer, printable, printing, index, signs, validSign, replay, leave, scanHere, printLabels,
    mapView, localhost, pickerEnabled };
}
