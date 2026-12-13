import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import QRCode from 'qrcode';
const origin=new URL(process.env.WAYFINDER_URL??'http://localhost:7990').origin;
const browser=await chromium.launch({
  ...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),
  ...(process.env.CHROMIUM_NO_SANDBOX==='1'?{args:['--no-sandbox','--disable-dev-shm-usage']}:{}),
});
const errors=[];
try {
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  page.on('pageerror',error=>errors.push(error));
  await page.goto(origin+'/');
  await page.getByRole('heading',{name:'Scan a starting sign'}).waitFor();
  assert.equal(await page.getByLabel('Choose a destination stall').count(),0);
  await page.goto(origin+'/?scan=gate-kauppakatu');
  await page.getByRole('heading',{name:'You’re at Kauppakatu Gate'}).waitFor();
  await page.getByLabel('Choose a destination stall').selectOption('stall-36');
  await page.getByRole('button',{name:'Reveal the footsteps'}).tap();
  const marker=page.locator('[data-next-checkpoint]');
  await marker.waitFor();
  const first=await marker.getAttribute('data-next-checkpoint');
  let steps=0;
  assert.notEqual(first,'stall-36');
  assert.equal(await page.getByRole('img',{name:/Footsteps to/}).count(),1);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));

  await page.goto(origin+'/?scan=stall-36');
  await page.getByText('That isn’t the next checkpoint.').waitFor();
  assert.equal(await marker.getAttribute('data-next-checkpoint'),first);
  await page.getByRole('link',{name:'Scan the next checkpoint'}).tap();
  const pic=await QRCode.toBuffer(origin+'/?scan='+first,{width:350});
  await page.locator('input[type=file]').setInputFiles({name:'checkpoint.png',mimeType:'image/png',buffer:pic});
  await page.getByText('CHECKPOINT 2', {exact:false}).waitFor();
  steps++;
  const second=await marker.getAttribute('data-next-checkpoint');
  await page.goto(origin+'/?scan='+first);
  await page.getByText('Already stamped.').waitFor();
  assert.equal(await marker.getAttribute('data-next-checkpoint'),second);

  while (steps<16) {
    await marker.waitFor();
    const id=await marker.getAttribute('data-next-checkpoint');
    await page.goto(origin+'/?scan='+id);
    steps++;
    if(id==='stall-36')break;
    await page.getByText('CHECKPOINT '+(steps+1),{exact:false}).first().waitFor();
  }
  await page.getByRole('heading',{name:'You found Stall 36!'}).waitFor();
  assert(steps>1&&steps<16);
  if(process.argv.includes('--deterministic-gift')){
    await page.getByText('Demo prize code:',{exact:false}).waitFor();
    const local=await (await fetch(origin+'/api/trail/pool')).json();
    assert.equal(local.remaining,0);
    for(const port of [7991,7992]){
      const other=new URL(origin); other.port=port;
      const actual=await (await fetch(other.origin+'/api/trail/pool')).json();
      assert.deepEqual(actual,local);
    }
  }
  // Desktop can inspect printable signs and still requires a start QR.
  const desktop=await browser.newPage({viewport:{width:1440,height:960}});
  await desktop.goto(origin+'/');
  await desktop.getByRole('button',{name:'QR signs'}).click();
  await desktop.getByLabel('Sign location').selectOption('stall-36');
  await desktop.getByAltText('QR sign for Stall 36').waitFor();
  assert.equal(await desktop.getByLabel('Choose a destination stall').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Secret Trail: mandatory start scan, mobile footsteps, wrong/repeated scan blocked, QR photo scan, arrival and desktop sign generation.');
} finally {await browser.close();}
