import React,{useEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import QRCode from 'qrcode';
import market from '../../data/market.json';
import mapImage from '../assets/joulutori-2026.webp';
import './trail.css';
import './game-map.css';
import {GameScanner} from './game-scanner.jsx';
import {printedTrailURL} from './checkpoint-link.js';

const stateKey='joulutori.trail.token';
const backendKey='joulutori-wayfinder.backend';
const sessionMemory={};
function get(key){try{return localStorage.getItem(key);}catch{return sessionMemory[key]??null;}}
function set(key,value){sessionMemory[key]=value;try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}catch{}}
function forgetRound(){
  set(stateKey,null);
  try{sessionStorage.removeItem(backendKey);}catch{}
}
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
const scannerUrl=mode=>'/checkpoint.html?'+new URLSearchParams({trail:mode,...(mapView?{view:tabletop?'demo':'map'}:{})});
const tabletopScan=id=>'/game?'+new URLSearchParams({demo:'1',scan:id});
const completionTitle='Congratulations, you found the mystery stall!';
const giftWin='Congratulations, you won a gift!';
const labelFor=(node)=>node?.kind==='junction' ? node.name.replace(/^Aisle by stall /,'Trail sign by stall ') : node?.name??'Unknown location';
async function gameCall(command,body) {
  const response=await fetch('/api/trail/'+command,body?{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(6000)
  }:{cache:'no-store',signal:AbortSignal.timeout(6000)});
  let payload;try{payload=await response.json();}catch{throw new Error('Secret Trail is unavailable. Try again shortly.');}
  if(!response.ok)throw Object.assign(new Error(payload.error??'Secret Trail is unavailable.'),{status:response.status});
  return payload;
}
function footprints(points){
  const marks=[];
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],angle=Math.atan2(b.y-a.y,b.x-a.x);
    const len=Math.hypot(b.x-a.x,b.y-a.y);
    if(!len)continue;
    const n=Math.max(1,Math.floor(len/16));
    for(let j=0;j<n;j++){
      const t=(j+.5)/n, off=marks.length%2===0?3:-3;
      marks.push({side:off>0?1:-1,x:a.x+(b.x-a.x)*t-Math.sin(angle)*off,y:a.y+(b.y-a.y)*t+Math.cos(angle)*off,angle:angle*180/Math.PI+90});
    }
  }
  return marks;
}
const MAP_W=1050, MAP_H=668;
function focusBox(points,ratio){
  if(!points.length)return [0,0,MAP_W,MAP_H];
  const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
  const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
  const minW=Math.max(160,x1-x0+100),minH=Math.max(140,y1-y0+94);
  let w=Math.max(minW,minH*ratio),h=w/ratio;
  if(w>MAP_W||h>MAP_H){w=Math.min(w,MAP_W);h=Math.min(h,MAP_H);}
  const x=Math.max(0,Math.min(MAP_W-w,(x0+x1-w)/2));
  const y=Math.max(0,Math.min(MAP_H-h,(y0+y1-h)/2));
  return [x,y,w,h];
}
function TrailMap({state,index}){
  const [aspect,setAspect]=useState(1.25);
  const svg=useRef(null);
  useEffect(()=>{
    const node=svg.current;
    if(!node||typeof ResizeObserver==='undefined')return;
    const observer=new ResizeObserver(([entry])=>{
      const {width,height}=entry.contentRect;
      if(width>0&&height>0)setAspect(width/height);
    });
    observer.observe(node);
    return()=>observer.disconnect();
  },[]);
  const from=index.get(state?.position), targetNode=index.get(state?.next?.checkpoint);
  const pts=state?.next?.points??[];
  const to=pts.at(-1);
  const marks=footprints(pts), cadence=Math.min(145,2100/Math.max(1,marks.length));
  const box=focusBox(pts.length?[...pts,...(from?[from]:[])]:from?[from]:[],aspect);
  const line=pts.map(p=>p.x+','+p.y).join(' ');
  return <svg ref={svg} className="game-map" viewBox={box.join(' ')} role="img"
    aria-label={to?'Footsteps to '+labelFor(targetNode):state?.complete?'Arrival checkpoint':'Keskustori Christmas market map'}
    preserveAspectRatio="xMidYMid meet">
    <image className="market-image" href={mapImage} x="0" y="0" width={MAP_W} height={MAP_H} preserveAspectRatio="none" aria-hidden="true"/>
    {pts.length>1&&<>
      <polyline data-current-leg points={line} fill="none" stroke="#fff9df" strokeWidth="10" opacity=".94" strokeLinejoin="round" strokeLinecap="round"/>
      <polyline points={line} fill="none" stroke="#564224" strokeWidth="1.25" strokeDasharray="2 7" strokeLinejoin="round"/>
      {marks.map(({x,y,angle,side},i)=><g key={i} className="shoeprint" transform={'translate('+x+' '+y+') rotate('+angle+')'}
        style={{'--step-delay':i*cadence+'ms','--walk-cycle':marks.length*cadence+1800+'ms'}} fill="#302115" aria-hidden="true">
        <g transform={'scale('+(side*.75)+' .75)'}><path d="M-1.6 1.1c-1.4-2.2-2-4.1-1.1-6C-1.4-7.9 2.2-8 3.2-5.5c.8 2-.4 3.9-1 6.6zM-1.2 2.4l3.2.2-.3 2.1c-.2 1.4-3 1.3-3.1-.1z"/>
          <path d="M-2.6-4.8h5.3m-5.1 2.2h4.5" stroke="#f0d7a1" strokeWidth=".55" opacity=".56"/></g>
      </g>)}
    </>}
    {from&&<g transform={'translate('+from.x+' '+from.y+')'}><circle r="9" fill="#204b3a" stroke="#fff9e6" strokeWidth="2"/><circle r="2" fill="#fff9e6"/><text className="map-pin-label" y="24" textAnchor="middle" fill="#173629" fontWeight="bold" fontSize="12">YOU</text></g>}
    {to&&<g transform={'translate('+to.x+' '+to.y+')'}><rect x="-7" y="-7" width="14" height="14" transform="rotate(45)" fill="#8d422b" stroke="#fff9e6" strokeWidth="2"/><text className="map-pin-label" y="-15" textAnchor="middle" fill="#4c2418" fontSize="12" fontWeight="bold">NEXT</text></g>}
  </svg>;
}
function Game(){
  const [journey,setJourney]=useState(null), [busy,setBusy]=useState(true), [notice,setNotice]=useState('');
  const [wrong,setWrong]=useState(null), [retry,setRetry]=useState(false), [scanMode,setScanMode]=useState(null);
  const [labelOpen,setLabelOpen]=useState(false),[labelId,setLabelId]=useState(initialScan??initialStart??'gate-kauppakatu'),[qr,setQr]=useState('');
  const demoDrawer=useRef(null);
  const [printable,setPrintable]=useState([]),[printing,setPrinting]=useState(false);
  const index=useMemo(()=>new Map(market.nodes.map(n=>[n.id,n])),[]);
  const signs=useMemo(()=>market.nodes.filter(n=>n.kind==='stall'||n.kind==='gate').sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true})),[]);
  const qrUrl=id=>printedTrailURL(id,location.origin);
  const validSign=id=>['stall','gate'].includes(index.get(id)?.kind);
  function engine(){
    try{const b=sessionStorage.getItem(backendKey);if(b==='rust'||b==='dotnet')return b;}catch{}
    return Math.random()<.5?'rust':'dotnet';
  }
  async function begin(start,force=false){
    const t=await gameCall('start',{start,preferred:engine(),force});
    set(stateKey,t.token);
    try{sessionStorage.setItem(backendKey,t.backend);}catch{}
    return t;
  }
  async function applyScan(entry,sign,{newRound=false,announce=setNotice,rememberWrong=setWrong}={}){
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
      try{sessionStorage.setItem(backendKey,updated.backend);}catch{}
      announce(updated.stamp?.won&&!updated.replayed?giftWin:updated.complete?'Trail complete.':updated.stamp?.previousRoute?
        'Follow the last route.':'Checkpoint stamped. The quieter route was checked again.');
      return updated;
    }catch(error){
      if(error.status===404&&mapView){expiredRound();return entry;}
      if(error.status!==409)throw error;
      rememberWrong(sign);
      announce(mapView?'That isn’t the next checkpoint. Follow the footsteps to the next sign.':'That isn’t the next checkpoint. Follow the footsteps, or start a fresh round from this sign.');
      return entry;
    }
  }

  async function scanHere(sign){
    setScanMode(null);
    if(busy||!validSign(sign))return;
    setBusy(true);setRetry(false);setNotice('');
    try{
      const updated=await applyScan(journey,sign,{newRound:!!journey?.complete});
      setJourney(updated);
      if(localhost&&updated!==journey)demoDrawer.current?.close();
    }
    catch(error){setNotice(error.message);}
    finally{setBusy(false);}
  }
  useEffect(()=>{
    let mounted=true;
    async function boot(){
      const linkSign=initialScan??initialStart;
      if(linkSign&&!validSign(linkSign))throw new Error('Unrecognized QR. Scan a stall or gate sign.');
      const token=get(stateKey);
      let entry=null;
      if(token){
        try{entry=await gameCall('resume',{token});}
        catch(error){
          if(error.status!==404)throw error;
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
    boot().catch(error=>{if(mounted){setNotice(error.message);setRetry(true);}}).finally(()=>{if(mounted)setBusy(false);});
    return()=>{mounted=false;};
  },[]);
  useEffect(()=>{
    if(!mapView)return;
    const token=journey?.token;if(!token)return;
    let active=true,checking=false;
    async function verifyRound(){
      if(!active||checking||document.visibilityState==='hidden'||get(stateKey)!==token)return;
      checking=true;
      try{await gameCall('resume',{token});}
      catch(error){if(active&&error.status===404&&get(stateKey)===token)expiredRound();}
      finally{checking=false;}
    }
    function onReturn(event){if(event.persisted)void verifyRound();}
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
  async function replay(id){
    if(busy||!validSign(id))return;
    setBusy(true);setRetry(false);
    try{const j=await begin(id,true);setJourney(j);setWrong(null);setNotice('New mystery round started. Follow the footsteps to your next checkpoint.');}
    catch(error){setNotice(error.message);}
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
    }catch(error){setNotice(error.message);}
    finally{setBusy(false);}
  }
  async function printLabels(){
    setPrinting(true);
    try{
      const next=[];for(const n of signs)next.push([n,await QRCode.toDataURL(qrUrl(n.id),{width:255,margin:4,errorCorrectionLevel:'M'})]);
      setPrintable(next);setTimeout(()=>window.print(),120);
    }catch{setNotice('Could not generate the print sheet.');}
    finally{setPrinting(false);}
  }
  const next=index.get(journey?.next?.checkpoint);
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
    const heading=journey?.complete?completionTitle:active?labelFor(next):busy?'Opening the trail…':'Scan a starting sign';
    const stamp=journey?`${journey.index} ${journey.index===1?'checkpoint':'checkpoints'} stamped`:'';
    function openDemo(){
      if(localhost)setLabelId(journey?.next?.checkpoint??journey?.marker??'gate-kauppakatu');
      demoDrawer.current.showModal();
    }
    return <div className="parchment-game">
      <main className="game-stage">
        <section className="game-target" data-leg-index={journey?.index} data-next-checkpoint={journey?.next?.checkpoint}>
          <div className="game-heading">
            <h1>{heading}</h1>
            <button type="button" className="demo-toggle" onClick={openDemo} aria-label="Demo &amp; setup" title="Demo &amp; setup">⋯</button>
          </div>
          {(!journey||active&&journey.index===0)&&<p className="game-hint">{active
            ? 'Follow the footprints, then tap Check in at the next sign.'
            : 'Tap Start and scan any stall or gate QR.'}</p>}
          {tabletop&&stamp&&<p className="stamp-progress">{stamp}</p>}
        </section>
        <section className="map-card-trail" aria-label="Current trail leg">
          <TrailMap key={journey?journey.token+':'+journey.index:'idle'} state={journey} index={index}/>
        </section>
        <div className="game-dock">
          {status&&<p className={'game-status'+(status===giftWin?' game-win':'')} role="status">{status}</p>}
          {!!journey?.earned?.length&&<p className="game-gift">
            {journey.earned.map(gift=><span key={gift.code}>✦ {gift.name} · Demo code <strong>{gift.code}</strong></span>)}
          </p>}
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
          <h2>{journey.complete?'You found '+labelFor(index.get(journey.destination))+'!':journey.next?.mystery?'Mystery stall':labelFor(next)}</h2>
          <p>{journey.complete?'You followed the trail to its secret destination.':
            journey.next?.mystery?`Follow the last footprints, then look ${journey.next.approach} for the stall’s QR. Scan it to reveal where the trail ends.`:
            journey.next?.meters+' m to the '+(next?.kind==='gate'?'gate':'stall')+' sign'}</p>
          <p className="stamp-progress">✦ {journey.index} {journey.index===1?'checkpoint':'checkpoints'} stamped</p>
          {journey.earned?.map(gift=><div key={gift.code} className="gift" role="status"><strong>✦ {gift.name}</strong><p>Demo prize code: <b>{gift.code}</b>. No real redemption.</p></div>)}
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
createRoot(document.getElementById('secret-trail')).render(<Game/>);
