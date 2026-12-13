import React from 'react';
import { createPortal } from 'react-dom';
import { displayName, stallNumber } from './market.js';

const gateLabels = {
  'gate-kauppakatu': 'Kauppakatu', 'gate-raatihuone': 'Raatihuone',
  'gate-north': 'North gate', 'gate-stage': 'Stage gate',
};

function Place({node: n, current, origin, destination}) {
  if (n.kind === 'junction') return <circle cx={n.x} cy={n.y} r="2.6" className="junction" />;
  const selected = n.id === destination ? ' destination' : n.id === current || n.id === origin ? ' origin' : '';
  const number = stallNumber(n.id);
  return <g className={'map-place' + selected} data-point={n.id}>
    <title>{displayName(n)}{n.kind === 'stall' && ' · Stall ' + number}</title>
    {n.kind === 'stall' ? <>
      <rect x={n.x-12} y={n.y-11} width="24" height="22" rx="5" className="stall-plot" />
      <text x={n.x} y={n.y+4} textAnchor="middle" className="stall-number">{number}</text>
    </> : <>
      <circle cx={n.x} cy={n.y} r="10" className="gate-plot" />
      <circle cx={n.x} cy={n.y} r="3" className="gate-core" />
      <text x={n.x < 100 ? n.x+14 : n.x > 660 ? n.x-14 : n.x}
        y={n.y < 90 ? n.y+24 : n.y > 485 ? n.y-15 : n.y+23}
        textAnchor={n.x < 100 ? 'start' : n.x > 660 ? 'end' : 'middle'}
        className="gate-label">{gateLabels[n.id] ?? n.name}</text>
    </>}
  </g>;
}

function MarketMap({graph, nodes, edges, route, kind, current, origin, destination, nextCheckpoint, stale, description}) {
  function line(edge, className) {
    const a = nodes.get(edge.a);
    const b = nodes.get(edge.b);
    return <line key={edge.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={className} />;
  }
  const checkpoint = nodes.get(current || origin);
  const next = route && !stale ? nodes.get(nextCheckpoint) : null;
  const other = kind === 'quiet' ? 'shortest' : 'quiet';
  return <svg id="map" viewBox="0 0 760 550" role="img" aria-labelledby="map-svg-title map-svg-desc" preserveAspectRatio="xMidYMid meet">
    <title id="map-svg-title">Tampere Christmas Market schematic</title>
    <desc id="map-svg-desc">{description}</desc>
    <g id="map-content">
      <rect width="760" height="550" className="ground" />
      <defs><pattern id="pavers" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" className="pavers" /></pattern></defs>
      <rect width="760" height="550" fill="url(#pavers)" />
      {!graph ? <text x="380" y="275" className="map-empty" textAnchor="middle">Loading market layout</text> : <>
        <g aria-hidden="true">
          <g>{graph.edges.map(e => line(e, 'aisle-shadow'))}</g>
          <g>{graph.edges.map(e => {
            const usage = (route?.counts[e.id] ?? 0) / e.capacity;
            return line(e, usage > .75 ? 'aisle busy' : usage > .45 ? 'aisle moderate' : 'aisle');
          })}</g>
        </g>
        {route && <g opacity={stale ? '.46' : '1'}>
          <g>{route[other].edges.map(id => line(edges.get(id), `route-line ${other} reference`))}</g>
          <g>{route[kind].edges.map(id => line(edges.get(id), `route-line ${kind} selected`))}</g>
        </g>}
        {graph.nodes.map(n => <Place key={n.id} node={n} current={current} origin={origin} destination={destination} />)}
        {checkpoint && <circle cx={checkpoint.x} cy={checkpoint.y} r="16" className="checkpoint-ring" />}
        {next && next.id !== destination && <>
          <circle cx={next.x} cy={next.y} r="8" className="next-checkpoint" />
          <circle cx={next.x} cy={next.y} r="2.5" className="next-checkpoint-dot" />
        </>}
        <text x="28" y="33" className="north-letter">N</text>
        <path d="M33 40v20 M28 45l5-5 5 5" className="north-line" />
      </>}
    </g>
  </svg>;
}

function RouteChoices({choices, onChoose}) {
  return <div id="route-options" className="route-options" role="group" aria-label="Route choices" hidden={!choices.length}>
    {choices.map(({kind, title, length, note, selected}) =>
      <button key={kind} type="button" className={'route-choice ' + kind} aria-pressed={selected} onClick={() => onChoose(kind)}>
        <span className="route-choice-label">{title}</span><strong>{length}</strong><span className="route-choice-note">{note}</span>
      </button>
    )}
  </div>;
}

function Directions({directions, advance}) {
  const {step, title, instruction, details, arrived, stale, remaining} = directions ?? {};
  return <>
    <p className="empty-note" id="directions-empty" hidden={!!directions}>Choose a destination first. The route updates from the last point you confirm.</p>
    <div id="walking" hidden={!directions}>
      <div className="next-step"><span className="step-index" aria-hidden="true" id="step-index">{step}</span><div>
        <p className="eyebrow" id="step-label">{title}</p><p id="step-instruction">{instruction}</p><p id="step-details">{details}</p>
      </div></div>
      <button type="button" className="primary" id="advance" hidden={arrived} disabled={stale} onClick={advance}>I’ve reached this point <span aria-hidden="true">→</span></button>
      <ol className="steps" id="steps" aria-label="Remaining checkpoints">
        {remaining?.map(({step, instruction, length}) => <li key={step}>
          <span className="remaining-step">{String(step).padStart(2, '0')}</span><span>{instruction}</span><small>{length}</small>
        </li>)}
      </ol>
      <p className="hint">Confirm a checkpoint only when you reach it. We never track your location automatically.</p>
    </div>
  </>;
}

export function RouteView({mounts, map, choices, directions, onChoose, onAdvance}) {
  return <>
    {createPortal(<RouteChoices choices={choices} onChoose={onChoose} />, mounts.choices)}
    {createPortal(<MarketMap {...map} />, mounts.map)}
    {createPortal(<Directions directions={directions} advance={onAdvance} />, mounts.directions)}
  </>;
}
