import React,{useEffect,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import QRCode from 'qrcode';
import market from '../../data/market.json';
import './trail.css';

const stateKey='joulutori.trail.token';
const backendKey='joulutori-wayfinder.backend';
const sessionMemory={};
function get(key){try{return localStorage.getItem(key);}catch{return sessionMemory[key]??null;}}
function set(key,value){sessionMemory[key]=value;try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}catch{}}
const pauseURL=new URL(location.href);
const query=pauseURL.searchParams;
const initialScan=query.get('scan'), initialStart=query.get('start');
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
  const from=index.get(state.position), targetNode=index.get(state.next?.checkpoint);
  const pts=state.next?.points??[];
  const last=pts.at(-1), to=state.next&&!state.next.mystery?last:null;
  if(!from)return null;
  const xs=(pts.length?pts:[from]).map(p=>p.x),ys=(pts.length?pts:[from]).map(p=>p.y);
  const minX=Math.min(...xs), maxX=Math.max(...xs), minY=Math.min(...ys),maxY=Math.max(...ys);
  const w=Math.max(245,maxX-minX+112),h=Math.max(190,maxY-minY+115), cx=(minX+maxX)/2,cy=(minY+maxY)/2;
  const box=[cx-w/2,cy-h/2,w,h].join(' ');
  return <svg className="game-map" viewBox={box} role="img" aria-label={to?'Footsteps to '+labelFor(targetNode):state.next?'Footsteps to the mystery stall':'Arrival checkpoint'} preserveAspectRatio="xMidYMid meet">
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
    {state.next?.mystery&&last&&<g transform={'translate('+last.x+' '+last.y+')'}><circle r="10" fill="#8d422b" stroke="#fff1d2" strokeWidth="2"/><text y="4" textAnchor="middle" fill="#fff1d2" fontSize="13" fontWeight="bold">?</text></g>}
  </svg>;
}
function Game(){
  const [journey,setJourney]=useState(null), [busy,setBusy]=useState(true), [notice,setNotice]=useState('');
  const [wrong,setWrong]=useState(null), [retry,setRetry]=useState(false);
  const [labelOpen,setLabelOpen]=useState(false),[labelId,setLabelId]=useState(initialStart??'gate-kauppakatu'),[qr,setQr]=useState('');
  const [printable,setPrintable]=useState([]),[printing,setPrinting]=useState(false);
  const index=useMemo(()=>new Map(market.nodes.map(n=>[n.id,n])),[]);
  const signs=useMemo(()=>market.nodes.filter(n=>n.kind==='stall'||n.kind==='gate').sort((a,b)=>a.id.localeCompare(b.id,'en',{numeric:true})),[]);
  const qrUrl=id=>new URL('/?'+new URLSearchParams({scan:id}),location.origin).href;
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
  useEffect(()=>{
    let mounted=true;
    async function boot(){
      const linkSign=initialScan??initialStart;
      if(linkSign&&!validSign(linkSign))throw new Error('Unrecognized QR. Scan a stall or gate sign.');
      const token=get(stateKey);
      let entry=null;
      if(token){
        try{entry=await gameCall('resume',{token});}
        catch(error){if(error.status!==404)throw error;set(stateKey,null);}
      }
      if(!mounted)return;
      if(!entry&&linkSign){
        entry=await begin(linkSign);
        if(mounted)setNotice('Round started. Your destination stays secret until arrival.');
      }else if(entry&&linkSign){
        if(entry.complete&&linkSign!==entry.marker){
          entry=await begin(linkSign);
          if(mounted)setNotice('New mystery round started.');
        }else if(entry.complete||entry.marker===linkSign){
          setNotice(entry.complete?'You’ve reached this stall. Play again whenever you’re ready.':'Already stamped. Find the next sign.');
        }else{
          try{
            entry=await gameCall('scan',{token,checkpoint:linkSign,index:entry.index});
            if(mounted){
              try{sessionStorage.setItem(backendKey,entry.backend);}catch{}
              if(!entry.complete)setNotice(entry.stamp?.won?'A secret gift was found!':entry.stamp?.previousRoute?'Checkpoint stamped. Live counts are unavailable, so the last route is still shown.':'Checkpoint stamped. The quieter route was checked again.');
            }
          }catch(error){
            if(error.status!==409)throw error;
            if(mounted){setWrong(linkSign);setNotice('That isn’t the next checkpoint. Follow the footsteps, or start a fresh round from this sign.');}
          }
        }
      }
      if(!mounted)return;
      setJourney(entry);cleanURL();
    }
    boot().catch(error=>{if(mounted){setNotice(error.message);setRetry(true);}}).finally(()=>{if(mounted)setBusy(false);});
    return()=>{mounted=false;};
  },[]);
  useEffect(()=>{
    if(!labelOpen||!validSign(labelId))return;let stop=false;setQr('');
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
  function leave(){
    if(!window.confirm('Leave this trail? Scans already used for the gift draw won’t count again today.'))return;
    set(stateKey,null);setJourney(null);setWrong(null);setNotice('Scan any stall or gate to start a new round.');cleanURL();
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
  return <>
    <header className="trail-top"><div><a href="/">❄ <b>Secret Trail</b></a><span>TAMPERE JOULUTORI</span></div><button onClick={()=>setLabelOpen(v=>!v)} className="quiet-button">{labelOpen?'Close QR signs':'QR signs'}</button></header>
    <main>
      <section className="trail-hero">
        <p className="kicker">✦ THE CHRISTMAS MARKET QUEST</p>
        <h1>Follow the <em>footsteps.</em></h1>
        <p>Scan any stall or gate to begin. The trail picks a mystery stall and leads you there one sign at a time.</p>
      </section>
      {notice&&<p className="notice" role="status">{notice}</p>}
      {retry&&<button className="quiet-button" onClick={()=>location.reload()}>Retry last scan</button>}
      <div className="trail-grid">
        {!journey?<section className="trail-card"><p className="kicker">01 · START YOUR TRAIL</p><h2>{busy?'Opening the trail…':'Scan a starting sign'}</h2>
          <p>Use your camera to scan a QR at any stall or gate. Your first footsteps appear automatically.</p>
          <a className="gold-button" href="/checkpoint.html?trail=start">Scan a start QR <span aria-hidden="true">▦</span></a>
        </section>:<section className="trail-card" data-next-checkpoint={journey.next?.checkpoint} data-mystery={journey.next?.mystery?'true':undefined}>
          <p className="kicker">{journey.complete?'TRAIL COMPLETE':'NEXT CHECKPOINT · '+(journey.index+1)}</p>
          <h2>{journey.complete?'You found '+labelFor(index.get(journey.destination))+'!':journey.next.mystery?'Mystery stall':labelFor(next)}</h2>
          <p>{journey.complete?'You followed the trail to its secret destination.':
            journey.next.mystery?`Follow the last footprints, then look ${journey.next.approach} for the stall’s QR. Scan it to reveal where the trail ends.`:
            journey.next.meters+' m to the '+(next?.kind==='gate'?'gate':'stall')+' sign'}</p>
          <p className="stamp-progress">✦ {journey.index} {journey.index===1?'checkpoint':'checkpoints'} stamped</p>
          {journey.earned?.map(gift=><div key={gift.code} className="gift" role="status"><strong>✦ {gift.name}</strong><p>Demo prize code: <b>{gift.code}</b>. No real redemption.</p></div>)}
          {journey.complete?<><button className="gold-button" onClick={()=>replay(journey.marker)} disabled={busy}>Play again from here <span aria-hidden="true">→</span></button>
            <a className="text-link" href="/checkpoint.html?trail=start">Scan a different location</a></>:<>
            <a className="gold-button" href="/checkpoint.html?trail=next">Scan the next checkpoint <span aria-hidden="true">▦</span></a>
            <p className="detail">Only the correct QR reveals the next stretch. Pause walking to scan.</p>
            {wrong&&<button className="quiet-button" onClick={()=>replay(wrong)} disabled={busy}>Start a new round here</button>}
            <button className="text-link secondary-text" onClick={leave}>Leave trail</button>
          </>}
        </section>}
        <section className="map-card-trail">
          <div><p className="kicker">{journey?.complete?'THE MAP IS SEALED':'THE HIDDEN MAP'}</p><small>Schematic demo · not for field use</small></div>
          {journey?<TrailMap state={journey} index={index}/>:<div className="sealed"><span aria-hidden="true">✦</span><p>The map is hidden until you scan a stall or gate.</p></div>}
        </section>
      </div>
      {labelOpen&&<section className="trail-card labels">
        <p className="kicker">TABLETOP DEMO · QR SIGNS</p><h2>Put the signs on your route</h2>
        <p>Print the signs from the same web address your phone can reach. Use one label at each stall frontage and gate.</p>
        <label htmlFor="demo-label">Sign location</label><select id="demo-label" value={labelId} onChange={e=>setLabelId(e.target.value)}>
          {signs.map(n=><option value={n.id} key={n.id}>{labelFor(n)}</option>)}</select>
        {qr&&<div className="qr-box"><img src={qr} alt={'QR sign for '+labelFor(index.get(labelId))}/><a href={qr} download={labelId+'.png'} className="text-link">Download QR</a></div>}
        <button className="quiet-button" onClick={printLabels} disabled={printing}>{printing?'Preparing signs…':'Print all demo signs'}</button>
      </section>}
      <footer>Free demo · simulated crowds and gifts · no camera footage uploaded. {journey?.backend&&(journey.backend==='rust'?'Rust route':'ASP.NET Core route')} <a href="/planner.html">Developer route lab</a></footer>
    </main>
    <div className="trail-print">{printable.map(([n,src])=><article key={n.id}><strong>{labelFor(n)}</strong><img src={src} alt=""/><span>{n.id}</span></article>)}</div>
  </>;
}
createRoot(document.getElementById('secret-trail')).render(<Game/>);
