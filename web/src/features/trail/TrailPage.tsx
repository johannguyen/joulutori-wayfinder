import { labelFor } from '../../services/trail-map.ts';
import { PrizeReceipt } from './PrizeReceipt.tsx';
import { GameScanner } from './GameScanner.tsx';
import { TrailMap } from './TrailMap.tsx';
import './trail.css';
import './game-map.css';
import { useTrailController, scannerUrl, tabletopScan, completionTitle, giftWin } from './useTrailController.ts';

export function TrailPage() {
  const {
    journey, busy, notice, wrong, retry, scanMode, setScanMode, labelOpen, setLabelOpen, labelId, setLabelId,
    qr, openPrize, setOpenPrize, demoDrawer, printable, printing, index, signs, validSign, replay, leave, scanHere, printLabels,
    mapView, localhost, pickerEnabled,
  } = useTrailController();
  const prizeDialog=openPrize?<PrizeReceipt key={openPrize.receipt} gift={openPrize} close={()=>setOpenPrize(null)}/>:null;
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
