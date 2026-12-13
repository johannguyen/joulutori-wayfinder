import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import QRCode from 'qrcode';

const base = process.env.WAYFINDER_URL || 'http://localhost:7990';
const origin = new URL(base).origin;
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  ...(process.env.CHROMIUM_NO_SANDBOX === '1' ? { args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {})
});
const errors = [];
const open = async settings => {
  const page = await browser.newPage(settings);
  page.on('pageerror', err => errors.push(err));
  return page;
};
const lines = page => page.locator('.route-line.quiet').evaluateAll(nodes =>
  nodes.map(n => ['x1','y1','x2','y2'].map(k => n.getAttribute(k)).join(',')).join(';'));
const columns = page => page.locator('.dashboard').evaluate(el =>
  getComputedStyle(el).gridTemplateColumns.split(' ').length);

try {
  const desktop = await open({viewport:{width:1440,height:960}});
  await desktop.goto(origin+'/planner.html?start=gate-kauppakatu');
  await desktop.getByText('Start from QR link:').waitFor();
  await desktop.getByRole('button',{name:'Try a sample route'}).click();
  await desktop.getByRole('button',{name:/Quieter walk/}).waitFor();
  assert.equal(await columns(desktop),2);
  await desktop.getByText('West aisle rush').waitFor();
  const west = await lines(desktop);
  await desktop.getByRole('button',{name:'East busy',exact:true}).click();
  await desktop.getByText('East aisle rush').waitFor();
  assert.notEqual(await lines(desktop),west);
  const number=await desktop.locator('#step-index').textContent();
  await desktop.getByRole('button',{name:'I’ve reached this point'}).click();
  await desktop.getByText('Checkpoint confirmed.').waitFor();
  assert.notEqual(await desktop.locator('#step-index').textContent(),number);
  await desktop.getByRole('button',{name:'QR signs'}).click();
  await desktop.getByLabel('Sign location').selectOption('stall-36');
  await desktop.getByAltText('QR code for Stall 36').waitFor();
  await desktop.evaluate(()=>{window.print=()=>{};});
  await desktop.getByRole('button',{name:'Print all stall and gate signs'}).click();
  await desktop.getByText('59 signs ready.').waitFor();
  assert.equal(await desktop.locator('.print-sign').count(),59);
  await desktop.getByRole('button',{name:'Close QR codes'}).click();

  const mobile = await open({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  await mobile.goto(origin+'/planner.html?start=gate-stage&via=checkpoint');
  await mobile.getByText('Start from visual checkpoint:').waitFor();
  await mobile.getByRole('combobox',{name:'Destination'}).fill('stall-34');
  await mobile.getByRole('option',{name:/Stall 34/}).tap();
  await mobile.getByRole('button',{name:'Find a route'}).tap();
  await mobile.getByRole('button',{name:/Quieter walk/}).waitFor();
  assert.equal(await columns(mobile),1);
  assert(await mobile.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  const steps = await mobile.locator('#steps li').count()+1;
  assert(steps>1 && steps<await mobile.locator('.route-line.selected').count(),
    'Straight legs should be grouped without dropping map geometry');
  await mobile.getByRole('link',{name:'scan a visual checkpoint'}).tap();
  await mobile.waitForURL(/checkpoint\.html\?to=stall-34/);
  const foreign=await QRCode.toBuffer('https://outside.test/?start=stall-8');
  await mobile.locator('input[type=file]').setInputFiles({name:'foreign.png',mimeType:'image/png',buffer:foreign});
  await mobile.getByText('That code does not match this Wayfinder site.').waitFor();
  const photo=await QRCode.toBuffer(origin+'/planner.html?start=stall-8');
  await mobile.locator('input[type=file]').setInputFiles({name:'checkpoint.png',mimeType:'image/png',buffer:photo});
  await mobile.waitForURL(/start=stall-8.*via=checkpoint.*to=stall-34/);
  await mobile.getByText('Start from visual checkpoint: Stall 8').waitFor();
  assert.equal(await mobile.getByRole('combobox',{name:'Destination'}).inputValue(),'Stall 34');
  await mobile.getByRole('button',{name:/Quieter walk/}).waitFor();

  if(process.argv.includes('--docker-failover')) {
    const compare=await open({viewport:{width:1200,height:960}});
    await compare.addInitScript(()=>{Math.random=()=>.1;});
    await compare.goto(origin+'/planner.html?start=gate-kauppakatu&to=stall-36');
    await compare.getByText('Rust',{exact:true}).waitFor();
    try {
      execFileSync('docker',['compose','stop','rust'],{stdio:'inherit'});
      await compare.getByRole('button',{name:'East busy',exact:true}).click();
      await compare.getByText('ASP.NET Core',{exact:true}).waitFor();
      assert.equal(await compare.evaluate(()=>sessionStorage.getItem('joulutori-wayfinder.backend')),'dotnet');
    } finally { execFileSync('docker',['compose','start','rust'],{stdio:'inherit'}); }
  }
  assert.deepEqual(errors,[]);
  console.log('Desktop and 390px mobile pass: QR origin, search, rerouting, grouped directions, printing and local checkpoint recognition.'
    +(process.argv.includes('--docker-failover')?' Docker-backed browser failover passed.':''));
} finally {
  await browser.close();
}
