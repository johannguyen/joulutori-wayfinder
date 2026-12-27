import {useEffect,useRef,useState} from 'react';
import {createPortal,flushSync} from 'react-dom';
import QRCode from 'qrcode';
import {plannerStartURL} from '../../services/checkpoint-links.ts';
import {placeLabel} from '../../services/market-routing.ts';
import type {PlannerStateView} from './planner-controller.ts';

type Sign={id:string;name:string;image:string};
type Props={state:PlannerStateView;open:boolean;onClose():void;printSheet:HTMLElement};
const loopbackHosts=['localhost','127.0.0.1','[::1]'];

export function QrSigns({state,open,onClose,printSheet}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const cache=useRef(new Map<string,Promise<string>>());
  const [selected,setSelected]=useState('');
  const [preview,setPreview]=useState<Sign|null>(null);
  const [status,setStatus]=useState('');
  const [printing,setPrinting]=useState(false);
  const [signs,setSigns]=useState<Sign[]>([]);
  const {graph,places,index,origin}=state;
  const target=index.get(selected)||places[0];
  const address=(id:string)=>plannerStartURL(id,location.origin);

  function imageFor(id:string){
    const cached=cache.current.get(id);
    if(cached)return cached;
    const image=QRCode.toDataURL(address(id),{
      errorCorrectionLevel:'M',margin:4,width:240,color:{dark:'#172c23',light:'#ffffff'},
    }).catch(error=>{cache.current.delete(id);throw error;});
    cache.current.set(id,image);
    return image;
  }

  useEffect(()=>{
    if(!open)return;
    const modal=dialog.current;
    if(modal&&!modal.open)modal.showModal();
    if(origin&&index.get(origin)?.kind!=='junction')setSelected(origin);
  },[open,origin,index]);

  useEffect(()=>{
    if(!open||!target)return;
    let cancelled=false;
    setPreview(null);
    void imageFor(target.id).then(
      image=>{if(!cancelled)setPreview({id:target.id,name:placeLabel(target),image});},
      ()=>{if(!cancelled)setStatus('The QR code could not be generated. Use the start link instead.');},
    );
    return ()=>{cancelled=true;};
  },[open,target]);

  async function print(){
    if(!graph||printing)return;
    setPrinting(true);
    setStatus('Preparing printable signs…');
    try{
      const generated=await Promise.all(places.map(async node=>({id:node.id,name:placeLabel(node),image:await imageFor(node.id)})));
      flushSync(()=>{
        setSigns(generated);
        setStatus(`${generated.length} signs ready.`);
      });
      window.print();
    }catch{
      setStatus('The print sheet could not be generated. Try again.');
    }finally{
      setPrinting(false);
    }
  }

  const currentPreview=preview?.id===target?.id?preview:null;
  return <>
    <dialog ref={dialog} id="qr-dialog" aria-labelledby="qr-title" onClose={onClose}>
      <div className="dialog-header"><div><p className="eyebrow">Start point signs</p><h2 id="qr-title">Market QR codes</h2></div>
        <button type="button" id="close-qr" className="outline" aria-label="Close QR codes" onClick={()=>dialog.current?.close()}>×</button></div>
      <p>Pick a stall or gate, then scan its code with your phone camera. A scan opens the route planner with that start selected.</p>
      <p id="loopback-note" className="route-status" hidden={!loopbackHosts.includes(location.hostname)}>These codes use the current website address. For another phone, open this app at a reachable network address before printing. Your phone cannot use this computer’s localhost address.</p>
      <label htmlFor="qr-place">Sign location</label>
      <select id="qr-place" value={target?.id??''} onChange={event=>{setStatus('');setSelected(event.target.value);}}>
        {places.map(node=><option key={node.id} value={node.id}>{placeLabel(node)}</option>)}
      </select>
      <div className="qr-preview"><img id="qr-image" width="205" height="205" alt={currentPreview?`QR code for ${currentPreview.name}`:target?'Loading QR code':''} src={currentPreview?.image}/>
        <div><h3 id="qr-name">{target&&placeLabel(target)}</h3><a id="qr-url" href={target?address(target.id):'/'}>Open this starting point</a></div>
      </div>
      <button type="button" className="outline" id="print-qr" disabled={printing} onClick={()=>void print()}>Print all stall and gate signs</button>
      <p id="qr-status" className="hint" role="status">{status||(!graph&&open?'The market layout is still loading.':'')}</p>
    </dialog>
    {signs.length>0&&createPortal(<><h1>Joulutori · QR start signs</h1>{signs.map(sign=><article className="print-sign" key={sign.id}>
      <h3>{sign.name}</h3><img alt={`QR code for ${sign.name}`} src={sign.image}/><p>Scan to start a route here</p>
    </article>)}</>,printSheet)}
  </>;
}
