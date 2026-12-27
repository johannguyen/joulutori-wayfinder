import {useEffect,useRef,type FormEvent,type ReactNode} from 'react';
import {makeCombo} from './PlacePicker.ts';
import type {PlannerController,PlannerStateView} from './planner-controller.ts';

type Combo=ReturnType<typeof makeCombo>;
interface Props {planner:PlannerController;state:PlannerStateView;children:ReactNode}

export function PlannerForm({planner,state,children}:Props){
  const originInput=useRef<HTMLInputElement>(null),destinationInput=useRef<HTMLInputElement>(null);
  const originOptions=useRef<HTMLUListElement>(null),destinationOptions=useRef<HTMLUListElement>(null);
  const origin=useRef<Combo|null>(null),destination=useRef<Combo|null>(null);
  const {graph,places,stalls,startingPoint,preselectedShop}=state;
  useEffect(()=>{
    if(!graph||!originInput.current||!destinationInput.current||!originOptions.current||!destinationOptions.current)return;
    const start=makeCombo(originInput.current,originOptions.current,places,planner.clearStartNote);
    const shop=makeCombo(destinationInput.current,destinationOptions.current,stalls);
    if(startingPoint)start.choose(startingPoint,false);
    if(preselectedShop)shop.choose(preselectedShop,false);
    origin.current=start;destination.current=shop;
    return ()=>{start.dispose();shop.dispose();origin.current=null;destination.current=null;};
  },[graph,places,stalls,startingPoint,preselectedShop,planner]);

  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const from=origin.current?.get(),to=destination.current?.get();
    if(!from||!to){
      planner.invalidSelection();
      (from?destinationInput:originInput).current?.focus();
      return;
    }
    origin.current?.choose(from,false);
    destination.current?.choose(to,false);
    planner.plan(from.id,to.id);
  }

  const demoGate=state.index.get('gate-kauppakatu'),demoStall=state.index.get('stall-15');
  function sample(){
    if(!demoGate||!demoStall||!origin.current||!destination.current)return;
    origin.current.choose(demoGate);
    destination.current.choose(demoStall,false);
    planner.plan(demoGate.id,demoStall.id,'west');
  }
  const checkpoint='/checkpoint.html'+(state.destination?'?'+new URLSearchParams({to:state.destination}):'');
  return <section className="planner card" id="planner" aria-labelledby="planner-title">
    <div className="card-header">
      <div><p className="eyebrow">01 · Start walking</p><h2 id="planner-title">Plan your route</h2></div>
      <span className={'status-badge'+(state.stale?' delayed':'')} id="data-status">
        {!graph?state.stale?'Unavailable':'Connecting':state.stale?'Update delayed':'Simulated data'}
      </span>
    </div>
    <p className="start-note" id="start-note" hidden={!state.startNote}>{state.startNote}</p>
    <form id="plan-form" onSubmit={submit}>
      <div className="field">
        <label htmlFor="origin">Start</label>
        <div className="search-wrap"><span className="locator" aria-hidden="true"/>
          <input ref={originInput} id="origin" type="text" placeholder="Search gates or stalls" role="combobox"
            aria-autocomplete="list" aria-haspopup="listbox" aria-controls="origin-options" aria-expanded="false" autoComplete="off" disabled={!graph}/>
        </div>
        <ul ref={originOptions} id="origin-options" className="suggestions" role="listbox" aria-label="Starting points" hidden/>
      </div>
      <div className="field">
        <label htmlFor="destination">Destination</label>
        <div className="search-wrap"><span className="destination-marker" aria-hidden="true"/>
          <input ref={destinationInput} id="destination" type="text" placeholder="Try stall-23 or a shop name" role="combobox"
            aria-autocomplete="list" aria-haspopup="listbox" aria-controls="destination-options" aria-expanded="false" autoComplete="off" disabled={!graph}/>
        </div>
        <ul ref={destinationOptions} id="destination-options" className="suggestions" role="listbox" aria-label="Shops" hidden/>
      </div>
      <button type="submit" className="primary" id="plan" disabled={!graph}>Find a route <span aria-hidden="true">→</span></button>
    </form>
    <p className="hint">No GPS needed. Pick your stall or gate manually, or <a id="checkpoint-link" href={checkpoint}>scan a visual checkpoint</a> with your phone camera. <button id="sample-route" className="inline-action" type="button" disabled={!demoGate||!demoStall} onClick={sample}>Try a sample route</button>.</p>
    <p className="route-status" id="route-status" role="status" hidden={!state.message}>{state.message}</p>
    <div id="route-choices-mount">{children}</div>
  </section>;
}
