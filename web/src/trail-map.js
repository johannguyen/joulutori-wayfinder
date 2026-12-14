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

export function footprints(points){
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
