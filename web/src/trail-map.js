export function stopName(node){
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

export function pairedFootprints(points){
  const segments=[];
  let length=0;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y,distance=Math.hypot(dx,dy);
    if(!distance)continue;
    segments.push({a,dx,dy,distance,from:length});
    length+=distance;
  }
  if(!length)return [];
  // Space across the entire polyline so short subdivisions don't bunch
  // together. Every frame contains a left print and a right print only.
  const count=2*Math.max(1,Math.ceil(length/24));
  const spacing=length/count, pairs=[];
  let i=0;
  for(let n=0;n<count;n++){
    const along=(n+.5)*spacing;
    while(i<segments.length-1&&along>=segments[i].from+segments[i].distance)i++;
    const {a,dx,dy,distance,from}=segments[i];
    const t=(along-from)/distance, side=n%2===0?1:-1;
    const off=side*Math.min(3,spacing*.24);
    const mark={side,x:a.x+dx*t-dy/distance*off,y:a.y+dy*t+dx/distance*off,angle:Math.atan2(dy,dx)*180/Math.PI+90};
    if(n%2===0)pairs.push([mark]);else pairs.at(-1).push(mark);
  }
  return pairs;
}
