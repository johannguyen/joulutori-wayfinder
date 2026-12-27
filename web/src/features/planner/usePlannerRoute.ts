import {useEffect,useState,useSyncExternalStore} from 'react';
import {createPlannerController} from './planner-controller.ts';

export function usePlannerRoute(){
  const [planner]=useState(createPlannerController);
  const state=useSyncExternalStore(planner.subscribe,planner.snapshot);

  useEffect(()=>{
    void planner.load(new URLSearchParams(window.location.search));
    const refresh=window.setInterval(()=>{if(!document.hidden)void planner.refresh();},4000);
    const visibility=()=>{if(!document.hidden)planner.visible();};
    const online=()=>void planner.refresh('online');
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('offline',planner.offline);
    window.addEventListener('online',online);
    return ()=>{
      window.clearInterval(refresh);
      document.removeEventListener('visibilitychange',visibility);
      window.removeEventListener('offline',planner.offline);
      window.removeEventListener('online',online);
      planner.stop();
    };
  },[planner]);

  return {planner,state};
}
