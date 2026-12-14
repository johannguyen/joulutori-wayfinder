import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import mapImage from '../../../assets/joulutori-2026.webp';
import type { MarketNode } from '../../models/market.ts';
import type { TrailRound } from '../../models/trail.ts';
import { focusBox, footprints, labelFor, MAP_H, MAP_W } from '../../services/trail-map.ts';
import { MarketPosterDetails } from './MarketPosterDetails.tsx';

type MapProps = { state: TrailRound | null; index: ReadonlyMap<string, MarketNode>; cleanArtwork?: boolean };
function footprintStyle(index: number, cadence: number, count: number): CSSProperties {
  const style: CSSProperties & Record<'--step-delay' | '--walk-cycle', string> = {
    '--step-delay': index * cadence + 'ms',
    '--walk-cycle': count * cadence + 1800 + 'ms',
  };
  return style;
}
export function TrailMap({state,index,cleanArtwork=false}: MapProps){
  const [aspect,setAspect]=useState(1.25);
  const svg=useRef<SVGSVGElement>(null);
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
  const leg=state?.next;
  const from=state?index.get(state.position):undefined;
  const targetNode=leg?index.get(leg.checkpoint):undefined;
  const pts=leg?.points??[];
  const to=targetNode??pts.at(-1);
  const marks=footprints(pts), cadence=Math.min(145,2100/Math.max(1,marks.length));
  const box=focusBox(pts.length?[...pts,...(from?[from]:[]),...(to?[to]:[])]:from?[from]:[],aspect);
  const line=pts.map(p=>p.x+','+p.y).join(' ');
  return <svg ref={svg} className="game-map" viewBox={box.join(' ')} role="img"
    aria-label={to?'Footsteps to '+labelFor(targetNode):state?.complete?'Arrival checkpoint':'Keskustori Christmas market map'}
    preserveAspectRatio="xMidYMid meet">
    <image className="market-image" href={mapImage} x="0" y="0" width={MAP_W} height={MAP_H} preserveAspectRatio="none" aria-hidden="true"/>
    {cleanArtwork&&<MarketPosterDetails width={MAP_W} height={MAP_H}/>}
    {pts.length>1&&<>
      <polyline data-current-leg points={line} fill="none" stroke="#fff9df" strokeWidth="10" opacity=".94" strokeLinejoin="round" strokeLinecap="round"/>
      <polyline points={line} fill="none" stroke="#564224" strokeWidth="1.25" strokeDasharray="2 7" strokeLinejoin="round"/>
      {marks.map(({x,y,angle,side},i)=><g key={i} className="shoeprint" transform={'translate('+x+' '+y+') rotate('+angle+')'}
        style={footprintStyle(i,cadence,marks.length)} fill="#302115" aria-hidden="true">
        <g transform={'scale('+(side*.75)+' .75)'}><path d="M-1.6 1.1c-1.4-2.2-2-4.1-1.1-6C-1.4-7.9 2.2-8 3.2-5.5c.8 2-.4 3.9-1 6.6zM-1.2 2.4l3.2.2-.3 2.1c-.2 1.4-3 1.3-3.1-.1z"/>
          <path d="M-2.6-4.8h5.3m-5.1 2.2h4.5" stroke="#f0d7a1" strokeWidth=".55" opacity=".56"/></g>
      </g>)}
    </>}
    {from&&<g transform={'translate('+from.x+' '+from.y+')'}><circle r="9" fill="#204b3a" stroke="#fff9e6" strokeWidth="2"/><circle r="2" fill="#fff9e6"/><text className="map-pin-label" y="24" textAnchor="middle" fill="#173629" fontWeight="bold" fontSize="12">YOU</text></g>}
    {to&&leg&&<g data-next-stop={leg.checkpoint} className="next-stop-marker"
      transform={'translate('+to.x+' '+to.y+')'} aria-hidden="true">
      <g className="next-stop-ink" stroke="#56321d" strokeLinecap="round" strokeLinejoin="round">
        <path d="M-9-5-16-8l3 5-3 5 7-1m18-4 7-5-3 6 3 4-7-1" fill="#d9b477" strokeWidth="1.1"/>
        <path d="M-11-6Q-4-10 0-8q6-2 11 2L9 4q-5 5-9 5-6 0-9-5z" fill="#fff0c1" strokeWidth="1.6"/>
        <path d="M-8-4q4-3 8-2 5-1 8 2M-7 3q4 4 7 4 4 0 7-4" fill="none" strokeWidth=".7"/>
        <path d="M0-5q1 4 5 5-4 1-5 5-1-4-5-5 4-1 5-5z" fill="#56321d" stroke="none"/>
      </g>
    </g>}
  </svg>;
}
