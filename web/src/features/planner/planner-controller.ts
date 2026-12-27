import type {Market,MarketEdge,MarketNode,PlannedRoute,RouteKind,Scenario} from '../../models/market.ts';
import {comparePlaces,placeLabel,walkingLegs} from '../../services/market-routing.ts';
import {connect,validMarket,validPathForMap} from '../../services/planner-api.ts';
import type {PlannerRequest} from '../../services/planner-api.ts';

export const scenarioLabel:Record<Scenario,string>={
  calm:'Calmer aisles', west:'West aisle rush', east:'East aisle rush', auto:'Automatic cycle',
};
export const routeLabel:Record<RouteKind,string>={quiet:'Quieter walk',shortest:'Shortest walk'};

interface PlannerState {
  graph:Market|null;
  index:ReadonlyMap<string,MarketNode>;
  edges:ReadonlyMap<string,MarketEdge>;
  places:MarketNode[];
  stalls:MarketNode[];
  startingPoint:MarketNode|undefined;
  preselectedShop:MarketNode|undefined;
  startNote:string;
  route:PlannedRoute|null;
  kind:RouteKind;
  scenario:Scenario;
  current:string|null;
  origin:string|null;
  destination:string|null;
  crossed:readonly string[];
  incoming:string|null;
  stale:boolean;
  message:string;
  arrived:boolean;
}

type RefreshReason='timer'|'plan'|'checkpoint'|'scenario'|'visible'|'online';

export function createPlannerController(connection:()=>Promise<PlannerRequest>=connect){
  const listeners=new Set<()=>void>();
  let state:PlannerState={
    graph:null,index:new Map(),edges:new Map(),places:[],stalls:[],startingPoint:undefined,preselectedShop:undefined,startNote:'',
    route:null,kind:'quiet',scenario:'auto',current:null,origin:null,destination:null,crossed:[],incoming:null,
    stale:false,message:'',arrived:false,
  };
  let request:PlannerRequest|null=null;
  let controller:AbortController|null=null;
  let pending=false;
  let loadVersion=0;

  function set(patch:Partial<PlannerState>){
    state={...state,...patch};
    for(const listener of listeners)listener();
  }

  async function refresh(reason:RefreshReason='timer'){
    if(!request||!state.current||!state.destination||state.arrived||(pending&&reason==='timer'))return;
    const {current,destination,scenario,edges}=state;
    controller?.abort();
    const control=new AbortController();
    controller=control;
    pending=true;
    try{
      const params=new URLSearchParams({from:current,to:destination,scenario});
      const data=await request('/api/route?'+params,(candidate):candidate is PlannedRoute=>validPathForMap(candidate,current,destination,edges),control.signal);
      if(control.signal.aborted)return;
      const previously=state.route?.[state.kind].edges.join(',');
      const changed=previously&&previously!==data[state.kind].edges.join(',');
      let message=state.message;
      if(changed)message='Route updated from your last confirmed checkpoint.';
      else if(state.stale&&reason==='timer')message='Simulated conditions are updating again.';
      else if(reason!=='timer')message=reason==='checkpoint'?'Checkpoint confirmed.':'';
      set({route:data,stale:false,message});
    }catch{
      if(control.signal.aborted)return;
      set({stale:true,message:state.route
        ?'Unable to refresh. This is the last available route, not a current recommendation.'
        :'Unable to find a route right now. The planner will retry.'});
    }finally{
      if(controller===control)pending=false;
    }
  }

  function plan(from:string,to:string,scenario=state.scenario){
    if(!state.places.some(p=>p.id===from)||!state.stalls.some(p=>p.id===to))return false;
    controller?.abort();
    const arrived=from===to;
    set({origin:from,current:from,destination:to,route:null,stale:false,crossed:[],incoming:null,arrived,scenario,
      message:arrived?'You’re already at your destination.':'Finding both routes…'});
    if(!arrived)void refresh('plan');
    return true;
  }

  async function load(params:URLSearchParams){
    const version=++loadVersion;
    try{
      const connected=await connection();
      if(version!==loadVersion)return;
      const graph=await connected('/api/market',validMarket);
      if(version!==loadVersion)return;
      request=connected;
      const index=new Map(graph.nodes.map(n=>[n.id,n]));
      const edges=new Map(graph.edges.map(e=>[e.id,e]));
      const places=graph.nodes.filter(n=>n.kind!=='junction').sort(comparePlaces);
      const stalls=places.filter(n=>n.kind==='stall');
      const startId=params.get('start');
      const scanned=places.find(p=>p.id===startId);
      const startingPoint=scanned??places.find(p=>p.id==='gate-kauppakatu')??places[0];
      const preselectedShop=stalls.find(node=>node.id===params.get('to'));
      const startNote=scanned
        ?`${params.get('via')==='checkpoint'?'Start from visual checkpoint':'Start from QR link'}: ${placeLabel(scanned)}`
        :startId?'That QR starting point isn’t on this map. Choose one below.':'';
      set({graph,index,edges,places,stalls,startingPoint,preselectedShop,startNote,origin:startingPoint?.id??null});
      if(scanned&&preselectedShop)plan(scanned.id,preselectedShop.id);
    }catch{
      if(version!==loadVersion)return;
      set({stale:true,message:'The market map could not be loaded. Check the backend connection and reload this page.'});
    }
  }

  function advance(){
    const path=state.route?.[state.kind];
    const leg=walkingLegs(path,state.index,state.edges)[0];
    const next=leg?.checkpoint;
    if(!path||!next||!state.current||state.stale)return;
    controller?.abort();
    pending=false;
    const arrived=next===state.destination;
    set({crossed:[...state.crossed,state.current],incoming:path.nodes[leg.to-1],current:next,arrived,route:null,
      message:arrived?'You’ve reached your destination.':'Updating from your confirmed checkpoint…'});
    if(!arrived)void refresh('checkpoint');
  }

  return {
    subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener);};},
    snapshot:()=>state,
    load,refresh,plan,advance,
    stop(){loadVersion++;request=null;controller?.abort();controller=null;pending=false;},
    chooseRoute(kind:RouteKind){if(state.kind!==kind)set({kind,message:`${routeLabel[kind]} selected.`});},
    chooseScenario(scenario:Scenario){
      if(state.scenario===scenario)return;
      set(state.route?{scenario,stale:true,message:'Updating the route for the selected conditions…'}:{scenario});
      void refresh('scenario');
    },
    visible(){
      if(!state.route)return;
      set({stale:true,message:'Refreshing simulated conditions…'});
      void refresh('visible');
    },
    offline(){
      controller?.abort();
      if(state.route)set({stale:true,message:'Offline. This is the last available route, not a current recommendation.'});
    },
    clearStartNote(){if(state.startNote)set({startNote:''});},
    invalidSelection(){set({message:'Choose a starting point and a destination from the matching locations.'});},
  };
}

export type PlannerController=ReturnType<typeof createPlannerController>;
export type PlannerStateView=ReturnType<PlannerController['snapshot']>;
