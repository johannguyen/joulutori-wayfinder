import {useId} from 'react';

// Regions in the original poster's 1800×1146 coordinate space. Only cover
// the printed header, opening hours and social links, not map landmarks.
const posterDetails=[
  {x:724,y:38,width:610,height:119,colors:['#fee9b5','#fee7b3','#fee4a9']},
  {x:731,y:164,width:1032,height:169,colors:['#feebb9','#fee8b5','#fde09e']},
  {x:1169,y:387,width:554,height:41,colors:['#ffeabf','#fee7b1','#fee2a1']},
];

export function MarketPosterDetails({width,height}: {width: number; height: number}){
  const prefix=useId();
  const softEdge=prefix+'-soft-edge';
  return <svg width={width} height={height} viewBox="0 0 1800 1146"
    preserveAspectRatio="none" aria-hidden="true" pointerEvents="none">
    <defs>
      <filter id={softEdge} x="-3%" y="-30%" width="106%" height="160%">
        <feGaussianBlur stdDeviation="4"/>
      </filter>
      {posterDetails.map(({colors},i)=><linearGradient key={i} id={prefix+'-paper-'+i}>
        <stop offset="0%" stopColor={colors[0]}/>
        <stop offset="50%" stopColor={colors[1]}/>
        <stop offset="100%" stopColor={colors[2]}/>
      </linearGradient>)}
    </defs>
    {posterDetails.map(({colors,...bounds},i)=><rect key={i} {...bounds}
      fill={'url(#'+prefix+'-paper-'+i+')'} filter={'url(#'+softEdge+')'}/>)}
  </svg>;
}
