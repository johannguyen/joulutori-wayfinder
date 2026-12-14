import {test} from 'node:test';
import assert from 'node:assert/strict';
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
