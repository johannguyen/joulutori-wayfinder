import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
import QRCode from 'qrcode';

const origin=new URL(process.env.WAYFINDER_URL??'http://localhost:7990').origin;
const browser=await chromium.launch({
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),
  ...(process.env.CHROMIUM_NO_SANDBOX==='1'?{args:['--no-sandbox','--disable-dev-shm-usage']}:{}),
});
const errors=[];
function readPrivateTestState(){
  // CI operator access only. There is deliberately no public endpoint for this data.
  if(process.env.TRAIL_TEST_STORE)return JSON.parse(readFileSync(process.env.TRAIL_TEST_STORE,'utf8'));
  return JSON.parse(execFileSync('docker',['compose','exec','-T','trail','cat','/state/trail.json'],{encoding:'utf8'}));
}
function checkHidden(payload){
  for(const key of ['destination','odds','remaining','total','gifts','cap','day','path'])assert.equal(Object.hasOwn(payload,key),false,key);
}
try {
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  page.on('pageerror',error=>errors.push(error));
  await page.goto(origin+'/');
  await page.getByRole('heading',{name:'Scan a starting sign'}).waitFor();
  assert.equal(await page.getByLabel('Choose a destination stall').count(),0);
  assert.equal((await page.request.get(origin+'/api/trail/pool')).status(),404);
  const started=page.waitForResponse(r=>r.url().endsWith('/api/trail/start'));
  await page.goto(origin+'/?scan=gate-kauppakatu');
  const firstView=await (await started).json();
  checkHidden(firstView);
  const {token}=firstView;
  assert.match(firstView.next.checkpoint,/^(stall-|gate-)/);
  assert.equal((await page.getByText('gifts remaining').count()),0);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));

  const actual=readPrivateTestState().sessions[token], first=actual.legs[0].checkpoint;
  assert.equal(firstView.next.checkpoint,first);
  assert(actual.legs.length>=2);
  assert(actual.legs.every(leg=>/^(stall-|gate-)/.test(leg.checkpoint)));
  const marker=page.locator('[data-next-checkpoint]');
  await marker.waitFor();
  await page.goto(origin+'/?scan='+actual.to);
  await page.getByText('That isn’t the next checkpoint.').waitFor();
  assert.equal(await marker.getAttribute('data-next-checkpoint'),first);
  await page.getByRole('link',{name:'Scan the next checkpoint'}).tap();
  const pic=await QRCode.toBuffer(origin+'/?scan='+first,{width:350});
  const firstScan=page.waitForResponse(r=>r.url().endsWith('/api/trail/scan'));
  await page.locator('input[type=file]').setInputFiles({name:'checkpoint.png',mimeType:'image/png',buffer:pic});
  const firstStep=await (await firstScan).json();
  assert.equal(firstStep.stamp.routeRefreshed,true);
  await page.getByText('NEXT CHECKPOINT · 2').waitFor();
  await page.goto(origin+'/?scan='+first);
  await page.getByText('Already stamped.').waitFor();

  let arrived=false;
  for(let i=1;i<59;i++){
    const walk=readPrivateTestState().sessions[token];
    assert.equal(walk.index,i);assert.equal(walk.to,actual.to);
    const final=i===walk.legs.length-1, id=walk.legs[i].checkpoint;
    assert.match(id,/^(stall-|gate-)/);
    if(final){
      await page.getByRole('heading',{name:'Mystery stall',exact:true}).waitFor();
      assert.equal(await marker.count(),0);
      assert.equal(await page.getByText(actual.to.replace('-',' '),{exact:true}).count(),0);
    }
    const scanned=page.waitForResponse(r=>r.url().endsWith('/api/trail/scan'));
    await page.goto(origin+'/?scan='+id);
    const response=await scanned;
    assert.equal(response.status(),200);
    const step=await response.json();
    if(final){
      assert.equal(step.destination,actual.to);
      await page.getByRole('heading',{name:'You found '+actual.to.replace('stall-','Stall ')+'!'}).waitFor();
      arrived=true;break;
    }else{
      checkHidden(step);assert.equal(step.stamp.routeRefreshed,true);
      await page.getByText('NEXT CHECKPOINT · '+(i+2)).waitFor();
    }
  }
  assert(arrived,'The game must eventually arrive at the originally selected stall');
  if(process.argv.includes('--deterministic-gift')){
    await page.getByText('Demo prize code:',{exact:false}).waitFor();
    assert.equal(Object.keys(readPrivateTestState().gifts).length,1);
  }
  const restarting=page.waitForResponse(r=>r.url().endsWith('/api/trail/start'));
  await page.getByRole('button',{name:'Play again from here'}).tap();
  const second=await (await restarting).json();
  checkHidden(second);
  assert.notEqual(second.token,token);
  assert.equal(second.marker,actual.to);
  assert.notEqual(readPrivateTestState().sessions[second.token].to,actual.to);
  await page.getByText('New mystery round started.').waitFor();

  const desktop=await browser.newPage({viewport:{width:1440,height:960}});
  await desktop.goto(origin+'/');
  await desktop.getByRole('button',{name:'QR signs'}).click();
  await desktop.getByLabel('Sign location').selectOption('stall-36');
  await desktop.getByAltText('QR sign for Stall 36').waitFor();
  assert.equal(await desktop.getByLabel('Sign location').locator('option').count(),59);
  assert.equal(await desktop.getByLabel('Choose a destination stall').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Mystery Trail: scan starts a round, stall/gate signs only, partial map, no public prize counts, exact arrival reveal and replay.');
} finally {await browser.close();}
