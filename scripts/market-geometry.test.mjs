import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import mask from '../data/walkability-mask.json' with {type:'json'};
import graph from '../data/market.json' with {type:'json'};
import boundary from '../data/visitor-boundary.json' with {type:'json'};

function inside(x,y){
  let within=false;
  for(let i=0,j=boundary.outline.length-1;i<boundary.outline.length;j=i++){
    const [xa,ya]=boundary.outline[i],[xb,yb]=boundary.outline[j];
    if((ya>y)!==(yb>y)&&x<(xb-xa)*(y-ya)/(yb-ya)+xa)within=!within;
  }
  return within;
}
test('all route segments are within the market outline and all original signs are connected',()=>{
  const ns=new Map(graph.nodes.map(n=>[n.id,n])), links=new Map(graph.nodes.map(n=>[n.id,[]]));
  assert.equal(ns.size,graph.nodes.length);
  for(const edge of graph.edges){
    const from=ns.get(edge.a),to=ns.get(edge.b);
    links.get(from.id).push(to.id);links.get(to.id).push(from.id);
    // Gates lie at the boundary, but every interior sample is walkable market space.
    for(let i=1;i<20;i++){const t=i/20;assert(inside(from.x+(to.x-from.x)*t,from.y+(to.y-from.y)*t),edge.id);}
  }
  for(const gate of boundary.gates){
    const id='gate-'+(gate.id==='southeast'?'stage':gate.id);
    const n=ns.get(id),[[ax,ay],[bx,by]]=gate.segment;
    assert(Math.hypot(n.x-(ax+bx)/2,n.y-(ay+by)/2)<=1,id);
    const visited=new Set([id]),pending=[id];
    while(pending.length)for(const next of links.get(pending.pop()))if(!visited.has(next)){visited.add(next);pending.push(next);}
    for(let i=1;i<=55;i++){
      assert(visited.has('stall-'+i));
      assert.deepEqual(links.get('stall-'+i),['front-'+i]);
    }
  }
});

test('every aisle clears the mapped stall and venue footprints, including both fountains',()=>{
  const {width,height,encoding,sha256,obstacles}=mask;
  assert.equal(encoding,'deflate-packed-bits-msb');
  assert.equal(createHash('sha256').update(readFileSync(new URL('../web/assets/joulutori-2026.webp',import.meta.url))).digest('hex'),sha256);
  const bytes=inflateSync(Buffer.from(obstacles,'base64'));
  assert.equal(bytes.length,Math.ceil(width*height/8));
  const blocked=(x,y)=>{
    if(x<0||y<0||x>=width||y>=height)return true;
    const i=y*width+x;
    return (bytes[i>>3]&(128>>(i&7)))!==0;
  };
  const nodes=new Map(graph.nodes.map(n=>[n.id,n]));
  for(const edge of graph.edges){
    const a=nodes.get(edge.a),b=nodes.get(edge.b),n=Math.ceil(2*Math.hypot(a.x-b.x,a.y-b.y));
    const radius=edge.lane==='frontage'?3:6;
    for(let i=0;i<=n;i++){
      const x=Math.round(a.x+(b.x-a.x)*i/n),y=Math.round(a.y+(b.y-a.y)*i/n);
      for(let dx=1-radius;dx<radius;dx++)for(let dy=1-radius;dy<radius;dy++){
        if(dx*dx+dy*dy>=radius*radius)continue;
        assert(!blocked(x+dx,y+dy),`${edge.id} ${a.id} → ${b.id} near (${x},${y})`);
      }
    }
  }
  // These bends were copied from Flow's café-to-north and Raatihuone traces.
  for(const [x,y] of [[516,378],[520,354],[526,334],[533,322],[191,481],[176,457],[169,434],[170,401]])
    assert(graph.nodes.some(n=>n.x===x&&n.y===y),`Missing original turn (${x},${y})`);
});
