import React,{useEffect,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import QRCode from 'qrcode';
import {connect,validMarket,validRoute} from './api.js';
import './trail.css';

const stateKey='joulutori.trail.token', playerKey='joulutori.trail.visitor';
const sessionMemory={};
function get(key){try{return localStorage.getItem(key);}catch{return sessionMemory[key]??null;}}
function set(key,value){sessionMemory[key]=value;try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}catch{}}
function playerId(){
  let id=get(playerKey);
  if(!/^[a-f0-9]{32}$/.test(id??'')){
    id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');set(playerKey,id);
  }
  return id;
}
const pauseURL=new URL(location.href);
const query=pauseURL.searchParams;
const initialScan=query.get('scan'), initialStart=query.get('start');
const bases=['auto','west','east','calm'];
const cleanURL=()=>history.replaceState(null,'','/');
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
    const len=Math.hypot(b.x-a.x,b.y-a.y),n=Math.max(1,Math.floor(len/19));
    for(let j=0;j<n;j++){
      const t=(j+.5)/n, off=marks.length%2===0?4:-4;
      marks.push({x:a.x+(b.x-a.x)*t-Math.sin(angle)*off,y:a.y+(b.y-a.y)*t+Math.cos(angle)*off,angle:angle*180/Math.PI+90});
    }
  }
  return marks;
}
function TrailMap({state,index}){
  const from=index.get(state.marker), to=index.get(state.next?.checkpoint);
  const pts=state.next?.points.map(id=>index.get(id)).filter(Boolean)??[];
  if(!from)return null;
  const xs=(pts.length?pts:[from]).map(p=>p.x),ys=(pts.length?pts:[from]).map(p=>p.y);
  const minX=Math.min(...xs), maxX=Math.max(...xs), minY=Math.min(...ys),maxY=Math.max(...ys);
  const w=Math.max(245,maxX-minX+112),h=Math.max(190,maxY-minY+115), cx=(minX+maxX)/2,cy=(minY+maxY)/2;
  const box=[cx-w/2,cy-h/2,w,h].join(' ');
  return <svg className="game-map" viewBox={box} role="img" aria-label={to?'Footsteps to '+labelFor(to):'Arrival checkpoint'} preserveAspectRatio="xMidYMid meet">
    <defs>
      <pattern id="trail-paper" width="17" height="17" patternUnits="userSpaceOnUse"><path d="M17 0H0V17" fill="none" stroke="#847747" opacity=".14" strokeWidth="1.15"/></pattern>
      <radialGradient id="trail-vignette"><stop offset=".35" stopColor="#f8e6ab"/><stop offset="1" stopColor="#b69562"/></radialGradient>
    </defs>
    <rect x={cx-w/2} y={cy-h/2} width={w} height={h} fill="url(#trail-vignette)"/>
    <rect x={cx-w/2} y={cy-h/2} width={w} height={h} fill="url(#trail-paper)"/>
    <g fill="#4a442f" fontSize="13" fontFamily="Georgia"><text x={cx-w/2+17} y={cy-h/2+27}>↑ N</text></g>
    {pts.length>1&&<>
      <polyline points={pts.map(p=>p.x+','+p.y).join(' ')} fill="none" stroke="#846b39" strokeWidth="17" strokeLinecap="round" strokeLinejoin="round" opacity=".19"/>
      <polyline points={pts.map(p=>p.x+','+p.y).join(' ')} fill="none" stroke="#9e7940" strokeWidth="1.3" strokeDasharray="2 7"/>
      {footprints(pts).map(({x,y,angle},i)=><g key={i} transform={'translate('+x+' '+y+') rotate('+angle+')'} fill="#3e3924" aria-hidden="true"><ellipse cy="-3.6" rx="2.5" ry="3.6"/><ellipse cy="2" rx="1.6" ry="1.6"/></g>)}
    </>}
    <g transform={'translate('+from.x+' '+from.y+')'}><circle r="9" fill="#204b3a" stroke="#f8efc6" strokeWidth="2"/><circle r="2" fill="#f8efc6"/><text y="24" textAnchor="middle" fill="#243221" fontWeight="bold" fontSize="12">YOU</text></g>
    {to&&<g transform={'translate('+to.x+' '+to.y+')'}><rect x="-7" y="-7" width="14" height="14" transform="rotate(45)" fill="#8d422b" stroke="#fff1d2" strokeWidth="2"/><text y="-15" textAnchor="middle" fill="#4c2418" fontSize="12" fontWeight="bold">NEXT</text></g>}
  </svg>;
}
function Game(){
  const [lookup,setLookup]=useState(null), [graph,setGraph]=useState(null), [pool,setPool]=useState(null);
  const [start,setStart]=useState(initialStart??initialScan??''), [destination,setDestination]=useState(''), [scenario,setScenario]=useState('auto');
  const [journey,setJourney]=useState(null), [backend,setBackend]=useState(''), [requestState,setRequestState]=useState(true), [notice,setNotice]=useState('');
  const [labelOpen,setLabelOpen]=useState(false),[labelId,setLabelId]=useState(initialStart??'gate-kauppakatu'),[qr,setQr]=useState('');
  const [printable,setPrintable]=useState([]),[printing,setPrinting]=useState(false);
  const index=useMemo(()=>new Map((graph?.nodes??[]).map(n=>[n.id,n])),[graph]);
  const stalls=useMemo(()=>(graph?.nodes??[]).filter(n=>n.kind==='stall').sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true})),[graph]);
  const qrUrl=id=>new URL('/?'+new URLSearchParams({scan:id}),location.origin).href;
  useEffect(()=>{
    let mounted=true;
    async function boot(){
      const result=await connect(); if(!mounted)return;
      setLookup(()=>result);
      const market=await result('/api/market',validMarket);if(!mounted)return;
      setGraph(market);
      gameCall('pool').then(p=>{if(mounted)setPool(p);}).catch(()=>{});
      const token=get(stateKey);
      if(!token){
        const locationId=initialStart??initialScan;
        if(locationId&&!market.nodes.some(n=>n.id===locationId&&n.kind!=='junction')){setStart('');setNotice('Begin by scanning a gate or stall sign, not an aisle checkpoint.');}
        return;
      }
      try{
        let entry=await gameCall('resume',{token});
        if(!mounted)return;
        if(initialScan){
          if(entry.complete){setNotice('Trail complete. Start a new trail before scanning another sign.');}
          else if(entry.next?.checkpoint===initialScan){
            entry=await gameCall('scan',{token,checkpoint:initialScan,index:entry.index});
            if(!mounted)return;
            setNotice(entry.stamp?.won?'A secret gift was found!':'Checkpoint stamped. The next stretch is revealed.');
          }else if(entry.marker===initialScan){setNotice('Already stamped. Find the next checkpoint for this trail.');}
          else{setNotice('That isn’t the next checkpoint. Follow the revealed footsteps.');}
        }
        setJourney(entry);cleanURL();
      }catch(error){if(!mounted)return;if(error.status===404){set(stateKey,null);if(!initialStart&&!initialScan)setStart('');}setNotice(error.message);}
    }
    boot().catch(error=>{if(mounted)setNotice(error.message);}).finally(()=>{if(mounted)setRequestState(false);});
    return()=>{mounted=false;};
  },[]);
  useEffect(()=>{
    if(!labelOpen||!index.has(labelId))return;let stop=false;setQr('');
    QRCode.toDataURL(qrUrl(labelId),{width:300,margin:4,errorCorrectionLevel:'M'}).then(data=>{if(!stop)setQr(data);}).catch(()=>{if(!stop)setNotice('Could not generate that label.');});
    return()=>{stop=true;};
  },[labelOpen,labelId,index]);
  async function begin(event){
    event.preventDefault();
    if(!lookup||requestState||!start||!destination||start===destination)return;
    setRequestState(true);setNotice('');
    try{
      const data=await lookup('/api/route?'+new URLSearchParams({from:start,to:destination,scenario}),validRoute);
      const t=await gameCall('start',{player:playerId(),start,to:destination,path:data.quiet.nodes,entry:start});
      setJourney(t);set(stateKey,t.token);setBackend(data.backend);cleanURL();
    }catch(error){setNotice(error.message);}finally{setRequestState(false);}
  }
  function reset(){
    set(stateKey,null);setJourney(null);setStart('');setDestination('');setNotice('Scan a gate or stall sign to begin another trail.');cleanURL();
    gameCall('pool').then(setPool).catch(()=>{});
  }
  async function printLabels(){
    setPrinting(true);
    try{
      const next=[];for(const n of index.values())next.push([n,await QRCode.toDataURL(qrUrl(n.id),{width:255,margin:4,errorCorrectionLevel:'M'})]);
      setPrintable(next);setTimeout(()=>window.print(),120);
    }catch{setNotice('Could not generate the print sheet.');}
    finally{setPrinting(false);}
  }
  const first=index.get(start), next=index.get(journey?.next?.checkpoint);
  const remaining=journey?.remaining??pool?.remaining, cap=pool?.cap??10;
  return <>
    <header className="trail-top"><div><a href="/">❄ <b>Secret Trail</b></a><span>TAMPERE JOULUTORI</span></div><button onClick={()=>setLabelOpen(v=>!v)} className="quiet-button">{labelOpen?'Close QR signs':'QR signs'}</button></header>
    <main>
      <section className="trail-hero">
        <p className="kicker">✦ THE CHRISTMAS MARKET QUEST</p>
        <h1>Follow the <em>footsteps.</em></h1>
        <p>Find your stall one checkpoint at a time. The next stretch of the map is yours to discover.</p>
        <span className="pool">✦ {remaining===undefined?'Daily gift pool':remaining+' / '+cap+' secret gifts remaining'} <span>· resets at midnight in Helsinki</span></span>
      </section>
      {notice&&<p className="notice" role="status">{notice}</p>}
      <div className="trail-grid">
        {!journey?<section className="trail-card"><p className="kicker">01 · START YOUR TRAIL</p><h2>{first?'You’re at '+labelFor(first):'Scan a starting sign'}</h2>
          {first?<form onSubmit={begin}>
            <label htmlFor="trail-destination">Choose a destination stall</label>
            <select id="trail-destination" value={destination} onChange={event=>setDestination(event.target.value)} required><option value="">Pick a stall…</option>
              {stalls.filter(n=>n.id!==start).map(n=><option key={n.id} value={n.id}>{labelFor(n)} · {n.goods}</option>)}</select>
            <button type="submit" className="gold-button" disabled={!destination||requestState}>Reveal the footsteps <span aria-hidden="true">→</span></button>
            <a className="text-link" href="/checkpoint.html?trail=start">Scan a different start</a>
          </form>:<><p>Use your camera to scan a QR at any stall or gate. You can also use the phone’s regular Camera app.</p>
            <a className="gold-button" href="/checkpoint.html?trail=start">Scan a start QR <span aria-hidden="true">▦</span></a></>}
          <details><summary>Demo crowd conditions</summary><label htmlFor="trail-crowd">Choose simulated traffic before starting</label>
            <select id="trail-crowd" value={scenario} onChange={e=>setScenario(e.target.value)}>{bases.map(s=><option key={s}>{s}</option>)}</select></details>
        </section>:<section className="trail-card" data-next-checkpoint={journey.next?.checkpoint}>
          <p className="kicker">{journey.complete?'TRAIL COMPLETE':'CHECKPOINT '+(journey.index+1)+' OF '+journey.total}</p>
          <h2>{journey.complete?'You found '+labelFor(index.get(journey.destination))+'!':labelFor(next)}</h2>
          <p>{journey.complete?'You followed the trail to your destination.':journey.next.meters+' m to the next QR · destination: '+labelFor(index.get(journey.destination))}</p>
          <div className="stamps" aria-label={journey.index+' checkpoints scanned of '+journey.total}>
            {Array.from({length:journey.total},(_,i)=><span key={i} title={'Checkpoint '+(i+1)} className={i<journey.index?'stamped':i===journey.index?'on-deck':''}>{i<journey.index?'✦':i+1}</span>)}
          </div>
          {journey.gift&&<div className="gift" role="status"><strong>✦ {journey.gift.name}</strong><p>Demo prize code: <b>{journey.gift.code}</b>. No real redemption.</p></div>}
          {journey.complete?<button className="gold-button" onClick={reset}>Start another trail</button>:<>
            <a className="gold-button" href="/checkpoint.html?trail=next">Scan the next checkpoint <span aria-hidden="true">▦</span></a>
            <p className="detail">Only the correct QR reveals the next stretch. Pause walking before you scan.</p>
            <button className="text-link secondary-text" onClick={()=>{if(window.confirm('Leave this trail? Your daily gift chance does not reset.'))reset();}}>Leave trail</button>
          </>}
        </section>}
        <section className="map-card-trail">
          <div><p className="kicker">{journey?.complete?'THE MAP IS SEALED':'THE HIDDEN MAP'}</p><small>Schematic demo · not for field use</small></div>
          {journey?<TrailMap state={journey} index={index}/>:<div className="sealed"><span aria-hidden="true">✦</span><p>The map is hidden until you scan and choose a stall.</p></div>}
        </section>
      </div>
      {labelOpen&&<section className="trail-card labels">
        <p className="kicker">TABLETOP DEMO · QR SIGNS</p><h2>Put the signs on your route</h2>
        <p>Print the signs from the same web address your phone can reach. Opening a sign on another device does not share trail progress.</p>
        <label htmlFor="demo-label">Sign location</label><select id="demo-label" value={labelId} onChange={e=>setLabelId(e.target.value)}>
          {(graph?.nodes??[]).map(n=><option value={n.id} key={n.id}>{labelFor(n)} ({n.id})</option>)}</select>
        {qr&&<div className="qr-box"><img src={qr} alt={'QR sign for '+labelFor(index.get(labelId))}/><a href={qr} download={labelId+'.png'} className="text-link">Download QR</a></div>}
        <button className="quiet-button" onClick={printLabels} disabled={printing||!graph}>{printing?'Preparing signs…':'Print all demo signs'}</button>
      </section>}
      <footer>Free demo · simulated crowds and gifts · no camera footage uploaded. {backend&&(backend==='rust'?'Rust route':'ASP.NET Core route')} <a href="/planner.html">Developer route lab</a></footer>
    </main>
    <div className="trail-print">{printable.map(([n,src])=><article key={n.id}><strong>{labelFor(n)}</strong><img src={src} alt=""/><span>{n.id}</span></article>)}</div>
  </>;
}
createRoot(document.getElementById('secret-trail')).render(<Game/>);
