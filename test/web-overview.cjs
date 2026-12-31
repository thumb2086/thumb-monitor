// 使用本機 Playwright 與 Chrome。攔截所有請求，不存取帳戶或網路。
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {chromium} = require('playwright');
const html = readFileSync(require.resolve('../web/index.html'),'utf8');

async function test() {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage({viewport:{width:1024,height:768},timezoneId:'Asia/Taipei'});
    page.setDefaultTimeout(4000);
    const errors=[], calls=[];
    page.on('pageerror',e=>errors.push(e.message));
    const now=Date.parse('2026-12-31T23:59:30+08:00');
    await page.clock.install({time:now});
    let key={ok:true,balance:100,checkedAt:now,fetchedAt:now,today:{actual:85.29},total:{}};
    const trend={dates:['2026-12-31','2026-12-30'],input:[4,5],cacheRead:[7,0],generatedAt:now};
    const all={...trend,dates:['2026-12-31','2026-12-30','2026-12-29','2026-12-28','2026-12-27'],
      input:[4,5,0,2,0],cacheRead:[7,0,0,0,0],sessions:[1,1,0,1,10]};
    await page.route('**/*',route=>{
      const {pathname}=new URL(route.request().url());
      if(pathname==='/') return route.fulfill({contentType:'text/html',body:html});
      calls.push(pathname);
      const json={
        '/api/keyruo-usage':key,
        '/api/ocstats':{ok:true,trend:route.request().url().endsWith('days=-1')?all:trend,data:{cost:{}}},
        '/api/report':{ready:true,report:{generatedAt:now}},
        '/api/trading':{ok:true,data:{vest:{mainTokenExpired:true,positions:[]}}},
        '/api/mids':{BTC:101,ETH:30},
        '/api/candles':[{o:99,h:105,l:97,c:101}],
        '/api/mining':{ok:true,data:{}},
        '/api/social':{ok:true,data:{watched:{daily14:[['2026-12-30',9],['2026-12-31',2]],
          platforms:[{platform:'YouTube',d7:8},{platform:'Threads',d7:3},{platform:'X',d7:0}]}}}
      }[pathname] || {};
      return route.fulfill({json});
    });
    await page.goto('http://localhost/#oc');
    const card=page.locator('.rebate');
    await page.getByText(/還差 \$514\.71/).waitFor();
    assert.equal(calls.includes('/api/report')||calls.includes('/api/openrouter-quota'),false);
    assert.equal(await page.locator('table').count(),0);
    await page.click('#tiersToggle');
    assert.equal(await card.locator('.tiers span').count(),6);
    assert.match(await card.innerText(),/01\/01 00:00/);
    const width=await card.locator('.track i').evaluate(el=>parseFloat(el.style.width));
    assert(Math.abs(width-14.215)<0.001);
    const chart=await page.locator('#plot').elementHandle();
    async function update(changes,pattern) {
      key={...key,...changes};
      await page.keyboard.press('r');
      await card.getByText(pattern).first().waitFor();
      assert(await chart.evaluate(el=>el.isConnected));
    }
    for (const [actual,sum,next] of [[0,'0',600],[600,'300',1200],[1200,'900',2400],[2400,'2,500',4800],[4800,'5,800',9600],[9600,'15,400',15000],[15000,'35,400',null],[16000,'35,400',null]]) {
      await update({today:{actual}},new RegExp('今日消費 \\$'+actual.toLocaleString('en-US')+'\\.00'));
      assert.equal(await card.locator('.line:first-child b').textContent(),'+'+sum);
      if(next) assert.equal(await card.getByRole('progressbar').getAttribute('aria-valuemax'),String(next));
      else assert.match(await card.innerText(),/已達最高階/);
    }
    await update({partial:true},/部分金鑰/);
    await update({partial:false,stale:true},/更新失敗，暫停試算/);
    await update({stale:false,today:{actual:null}},/缺少實付/);
    assert.equal(await card.locator('.track').count(),0);
    await update({today:{actual:602}},/今日消費 \$602/);
    await page.clock.fastForward(35000);
    await card.getByText(/等待今日用量更新/).waitFor();
    await update({today:{actual:1},fetchedAt:now+35000,checkedAt:now+35000},/還差 \$599/);
    assert.match(await card.innerText(),/01\/02 00:00/);
    await page.click('#creditMore');
    await page.waitForSelector('#krDetail table');
    assert(calls.includes('/api/report')&&calls.includes('/api/openrouter-quota'));
    await page.keyboard.press('d');
    await page.click('#noCache');
    assert.equal(await page.locator('.readout strong').textContent(),'5');
    await page.locator('#plot').press('End');
    assert.equal(await page.locator('.readout strong').textContent(),'4');
    await page.click('#days-1');
    await page.waitForSelector('#view[aria-busy=false] #plot');
    assert.equal(await page.locator('#plot').getAttribute('aria-valuemax'),'3');
    assert.equal(await page.locator('.axis span').first().textContent(),'2026/12/28');
    assert.equal(await page.locator('.readout strong').textContent(),'11');
    await page.click('#withCache');
    assert.equal(await page.locator('.readout strong').textContent(),'18');
    assert.match(await page.locator('.readout span').innerText(),/單日峰值 11/);
    await page.locator('#plot').press('Home');
    assert.equal(await page.locator('.readout time').textContent(),'2026-12-28');
    await page.locator('#plot').press('ArrowRight');
    assert.equal(await page.locator('#plot').getAttribute('aria-valuetext'),'2026-12-29，0 tokens');
    assert.equal(await page.locator('.readout strong').textContent(),'18');
    await page.hover('#days90');
    for(const [delta,days] of [[100,-1],[-100,90],[-100,30],[-100,7],[-100,1],[-100,1],[100,7]]) {
      await page.mouse.wheel(0,delta);
      await page.waitForSelector(`#days${days}[aria-pressed=true]`);
      assert.equal(await page.evaluate(()=>scrollY),0);
    }
    await page.waitForSelector('#view[aria-busy=false] #plot');
    assert.equal(new URL(page.url()).searchParams.get('days'),'7');
    const countOC=()=>calls.filter(x=>x==='/api/ocstats').length;
    const start=countOC();
    await page.evaluate(()=>{
      const seg=document.querySelector('#daysSeg');
      for(let i=0;i<3;i++) seg.dispatchEvent(new WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true}));
    });
    await page.waitForSelector('#days-1[aria-pressed=true]');
    await page.waitForSelector('#view[aria-busy=false] #plot');
    assert.equal(countOC()-start,1,'快速滾動只查最後選定的期間');
    assert.equal(await page.locator('.readout strong').textContent(),'18');
    await page.evaluate(()=>{
      for(const hidden of [true,false,true,false]) {
        Object.defineProperty(document,'hidden',{value:hidden,configurable:true});
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
    await page.waitForSelector('#view[aria-busy=false]');
    assert.equal(countOC()-start,1,'短時間切回視窗沿用剛取得的統計');
    await page.evaluate(()=>{
      document.querySelector('#daysSeg').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true}));
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.fastForward(1000);
    assert.equal(countOC()-start,1,'背景取消尚未送出的查詢');
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{value:false,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForSelector('#view[aria-busy=false][data-days="90"] #plot');
    assert.equal(countOC()-start,2,'返回時補查新期間一次');
    await page.keyboard.press('1');
    await page.click('#mineDiff');
    assert.equal(await page.locator('.hero h2').innerText(),'網路難度');
    await page.keyboard.press('4');
    await page.click('[data-day="2026-12-30"]');
    assert.match(await page.locator('.hero .figure').innerText(),/^9/);
    const center=page.locator('.ring .center');
    assert.equal(await page.locator('.legend button').count(),2);
    const ring=await page.locator('.ring svg').boundingBox();
    const before=calls.length;
    await page.mouse.click(ring.x+ring.width/2+ring.height*.42,ring.y+ring.height/2);
    await page.mouse.move(0,0);
    assert.equal(await page.locator('.legend [aria-pressed=true]').innerText(),'YouTube');
    assert.match(await center.innerText(),/72\.7%/);
    await page.hover('#platform-Threads');
    assert.match(await center.innerText(),/27\.3%/);
    await page.mouse.move(0,0);
    assert.match(await center.innerText(),/YouTube/);
    await page.locator('#platform-YouTube').press('ArrowRight');
    assert.equal(await page.locator(':focus').innerText(),'Threads');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.legend [aria-pressed=true]').innerText(),'Threads');
    await page.keyboard.press('Escape');
    assert.equal(await center.locator('b').innerText(),'11');
    await page.click('#platform-YouTube');
    await page.click('#platform-YouTube');
    assert.equal(await page.locator('.legend [aria-pressed=true]').count(),0);
    assert.equal(await center.locator('b').innerText(),'11');
    assert.equal(calls.length,before);
    await page.keyboard.press('2');
    await page.waitForSelector('#cv-BTC[width]');
    assert.match(await page.locator('.strip').innerText(),/授權過期/);
    await page.click('#symbol-ETH');
    await page.waitForSelector('#cv-ETH[width]');
    await page.click('#symbol-BTC');
    await page.waitForSelector('#cv-BTC[width]');
    assert.equal(calls.filter(x=>x==='/api/candles').length,2);
    await page.click('[data-perf]');
    await page.waitForSelector('.tpage[data-tpage=perf]');
    await page.evaluate(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))});
    const n=calls.length;
    await page.clock.fastForward(90000);
    assert.equal(calls.length,n);
    assert.deepEqual(errors,[]);
    console.log('通過：回饋六階、跨年、資料不全、圖表保留、延後讀取、四頁切換、平台分布互動、走勢快取與背景暫停');
  } finally {await browser.close()}
}
test().catch(error=>{console.error(error);process.exitCode=1});
