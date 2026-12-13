import { writeFileSync } from 'node:fs';
const nodes = [], edges = [];
const places = new Map(), next = () => 'e-' + String(edges.length + 1).padStart(3,'0');
function add(id,name,kind,x,y,goods) {
  const node={id,name,kind,x,y,...(goods?{goods}:{})}; nodes.push(node); places.set(id,node); return id;
}
function edge(a,b,lane,capacity=18) {
  const p=places.get(a),q=places.get(b);
  edges.push({id:next(),a,b,meters:Math.max(1,Math.round(Math.hypot(p.x-q.x,p.y-q.y)*.32)),lane,capacity});
}
const pt=(id,name,x,y)=>add(id,name,'junction',x,y);
const TL=pt('nw','Upper west junction',155,112), TR=pt('ne','Upper east junction',585,112);
const ML=pt('w','West cross-aisle',155,273), MR=pt('e','East cross-aisle',585,273);
const BL=pt('sw','Lower west junction',155,437), BR=pt('se','Lower east junction',585,437);
const goods=['Gingerbread','Wool socks','Ceramic mugs','Hot berry juice','Wood ornaments','Paper stars','Roasted almonds','Candles','Cocoa','Handmade soap','Christmas cards','Jam','Crafts','Spice blends','Sweets','Art prints'];
function row(a,b,start,end,dx,dy,lane) {
  let prev=a; const p=places.get(a),q=places.get(b);
  for(let n=start;n<=end;n++) {
    const t=(n-start+1)/(end-start+2);
    const x=Math.round(p.x+(q.x-p.x)*t), y=Math.round(p.y+(q.y-p.y)*t);
    const at=pt('front-'+n,'Aisle by stall '+n,x,y);
    edge(prev,at,lane); prev=at;
    edge(at,add('stall-'+n,'Stall '+n,'stall',x+dx,y+dy,goods[(n-1)%goods.length]),'frontage',15);
  }
  edge(prev,b,lane);
}
row(TL,TR,1,9,0,-29,'cross');
row(TL,ML,10,16,-32,0,'west');
row(ML,BL,17,23,-32,0,'west');
row(TR,MR,24,30,32,0,'east');
row(ML,MR,31,37,0,-29,'cross');
row(MR,BR,38,44,32,0,'east');
row(BL,BR,45,55,0,29,'cross');
edge(TL,add('gate-kauppakatu','Kauppakatu Gate','gate',80,72),'entrance',24);
edge(ML,add('gate-raatihuone','Raatihuone Gate','gate',62,273),'entrance',24);
edge(TR,add('gate-north','North Gate','gate',638,61),'entrance',24);
edge(BR,add('gate-stage','Stage Gate','gate',681,484),'entrance',24);
writeFileSync(new URL('../data/market.json',import.meta.url),'{\n  "nodes": [\n    '+nodes.map(n=>JSON.stringify(n)).join(',\n    ')+'\n  ],\n  "edges": [\n    '+edges.map(e=>JSON.stringify(e)).join(',\n    ')+'\n  ]\n}\n');
