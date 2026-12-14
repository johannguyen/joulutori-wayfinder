import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import QRCode from 'qrcode';
import rawMarket from '../../../../data/market.json';
import { required } from '../../dom.ts';
import type { Market, MarketNode } from '../../models/market.ts';
import type { ScanMode, TrailGift, TrailRound } from '../../models/trail.ts';
import { chooseBackend, rememberBackend } from '../../services/backend-preference.ts';
import { printedTrailURL } from '../../services/checkpoint-links.ts';
import { errorMessage, HttpError } from '../../services/http.ts';
import { validMarket } from '../../services/planner-api.ts';
import { gameCall } from '../../services/trail-api.ts';
import { labelFor } from '../../services/trail-map.ts';
import { forgetRound, rememberRound, roundToken } from '../../services/trail-session.ts';
import { PrizeReceipt } from './PrizeReceipt.tsx';
import { GameScanner } from './GameScanner.tsx';
import { TrailMap } from './TrailMap.tsx';
import './trail.css';
import './game-map.css';

function checkedMarket(value: unknown): Market {
  if (!validMarket(value)) throw new Error('Invalid bundled market layout.');
  return value;
}
const market = checkedMarket(rawMarket);
function expiredRound(){
  forgetRound();
  location.replace('/');
}
const pauseURL=new URL(location.href);
const query=pauseURL.searchParams;
// Old printed URLs remain valid and open the new map even in the native phone camera.
if(pauseURL.pathname==='/game.html'||(pauseURL.pathname==='/'&&(query.has('scan')||query.has('start')))){
  pauseURL.pathname='/game';
  history.replaceState(null,'',pauseURL.pathname+pauseURL.search);
}
const initialScan=query.get('scan'), initialStart=query.get('start');
const mapView=pauseURL.pathname==='/game';
const tabletop=mapView&&query.get('demo')==='1';
const localhost=mapView&&['localhost','127.0.0.1','[::1]'].includes(location.hostname);
const pickerEnabled=localhost||tabletop;
const gameURL=tabletop?'/game?demo=1':'/game';
const cleanURL=()=>history.replaceState(null,'',mapView?gameURL:'/');
const scannerUrl=(mode: ScanMode)=>'/checkpoint.html?'+new URLSearchParams({trail:mode,...(mapView?{view:tabletop?'demo':'map'}:{})});
const tabletopScan=(id: string)=>'/game?'+new URLSearchParams({demo:'1',scan:id});
const completionTitle='Congratulations, you found the mystery stall!';
const giftWin='Congratulations, you won a gift!';
function Game(){
  const [journey,setJourney]=useState<TrailRound | null>(null), [busy,setBusy]=useState(true), [notice,setNotice]=useState('');
  const [wrong,setWrong]=useState<string | null>(null), [retry,setRetry]=useState(false), [scanMode,setScanMode]=useState<ScanMode | null>(null);
  const [labelOpen,setLabelOpen]=useState(false),[labelId,setLabelId]=useState(initialScan??initialStart??'gate-kauppakatu'),[qr,setQr]=useState('');
  const [openPrize,setOpenPrize]=useState<TrailGift | null>(null);
  useEffect(()=>{
    const latest=journey?.earned?.at(-1);
    if(notice===giftWin&&latest)setOpenPrize(latest);
  },[notice,journey]);
  const prizeDialog=openPrize?<PrizeReceipt key={openPrize.receipt} gift={openPrize} close={()=>setOpenPrize(null)}/>:null;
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
  const next=journey?.next?index.get(journey.next.checkpoint):undefined;
  const labels=<section className="trail-card labels">
        {!mapView&&<><h2>QR signs</h2><p>Print the signs or test a scan without a camera.</p></>}
        <label htmlFor="demo-label">Sign location</label><select id="demo-label" value={labelId} onChange={e=>setLabelId(e.target.value)}>
          {signs.map(n=><option value={n.id} key={n.id}>{labelFor(n)}</option>)}</select>
        {!mapView&&qr&&<div className="qr-box"><img src={qr} alt={'QR sign for '+labelFor(index.get(labelId))}/><a href={qr} download={labelId+'.png'} className="text-link">Download QR</a></div>}
        <div className={localhost?'demo-actions':undefined}>
          <button type="button" className="gold-button" disabled={busy||!validSign(labelId)} onClick={()=>mapView?scanHere(labelId):location.assign(tabletopScan(labelId))}>Scan selected QR <span aria-hidden="true">▦</span></button>
          {localhost&&journey&&<button type="button" className="quiet-button" onClick={leave} disabled={busy}>Leave trail</button>}
        </div>
        {!mapView&&<button className="quiet-button print-button" onClick={printLabels} disabled={printing}>{printing?'Preparing signs…':'Print all demo signs'}</button>}
      </section>;
  const scanner=scanMode&&<GameScanner mode={scanMode} onClose={()=>setScanMode(null)} onScan={scanHere}/>;
  if(mapView){
    const active=journey&&!journey.complete;
    const status=/^(Round started|Checkpoint stamped\. The quieter|Trail complete|New round)/.test(notice)?'':notice;
    const heading=journey?.complete?completionTitle:active?'Go to '+labelFor(next):busy?'Opening the trail…':'Scan a starting sign';
    function openDemo(){
      if(localhost)setLabelId(journey?.next?.checkpoint??journey?.marker??'gate-kauppakatu');
      demoDrawer.current?.showModal();
    }
    return <div className="parchment-game">
      <main className="game-stage">
        <section className="map-card-trail" aria-label="Current trail leg" data-leg-index={journey?.index} data-next-checkpoint={journey?.next?.checkpoint}>
          <header className="game-target game-heading">
            <h1>{heading}</h1>
            <button type="button" className="demo-toggle" onClick={openDemo} aria-label="Demo &amp; setup" title="Demo &amp; setup">⋯</button>
          </header>
          <TrailMap key={journey?journey.token+':'+journey.index:'idle'} state={journey} index={index} cleanArtwork/>
        </section>
        <div className="game-dock">
          {status&&<p className={'game-status'+(status===giftWin?' game-win':'')} role="status">{status}</p>}
          {!!journey?.earned?.length&&<div className="game-gift">
            {journey.earned.map(gift=><button type="button" className="gift-link" key={gift.receipt} onClick={()=>setOpenPrize(gift)}>Gift QR</button>)}
          </div>}
          {prizeDialog}
          <button className="gold-button" type="button" disabled={busy}
            onClick={()=>retry?location.reload():setScanMode(active?'next':'start')}>{retry?'Retry':active?'Check in':'Start'}</button>
        </div>
      </main>
      <dialog ref={demoDrawer} className="game-demo" aria-labelledby="demo-heading">
        <div className="game-demo-title"><h2 id="demo-heading">Demo &amp; setup</h2><form method="dialog"><button type="submit" className="quiet-button" aria-label="Close demo controls">Close</button></form></div>
        <p><a href="/">QR signs &amp; setup</a> · <a href="/planner.html">Developer route lab</a></p>
        {pickerEnabled?labels:<a className="quiet-button" href="/game?demo=1">Open tabletop mode</a>}
        {!localhost&&journey&&<button type="button" className="quiet-button" onClick={leave} disabled={busy}>Leave trail</button>}
      </dialog>
      {scanner}
    </div>;
  }
  return <div className="trail-home">
    <header className="trail-top"><div><a href="/">❄ <b>Secret Trail</b></a><span>TAMPERE JOULUTORI</span></div><nav aria-label="Trail views"><a href="/game">Open game map</a><button onClick={()=>setLabelOpen(v=>!v)} className="quiet-button" aria-expanded={labelOpen}>{labelOpen?'Close QR signs':'QR signs'}</button></nav></header>
    <main>
      <section className="trail-hero">
        <p className="kicker">✦ THE CHRISTMAS MARKET QUEST</p>
        <h1>Follow the <em>footsteps.</em></h1>
        <p>Scan any stall or gate to begin. Follow the route one sign at a time.</p>
      </section>
      {notice&&<p className="notice" role="status">{notice}</p>}
      {retry&&<button className="quiet-button" onClick={()=>location.reload()}>Retry last scan</button>}
      <div className="trail-grid">
        {!journey?<section className="trail-card"><p className="kicker">01 · START YOUR TRAIL</p><h2>{busy?'Opening the trail…':'Scan a starting sign'}</h2>
          <p>Use your camera to scan a QR at any stall or gate. Your first footsteps appear automatically.</p>
          <a className="gold-button" href={scannerUrl('start')}>Scan a start QR <span aria-hidden="true">▦</span></a>
        </section>:<section className="trail-card" data-next-checkpoint={journey.next?.checkpoint}>
          <p className="kicker">{journey.complete?'TRAIL COMPLETE':'NEXT CHECKPOINT · '+(journey.index+1)}</p>
          <h2>{journey.complete?completionTitle:'Go to '+labelFor(next)}</h2>
          <p className="stamp-progress">✦ {journey.index} {journey.index===1?'checkpoint':'checkpoints'} stamped</p>
          {journey.earned?.map(gift=><button type="button" className="gift-link" key={gift.receipt} onClick={()=>setOpenPrize(gift)}>Gift QR</button>)}
          {prizeDialog}
          {journey.complete?<><button className="gold-button" onClick={()=>replay(journey.marker)} disabled={busy}>Play again from here <span aria-hidden="true">→</span></button>
            <a className="text-link" href={scannerUrl('start')}>Scan a different location</a></>:<>
            <a className="gold-button" href={scannerUrl('next')}>Scan the next checkpoint <span aria-hidden="true">▦</span></a>
            <p className="detail">Only the correct QR reveals the next stretch. Pause walking to scan.</p>
            {wrong&&<button className="quiet-button" onClick={()=>replay(wrong)} disabled={busy}>Start a new round here</button>}
            <button className="text-link secondary-text" onClick={leave}>Leave trail</button>
          </>}
        </section>}
        <section className="map-card-trail">
          <div><p className="kicker">THE TRAIL MAP</p><small>Joulutori 2026 map · Demo route</small></div>
          {journey?<TrailMap key={journey.token+':'+journey.index} state={journey} index={index}/>:<div className="sealed"><span aria-hidden="true">✦</span><p>The route is hidden until you scan a stall or gate.</p></div>}
        </section>
      </div>
      {labelOpen&&labels}
      <footer>Free demo · simulated crowds and gifts · no camera footage uploaded. {journey?.backend&&(journey.backend==='rust'?'Rust route':'ASP.NET Core route')} <a href="/planner.html">Developer route lab</a></footer>
    </main>
    <div className="trail-print">{printable.map(([n,src])=><article key={n.id}><strong>{labelFor(n)}</strong><img src={src} alt=""/><span>{n.id}</span></article>)}</div>
  </div>;
}
createRoot(required('#secret-trail', HTMLElement)).render(<Game/>);
