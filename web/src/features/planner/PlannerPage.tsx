import {useState} from 'react';
import type {Scenario} from '../../models/market.ts';
import {PlannerForm} from './PlannerForm.tsx';
import {QrSigns} from './QrSigns.tsx';
import {Directions,MarketMap,RouteChoices} from './RouteView.tsx';
import {presentPlanner} from './planner-presentation.ts';
import {scenarioLabel} from './planner-controller.ts';
import {usePlannerRoute} from './usePlannerRoute.ts';
import './planner.css';

const scenarios:readonly [Scenario,string][]=[['auto','Auto'],['west','West busy'],['east','East busy'],['calm','Calm']];

export function PlannerPage({printSheet}:{printSheet:HTMLElement}){
  const {planner,state}=usePlannerRoute();
  const [qrOpen,setQrOpen]=useState(false);
  const {choices,directions,map}=presentPlanner(state);
  return <>
    <a className="skip" href="#planner">Skip to route planner</a>
    <header className="masthead">
      <div className="shell masthead-inner">
        <a href="/" className="wordmark">
          <svg viewBox="0 0 42 42" width="38" height="38" aria-hidden="true"><rect x="1" y="1" width="40" height="40" rx="12" fill="#d4e4bc"/><path d="M12 30V20a4 4 0 0 1 4-4h14m-7-7 7 7-7 7" fill="none" stroke="#1b402e" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"/><circle cx="12" cy="31" r="2" fill="#1b402e"/></svg>
          <span>Joulutori <strong>Wayfinder</strong><small>Keskustori · Tampere</small></span>
        </a>
        <button type="button" className="outline dark" data-open-qr onClick={()=>setQrOpen(true)}><span aria-hidden="true">▦</span> QR signs</button>
      </div>
    </header>
    <main className="shell main">
      <section className="intro">
        <div>
          <p className="eyebrow"><span className="spark" aria-hidden="true">✦</span> Digital twin demo</p>
          <h1>Find your way<br/>through Joulutori<span>.</span></h1>
        </div>
        <p>Scan a stall or gate sign to set your start, choose a shop, and compare the short route with a quieter walk.</p>
      </section>
      <div className="dashboard">
        <PlannerForm planner={planner} state={state}><RouteChoices choices={choices} onChoose={planner.chooseRoute}/></PlannerForm>
        <section className="map-card card" aria-labelledby="map-title">
          <div className="card-header map-header">
            <div><p className="eyebrow">02 · Market map</p><h2 id="map-title">Keskustori</h2></div>
            <span className="map-caption">Schematic · not to scale</span>
          </div>
          <figure className="map-frame">
            <div id="map-mount"><MarketMap {...map}/></div>
            <figcaption className="map-legend"><span><i className="swatch quiet"/>Quieter</span><span><i className="swatch short"/>Shortest</span><span><i className="swatch crowded"/>Busy aisle</span><span><i className="swatch pin"/>Checkpoint</span></figcaption>
          </figure>
        </section>
        <section className="navigation card" id="navigation" aria-labelledby="directions-title">
          <div className="card-header"><div><p className="eyebrow">03 · Checkpoints</p><h2 id="directions-title">Walking directions</h2></div></div>
          <div id="directions-mount"><Directions directions={directions} advance={planner.advance}/></div>
        </section>
        <section className="conditions card" aria-labelledby="conditions-title">
          <div className="card-header"><div><p className="eyebrow">Demo controls</p><h2 id="conditions-title">Crowd conditions</h2></div><span className="map-caption">Simulated data</span></div>
          <p className="hint">Pick a scenario to see if the recommended route changes. Auto cycles through different conditions while the page is open.</p>
          <div className="scenarios" role="group" aria-label="Crowd scenario">
            {scenarios.map(([scenario,label])=><button key={scenario} type="button" data-scenario={scenario}
              aria-pressed={state.scenario===scenario} onClick={()=>planner.chooseScenario(scenario)}>{label}</button>)}
          </div>
          <div className="details-line"><span id="phase">{state.route?scenarioLabel[state.route.phase??state.scenario]:'Awaiting a route'}</span>
            <span id="backend">{state.route?.backend==='dotnet'?'ASP.NET Core':state.route?.backend==='rust'?'Rust':''}</span></div>
        </section>
      </div>
      <footer><span>Joulutori Wayfinder · Prototype</span><span>Fictional shops, simulated counts, illustrative market layout.</span></footer>
    </main>
    <QrSigns state={state} open={qrOpen} onClose={()=>setQrOpen(false)} printSheet={printSheet}/>
  </>;
}
