import type { MarketNode, Point } from '../models/market.ts';

export interface Footprint extends Point {
  side: 1 | -1;
  angle: number;
}

export function stopName(node?: Pick<MarketNode, 'id' | 'kind' | 'name'>){
  const name=node?.name?.trim();
  if(node?.kind==='gate'){
    const gateName=name?.replace(/^gate\s+/i,'').replace(/\s+gate$/i,'');
    return gateName?'Gate '+gateName:'Gate';
  }
  if(node?.kind==='stall'){
    const demo=/^Stall\s+(\d+)$/i.exec(name??'');
    return demo?'Store '+demo[1]:name??'Store '+node.id.replace(/^stall-/,'');
  }
  return name??'Unknown location';
}

export function footprints(points: readonly Point[]): Footprint[]{
  const marks: Footprint[]=[];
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

export function labelFor(node?: MarketNode): string {
  return node?.kind === 'junction' ? node.name.replace(/^Aisle by stall /, 'Trail sign by stall ') : stopName(node);
}

export const MAP_W=1050, MAP_H=668;
export function focusBox(points: readonly Point[],ratio: number): [number, number, number, number]{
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
