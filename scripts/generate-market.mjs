/*
 * A hand-traced demo graph in Flow's 1050 x 668 map coordinates.
 * Reference: joulutori-flow 952500d, bundled map, visitor boundary,
 * walkingPaths.ts, and areas.ts. Nodes follow aisle centerlines, not booth centres.
 * Stall QR signs are tiny frontage branches branching off an aisle node.
 */
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const output=fileURLToPath(new URL('../data/market.json',import.meta.url));
const cap={'northwest':38,info:42,'north-market':38,northeast:55,fountain:42,'south-aisle':40,'market-ring':45,stage:70};
const G={
  'gate-kauppakatu':[173,181,'Kauppakatu gate'],
  'gate-raatihuone':[171,506,'Raatihuone gate'],
  'gate-north':[631,252,'North gate'],
  'gate-stage':[938,589,'Stage gate'],
};
// Stall frontage (three-tuples give a measured offset to the sign on the aisle).
// The first two values identify the point on the centerline.
const F={
  1:[198,190,202,185],2:[233,207,237,201],3:[276,231,283,223],4:[330,258,335,261],
  5:[193,188,190,198],6:[224,202,220,211],7:[257,222,252,235],8:[298,242,291,253],
  9:[343,326,330,326],10:[246,339,252,333],11:[211,341,212,330],12:[180,334,171,333],13:[169,405,159,407],
  14:[367,363,367,372],15:[300,381,308,390],16:[272,420,277,426],17:[254,455,263,461],18:[248,491,256,498],
  19:[285,559,301,554],20:[342,559,343,553],21:[395,509,390,507],22:[409,468,397,468],
  23:[407,428,396,427],24:[237,503,230,503],25:[245,542,237,541],26:[266,561,258,570],
  27:[293,575,293,586],28:[327,578,322,588],29:[374,588,374,594],30:[380,560,393,566],
  31:[395,528,406,530],32:[414,488,429,490],33:[413,440,435,440],
  34:[482,360,479,377],35:[509,432,507,432],36:[527,463,523,468],37:[548,477,543,488],
  38:[574,493,566,506],39:[606,505,607,521],40:[653,515,651,532],
  41:[654,501,655,496],42:[616,490,618,483],43:[581,477,581,469],44:[529,435,546,435],
  45:[519,402,530,401],46:[521,364,526,365],47:[560,312,561,319],48:[608,308,608,312],
  49:[655,326,649,333],50:[687,371,678,375],51:[690,413,678,413],52:[689,456,678,456],
  53:[545,310,539,303],54:[567,295,560,286],55:[590,285,588,278],
};
const goods=["Gingerbread","Wool socks","Ceramic mugs","Hot berry juice","Wood ornaments","Paper stars","Roasted almonds","Candles","Cocoa","Handmade soap","Christmas cards","Jam","Crafts","Spice blends","Sweets","Art prints","Gingerbread","Wool socks","Ceramic mugs","Hot berry juice","Wood ornaments","Paper stars","Roasted almonds","Candles","Cocoa","Handmade soap","Christmas cards","Jam","Crafts","Spice blends","Sweets","Art prints","Gingerbread","Wool socks","Ceramic mugs","Hot berry juice","Wood ornaments","Paper stars","Roasted almonds","Candles","Cocoa","Handmade soap","Christmas cards","Jam","Crafts","Spice blends","Sweets","Art prints","Gingerbread","Wool socks","Ceramic mugs","Hot berry juice","Wood ornaments","Paper stars","Roasted almonds"];
const nodes=[],edges=[],pointIds=new Map(),edgesSeen=new Set();
let index=0;
function add(id,x,y,kind,name,goods){
  const n={id,x,y,kind,name,...(goods?{goods}:{})};nodes.push(n);return n;
}
for(const [id,[x,y,name]] of Object.entries(G))add(id,x,y,'gate',name);
for(const [key,[x,y,sx,sy]] of Object.entries(F)){
  const id='front-'+key; add(id,x,y,'junction','Aisle by stall '+key);
  add('stall-'+key,sx,sy,'stall','Stall '+key,goods[Number(key)-1]);
}
const existing=new Map(nodes.map(n=>[n.id,n]));
function pt(value){
  if(typeof value==='number')return existing.get('front-'+value);
  if(typeof value==='string')return existing.get(value);
  const k=value.join(',');
  if(!pointIds.has(k)){
    const id='aisle-'+(++index).toString().padStart(3,'0');
    pointIds.set(k,add(id,...value,'junction','Walking aisle'));
  }
  return pointIds.get(k);
}
// Approximate walking distances (demo only) are measured along the actual
// traced segments, including bends, not across the printed stall polygons.
function link(a,b,area,lane){
  if(!a||!b||a.id===b.id)throw Error('Missing or repeated route point');
  const key=[a.id,b.id].sort().join(':');if(edgesSeen.has(key))throw Error('Repeated edge '+key);
  edgesSeen.add(key);
  const id='e-'+String(edges.length+1).padStart(3,'0');
  edges.push({id,a:a.id,b:b.id,area,lane,capacity:cap[area],
    meters:Math.max(1,Math.round(Math.hypot(a.x-b.x,a.y-b.y)*.24))});
}
const used=new Map();
function path(area,lane,...trace){
  for(const key of trace)if(typeof key==='number')used.set(key,area);
  const pts=trace.map(pt);pts.slice(1).forEach((b,i)=>link(pts[i],b,area,lane));
}
const westFork=[351,294], cafeWest=[338,355], cafeMid=[417,354], donut=[516,378],
  northSpur=[533,322], fountainNorth=[316,366], fountainSouth=[191,481],
  southCenter=[407,378], northGateAisle=[629,301], eastArch=[685,345],
  ringSouth=[681,514], stagePath=[856,529], innerWest=[375,548];

path('northwest','west','gate-kauppakatu',5,1,6,2,7,3,8,4,[341,280],westFork,9,cafeWest);
path('fountain','west',cafeWest,fountainNorth,[286,369],[266,351],10,11,[191,340],12,[170,367],13,[171,442],[174,461],fountainSouth,'gate-raatihuone');
path('fountain','west',fountainSouth,[229,485],24,25,26,27,28,[353,580],29,[386,587]);
path('fountain','west',fountainNorth,15,[286,399],16,17,[247,475],18,[252,522],[269,543],19,[313,564],20,innerWest);
path('south-aisle','cross',innerWest,30,[387,546],31,21,32,22,33,23,[411,402],southCenter);
path('south-aisle','cross',innerWest,[353,567],[374,579],[386,587]);
path('south-aisle','cross',fountainNorth,[344,361],14,[389,368],southCenter,cafeMid);
path('info','cross',cafeWest,[361,349],[386,346],cafeMid,[477,358],34,[505,368],donut);
path('info','cross',westFork,[365,297],[365,323],[374,337],[402,344],cafeMid);
path('north-market','east',donut,46,[520,354],[526,334],northSpur,53,47,54,55,[609,286],northGateAisle,'gate-north');
path('north-market','east',northGateAisle,48,[635,307],49,[669,334],eastArch);
path('northeast','east',eastArch,50,51,52,[687,480],ringSouth);
path('market-ring','east',donut,[513,389],45,35,44,[530,452],36,37,[564,484],43,38,42,39,41,40,ringSouth);
path('stage','east',ringSouth,[695,503],[727,484],[763,466],[817,457],[858,461],[902,453],[922,465],[910,497],[918,528],[923,555],[933,569],'gate-stage');
path('stage','east',ringSouth,[703,522],[732,520],[768,521],[801,519],stagePath,[863,555],[896,558],[923,555]);
for(const [key,area] of used)link(existing.get('front-'+key),existing.get('stall-'+key),area,'frontage');
if(used.size!==55)throw Error('All 55 original QR stall IDs must remain available');
const market={layoutVersion:3, width:1050,height:668,nodes,edges};
const json=JSON.stringify(market,null,2)+'\n';
if(process.argv.includes('--check')){if(fs.readFileSync(output,'utf8')!==json)throw Error('Market graph is out of sync');}
else fs.writeFileSync(output,json);
