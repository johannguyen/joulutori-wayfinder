import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import QRCode from 'qrcode';

const origin=new URL(process.env.WAYFINDER_URL??'http://localhost:7990').origin;
const local=['localhost','127.0.0.1','[::1]'].includes(new URL(origin).hostname);
const options={...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})};
const args=process.env.CHROMIUM_NO_SANDBOX==='1'?['--no-sandbox','--disable-dev-shm-usage']:[];
const browser=await chromium.launch({...options,args});
const errors=[];
function readPrivateTestState(){
  // CI operator access only. There is deliberately no public endpoint for this data.
  if(process.env.TRAIL_TEST_STORE)return JSON.parse(readFileSync(process.env.TRAIL_TEST_STORE,'utf8'));
  const sql=`SELECT jsonb_build_object(
    'sessions',coalesce((SELECT jsonb_object_agg(token,state) FROM trail_rounds),'{}'::jsonb),
    'gifts',coalesce((SELECT jsonb_object_agg(player,codes) FROM (
      SELECT player,jsonb_agg(code) AS codes FROM trail_prizes WHERE day=trail_today() GROUP BY player
    ) grouped),'{}'::jsonb));`;
  return JSON.parse(execFileSync('docker',['compose','exec','-T','db','psql','-XAt','-U','wayfinder','-d','wayfinder','-c',sql],{encoding:'utf8'}));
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
  const older=await page.request.get(origin+'/game.html?scan=gate-north',{maxRedirects:0});
  assert.equal(older.status(),302);
  assert.equal(new URL(older.headers().location,origin).href,origin+'/game?scan=gate-north');
  const started=page.waitForResponse(r=>r.url().endsWith('/api/trail/start'));
  await page.goto(origin+'/?scan=gate-kauppakatu');
  const firstView=await (await started).json();
  checkHidden(firstView);
  await page.waitForURL(origin+'/game');
  const mapFrame=page.getByRole('region',{name:'Current trail leg'});
  await mapFrame.getByRole('heading',{name:/^Go to (Store|Gate) /}).waitFor();
  assert.equal(await mapFrame.locator('.game-hint').count(),0);
  assert.equal(await mapFrame.locator('[data-next-stop]').getAttribute('data-next-stop'),firstView.next.checkpoint);
  await page.getByRole('button',{name:'Check in',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Start',exact:true}).count(),0);
  assert.equal(await page.getByRole('dialog').count(),0);
  const {token}=firstView;
  assert.match(firstView.next.checkpoint,/^(stall-|gate-)/);
  assert.equal((await page.getByText('gifts remaining').count()),0);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight));
  const mapImage=page.locator('svg image').first();
  assert.match(await mapImage.getAttribute('href'),/joulutori-2026.*\.webp$/);
  assert.equal(await mapImage.getAttribute('width'),'1050');
  if(process.argv.includes('--docker-camera'))assert(Number.isSafeInteger(firstView.cameraAt));

  const actual=readPrivateTestState().sessions[token], first=actual.legs[0].checkpoint;
  assert.equal(firstView.next.checkpoint,first);
  assert(actual.legs.length>=2);
  assert(actual.legs.every(leg=>/^(stall-|gate-)/.test(leg.checkpoint)));
  const marker=page.locator('[data-next-checkpoint]');
  await marker.waitFor();
  await page.goto(origin+'/?scan='+actual.to);
  await page.getByText('That isn’t the next checkpoint.').waitFor();
  assert.equal(await marker.getAttribute('data-next-checkpoint'),first);
  await page.getByRole('button',{name:'Check in',exact:true}).tap();
  const pic=await QRCode.toBuffer(origin+'/?scan='+first,{width:350});
  if(process.argv.includes('--docker-camera'))await page.waitForTimeout(2350);
  const firstScan=page.waitForResponse(r=>r.url().endsWith('/api/trail/scan'));
  await page.locator('input[type=file]').setInputFiles({name:'checkpoint.png',mimeType:'image/png',buffer:pic});
  const firstStep=await (await firstScan).json();
  assert.equal(firstStep.stamp.routeRefreshed,true);
  if(process.argv.includes('--deterministic-gift')){
    assert.equal(firstStep.stamp.won,true);
    assert.equal(firstStep.complete,false);
    await page.getByText('Congratulations, you won a gift!',{exact:true}).waitFor();
    const prize = page.getByRole('dialog',{name:'Secret snowflake badge'});
    await prize.getByAltText('Gift redemption QR').waitFor();
    const downloading = page.waitForEvent('download');
    await prize.getByRole('link',{name:'Save QR'}).tap();
    const download = await downloading;
    assert.equal(download.suggestedFilename(),'joulutori-gift.png');
    const exported = {name:'prize.png',mimeType:'image/png',buffer:readFileSync(await download.path())};
    const staffKey = process.env.GIFT_STAFF_TOKEN;
    assert(staffKey,'Set GIFT_STAFF_TOKEN for the deterministic gift test');
    const firstEngine = new URL(process.env.WAYFINDER_RUST_URL ?? 'http://localhost:7991').origin;
    const secondEngine = new URL(process.env.WAYFINDER_DOTNET_URL ?? 'http://localhost:7992').origin;
    const staffA = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const staffB = await browser.newPage({viewport:{width:1280,height:800}});
    const file = 'Or choose a QR photo';
    await Promise.all([staffA.goto(firstEngine+'/admin/gifts'),staffB.goto(secondEngine+'/admin/gifts')]);
    await staffA.getByLabel(file).setInputFiles(exported);
    await staffA.getByText('Staff key required.',{exact:true}).waitFor();
    for (const staff of [staffA,staffB]) {
      await staff.getByLabel('Staff key').fill(staffKey);
      await staff.getByLabel(file).setInputFiles(exported);
      await staff.getByText('Ready to redeem.',{exact:true}).waitFor();
    }
    const counter = async (staff, name) => Number(await staff.locator('[data-gift-stock="'+name+'"]').textContent());
    const before = await Promise.all(['remaining','reserved','today','event'].map(name=>counter(staffA,name)));
    await Promise.all([staffA,staffB].map(staff=>staff.getByRole('button',{name:'Redeem gift',exact:true}).click()));
    const statuses=await Promise.all([staffA,staffB].map(async staff=>{
      const result=staff.getByText(/^(Redeemed\. Hand over|Already redeemed\. Do not hand over)/);
      await result.waitFor();
      return result.textContent();
    }));
    assert.equal(statuses.filter(text=>text.startsWith('Redeemed.')).length,1);
    await staffA.getByLabel(file).setInputFiles(exported);
    await staffA.getByText('Already redeemed. Do not hand over another gift.',{exact:true}).waitFor();
    assert.equal(await staffA.getByRole('button',{name:'Redeem gift',exact:true}).count(),0);
    const after = await Promise.all(['remaining','reserved','today','event'].map(name=>counter(staffA,name)));
    assert.deepEqual(after, [before[0]-1,before[1]-1,before[2]+1,before[3]+1]);

    await staffA.getByLabel(file).setInputFiles({name:'invalid.png',mimeType:'image/png',
      buffer:await QRCode.toBuffer('joulutori-gift:v1:00000000-0000-0000-0000-000000000001')});
    await staffA.getByText('Gift QR not found.',{exact:true}).waitFor();
    await Promise.all([staffA.close(),staffB.close()]);
    await prize.getByRole('button',{name:'Close',exact:true}).tap();
  }
  if(process.argv.includes('--docker-camera'))assert(firstStep.cameraAt>firstView.cameraAt,'Expected a newer MQTT capture');
  await page.locator('[data-leg-index="1"]').waitFor();
  await page.goto(origin+'/?scan='+first);
  await page.getByText('Already stamped.').waitFor();
  assert.equal(await page.getByText('Congratulations, you won a gift!',{exact:true}).count(),0);

  let arrived=false;
  for(let i=1;i<59;i++){
    const walk=readPrivateTestState().sessions[token];
    assert.equal(walk.index,i);assert.equal(walk.to,actual.to);
    const final=i===walk.legs.length-1, id=walk.legs[i].checkpoint;
    assert.match(id,/^(stall-|gate-)/);
    if(final){
      await marker.waitFor();
      assert.equal(await marker.getAttribute('data-next-checkpoint'),id);
      assert.equal(await page.getByRole('heading',{name:'Congratulations, you found the mystery stall!',exact:true}).count(),0);
    }
    const scanned=page.waitForResponse(r=>r.url().endsWith('/api/trail/scan'));
    await page.goto(origin+'/?scan='+id);
    const response=await scanned;
    assert.equal(response.status(),200);
    const step=await response.json();
    if(final){
      assert.equal(step.marker,actual.to);assert.equal(step.destination,undefined);
      await page.getByRole('heading',{name:'Congratulations, you found the mystery stall!',exact:true}).waitFor();
      arrived=true;break;
    }else{
      checkHidden(step);assert.equal(step.stamp.routeRefreshed,true);
      await page.locator('[data-leg-index="'+(i+1)+'"]').waitFor();
    }
  }
  assert(arrived,'The game must eventually arrive at the originally selected stall');
  if(process.argv.includes('--deterministic-gift')){
    await page.getByRole('button',{name:'Gift QR',exact:true}).waitFor();
    assert.equal(Object.keys(readPrivateTestState().gifts).length,1);
  }
  const restarting=page.waitForResponse(r=>r.url().endsWith('/api/trail/start'));
  await page.getByRole('button',{name:'Start',exact:true}).tap();
  const replayQR=await QRCode.toBuffer(origin+'/?scan='+actual.to,{width:350});
  await page.getByRole('dialog',{name:'Scan a starting sign'}).locator('input[type=file]').setInputFiles({name:'arrival.png',mimeType:'image/png',buffer:replayQR});
  const second=await (await restarting).json();
  checkHidden(second);
  assert.notEqual(second.token,token);
  assert.equal(second.marker,actual.to);
  assert.notEqual(readPrivateTestState().sessions[second.token].to,actual.to);
  await page.locator('[data-leg-index="0"]').waitFor();

  const desktop=await browser.newPage({viewport:{width:1440,height:960}});
  await desktop.goto(origin+'/');
  await desktop.getByRole('button',{name:'QR signs'}).click();
  await desktop.getByLabel('Sign location').selectOption('stall-36');
  await desktop.getByAltText('QR sign for Store 36').waitFor();
  assert.equal(await desktop.getByLabel('Sign location').locator('option').count(),59);
  assert.equal(await desktop.getByLabel('Choose a destination stall').count(),0);
  desktop.on('pageerror',error=>errors.push(error));
  const demoStart=desktop.waitForResponse(r=>r.url().endsWith('/api/trail/start'));
  await desktop.getByRole('button',{name:'Scan selected QR'}).click();
  const demoGame=await (await demoStart).json();
  assert.equal(demoGame.marker,'stall-36');
  await desktop.waitForURL(origin+'/game?demo=1');
  const visibleRoute=desktop.getByRole('img',{name:/^Footsteps to/});
  await visibleRoute.waitFor();
  const prints=visibleRoute.locator('.shoeprint');
  assert(await prints.count()>0);
  assert.deepEqual(await prints.evaluateAll(steps=>[...new Set(steps.map(el=>getComputedStyle(el).animationName))]),['walk-step']);
  assert.equal(await visibleRoute.locator('.next-stop-ink').evaluate(e=>getComputedStyle(e).animationName),'ink-emphasis');
  assert.equal(await visibleRoute.locator('[data-current-leg]').getAttribute('points'),demoGame.next.points.map(p=>p.x+','+p.y).join(' '));
  const demoWalk=readPrivateTestState().sessions[demoGame.token];
  const expected=demoWalk.legs[0].checkpoint;
  const incorrect=['stall-1','stall-2'].find(id=>id!==expected);
  await desktop.getByRole('button',{name:'Demo & setup',exact:true}).click();
  await desktop.getByLabel('Sign location').selectOption(incorrect);
  await desktop.getByRole('button',{name:'Scan selected QR'}).click();
  await desktop.getByText('That isn’t the next checkpoint.').waitFor();
  assert.equal(readPrivateTestState().sessions[demoGame.token].index,0);
  await desktop.getByLabel('Sign location').selectOption(expected);
  const demoScan=desktop.waitForResponse(r=>r.url().endsWith('/api/trail/scan'));
  await desktop.getByRole('button',{name:'Scan selected QR'}).click();
  const demoStep=await (await demoScan).json();
  assert.equal(demoStep.index,1);
  assert.equal(demoStep.marker,expected);
  if(local)await desktop.getByRole('dialog',{name:'Demo & setup'}).waitFor({state:'hidden'});
  else await desktop.getByRole('button',{name:'Close demo controls'}).click();
  await desktop.locator('[data-leg-index="1"]').waitFor();
  assert(await desktop.evaluate(()=>document.documentElement.scrollHeight<=innerHeight));

  const mapPhone=await browser.newPage({viewport:{width:375,height:720},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  mapPhone.on('pageerror',error=>errors.push(error));
  await mapPhone.goto(origin+'/game');
  await mapPhone.getByRole('button',{name:'Start',exact:true}).tap();
  await mapPhone.evaluate(()=>{window.mapStayedOpen=true;});
  const camera=mapPhone.getByRole('dialog',{name:'Scan a starting sign'});
  await camera.waitFor();
  const gameStart=mapPhone.waitForResponse(r=>r.url().endsWith('/api/trail/start'));
  const startImage=await QRCode.toBuffer(origin+'/game?scan=gate-stage',{width:350});
  await camera.locator('input[type=file]').setInputFiles({name:'start.png',mimeType:'image/png',buffer:startImage});
  const phoneGame=await (await gameStart).json();
  assert.equal(phoneGame.marker,'gate-stage');
  assert.equal(await mapPhone.evaluate(()=>window.mapStayedOpen),true);
  await mapPhone.getByRole('img',{name:/^Footsteps to/}).waitFor();
  assert.equal(await mapPhone.getByRole('button',{name:'Scan selected QR'}).count(),0);
  assert(await mapPhone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight));
  assert.equal(await mapPhone.locator('.next-stop-ink').evaluate(e=>getComputedStyle(e).animationName),'none');
  const stillPrint=await mapPhone.locator('.shoeprint').first().getAttribute('transform');
  await mapPhone.waitForTimeout(500);
  assert.equal(await mapPhone.locator('.shoeprint').first().getAttribute('transform'),stillPrint);
  const checkin=mapPhone.getByRole('button',{name:'Check in',exact:true});
  const buttonBox=await checkin.boundingBox();
  assert(Math.abs(buttonBox.x+buttonBox.width/2-375/2)<2);
  assert(buttonBox.y+buttonBox.height>680);
  await checkin.tap();
  const checkCamera=mapPhone.getByRole('dialog',{name:'Scan a checkpoint'});
  await checkCamera.waitFor();
  await checkCamera.getByRole('button',{name:'Close camera'}).tap();
  await checkCamera.waitFor({state:'hidden'});
  await checkin.tap();
  const phoneNext=readPrivateTestState().sessions[phoneGame.token].legs[0].checkpoint;
  const nextImage=await QRCode.toBuffer('joulutori:'+phoneNext,{width:350});
  const phoneScan=mapPhone.waitForResponse(r=>r.url().endsWith('/api/trail/scan'));
  await checkCamera.locator('input[type=file]').setInputFiles({name:'next.png',mimeType:'image/png',buffer:nextImage});
  assert.equal((await (await phoneScan).json()).marker,phoneNext);
  await mapPhone.locator('[data-leg-index="1"]').waitFor();
  await mapPhone.waitForURL(origin+'/game');
  assert.equal(await mapPhone.evaluate(()=>window.mapStayedOpen),true);
  // Plain localhost /game (no tabletop query) can start, check in, and finish using the picker.
  if(local){
  const localPhone=await browser.newPage({viewport:{width:375,height:720},isMobile:true,hasTouch:true});
  localPhone.on('pageerror',error=>errors.push(error));
  await localPhone.goto(origin+'/game');
  const menu=localPhone.getByRole('button',{name:'Demo & setup',exact:true});
  const picker=localPhone.getByRole('dialog',{name:'Demo & setup'});
  const selected=picker.getByLabel('Sign location');
  const fakeScan=picker.getByRole('button',{name:'Scan selected QR'});
  await menu.tap();
  await picker.waitFor();
  await selected.selectOption('stall-4');
  const testStarted=localPhone.waitForResponse(r=>r.url().endsWith('/api/trail/start'));
  await fakeScan.tap();
  const old=await (await testStarted).json();
  assert.equal(old.marker,'stall-4');
  await picker.waitFor({state:'hidden'});
  await menu.tap();
  assert.equal(await picker.locator('.demo-actions').getByRole('button',{name:'Leave trail'}).count(),1);
  assert.equal(await picker.locator('.demo-actions').getByRole('button',{name:'Scan selected QR'}).count(),1);
  localPhone.once('dialog',dialog=>dialog.accept());
  const left=localPhone.waitForResponse(r=>r.url().endsWith('/api/trail/leave'));
  await picker.getByRole('button',{name:'Leave trail'}).tap();
  assert.deepEqual(await (await left).json(),{left:true});
  await picker.waitFor({state:'hidden'});
  await localPhone.getByRole('heading',{name:'Scan a starting sign'}).waitFor();
  assert(!readPrivateTestState().sessions[old.token]);
  await menu.tap();
  await picker.waitFor();
  assert.equal(await selected.inputValue(),'gate-kauppakatu');
  await selected.selectOption('stall-4');
  const restarted=localPhone.waitForResponse(r=>r.url().endsWith('/api/trail/start'));
  await fakeScan.tap();
  let view=await (await restarted).json();
  assert.equal(view.marker,'stall-4');
  assert.equal(view.index,0);
  assert.notEqual(view.token,old.token);
  await picker.waitFor({state:'hidden'});
  assert.equal(new URL(localPhone.url()).search,'');
  for(let n=0;!view.complete&&n<60;n++){
    await menu.tap();
    await picker.waitFor();
    assert.equal(await selected.inputValue(),view.next.checkpoint);
    const testScan=localPhone.waitForResponse(r=>r.url().endsWith('/api/trail/scan'));
    await fakeScan.tap();
    const res=await testScan;
    assert.equal(res.status(),200);
    view=await res.json();
    await picker.waitFor({state:'hidden'});
  }
  assert(view.complete);
  assert.equal(view.destination,undefined);
  await localPhone.getByRole('heading',{name:'Congratulations, you found the mystery stall!',exact:true}).waitFor();
  }
  const returning=await browser.newPage({viewport:{width:375,height:720},isMobile:true,hasTouch:true});
  returning.on('pageerror',error=>errors.push(error));
  await returning.goto(origin+'/?scan=gate-north');
  await returning.getByRole('button',{name:'Check in',exact:true}).waitFor();
  const expiredToken=await returning.evaluate(()=>localStorage.getItem('joulutori.trail.token'));
  assert(expiredToken);
  // Simulate the server expiring the round while the browser is closed.
  await returning.route('**/api/trail/resume',route=>route.fulfill({status:404,json:{error:'This trail ended. Scan a sign to start again.'}}));
  await returning.reload();
  await returning.waitForURL(origin+'/');
  await returning.getByRole('heading',{name:'Scan a starting sign'}).waitFor();
  assert.equal(await returning.evaluate(()=>localStorage.getItem('joulutori.trail.token')),null);
  await returning.request.post(origin+'/api/trail/leave',{data:{token:expiredToken}});
  assert.deepEqual(errors,[]);
  console.log('Mystery Trail: tabletop scan, animated parchment map, mobile Start/Check in and QR photo, hidden arrival and replay.');
} finally {await browser.close();}


// Feed a real QR video frame to Chromium through getUserMedia, without a physical camera.
const temp=mkdtempSync(join(tmpdir(),'trail-qr-'));
const videoPath=join(temp,'qr.y4m');
let cameraBrowser;
try{
  const side=300;
  const modules=QRCode.create(origin+'/?scan=gate-north',{errorCorrectionLevel:'M'}).modules;
  const stride=Math.floor(side/(modules.size+8));
  const pad=Math.floor((side-modules.size*stride)/2);
  const y=Buffer.alloc(side*side,235),uv=Buffer.alloc(side*side/2,128);
  for(let row=0;row<modules.size;row++)for(let col=0;col<modules.size;col++){
    if(!modules.get(row,col))continue;
    for(let sub=0;sub<stride;sub++){
      const left=(pad+row*stride+sub)*side+pad+col*stride;
      y.fill(16,left,left+stride);
    }
  }
  const frame=Buffer.concat([Buffer.from('FRAME\n'),y,uv]);
  writeFileSync(videoPath,Buffer.concat([Buffer.from(`YUV4MPEG2 W${side} H${side} F15:1 Ip A1:1 C420\n`),...Array(15).fill(frame)]));
  cameraBrowser=await chromium.launch({...options,args:[...args,'--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-video-capture='+videoPath]});
  const phone=await cameraBrowser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await phone.goto(origin+'/game');
  const start=phone.waitForResponse(r=>r.url().endsWith('/api/trail/start'),{timeout:15000});
  await phone.getByRole('button',{name:'Start',exact:true}).tap();
  assert.equal((await (await start).json()).marker,'gate-north');
  await phone.getByRole('button',{name:'Check in',exact:true}).waitFor();
  assert.equal(await phone.getByRole('dialog').count(),0);
  console.log('The camera scanned a QR from live video and closed automatically.');
}finally{
  await cameraBrowser?.close();
  rmSync(temp,{recursive:true,force:true});
}
