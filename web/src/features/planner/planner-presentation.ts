import type {PlannerStateView} from './planner-controller.ts';
import {routeLabel} from './planner-controller.ts';
import {displayName,walkingLegs} from '../../services/market-routing.ts';
import type {RouteChoice} from './RouteView.tsx';
import {getDirections} from './routeDirections.ts';

const number=new Intl.NumberFormat('en',{maximumFractionDigits:0});
const meters=(value:number)=>number.format(value)+' m';

export function presentPlanner(state:PlannerStateView){
  const {route,graph,index,edges,kind,current,origin,destination,stale}=state;
  const path=route?.[kind];
  const legs=walkingLegs(path,index,edges);
  const choices:RouteChoice[]=route?(['quiet','shortest'] as const).map(id=>({
    kind:id,title:routeLabel[id],length:meters(route[id].meters),selected:id===kind,
    note:route.quiet.edges.join(',')===route.shortest.edges.join(',')?'Both choices use the same path'
      :id==='shortest'?'Distance only'
      :route.quiet.meters>route.shortest.meters?'Avoids busier aisles':'Weighted by simulated crowding',
  })):[];
  return {
    choices,directions:getDirections(path,legs,state),
    map:{
      graph,nodes:index,edges,route,kind,current,origin,destination,stale,nextCheckpoint:legs[0]?.checkpoint,
      description:path
        ?`${routeLabel[kind]}, ${meters(path.meters)}. From ${displayName(current?index.get(current):undefined)} to ${displayName(destination?index.get(destination):undefined)}.`
        :'Illustrative market layout showing stalls, walking aisles, and the four entrances.',
    },
  };
}
