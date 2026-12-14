// Run against an offline preview; all market responses below are synthetic test fixtures.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:8012';
const output = process.env.SCREENSHOT_DIR || path.join(process.env.TEMP, 'kenny-technicals-qa');
let priceShift = 0;

function fixture(symbol, years, anchorMode='swing_high', anchorDate='') {
  const bars = [];
  for (let i=0; i<1600; i++) {
    const date = new Date(Date.UTC(2020,8,1+i));
    if ([0,6].includes(date.getUTCDay())) continue;
    const close = 70+i*.065+8*Math.sin(i/51)+3*Math.sin(i/13);
    const open = close+1.2*Math.sin(i/3);
    bars.push({time:date.toISOString().slice(0,10),open,high:Math.max(close,open)+2,low:Math.min(close,open)-2,close,volume:2000000+Math.sin(i)*900000});
  }
  bars.at(-1).close += priceShift;
  bars.at(-1).high += priceShift;
  const count = Math.min(bars.length,years*252);
  const visible = bars.slice(-count);
  const averages = {};
  for (const w of [20,50,200]) {
    averages[w] = visible.flatMap(bar => {
      const index = bars.indexOf(bar);
      return index >= w-1 ? [{time:bar.time,value:bars.slice(index-w+1,index+1).reduce((s,b)=>s+b.close,0)/w}] : [];
    });
  }
  const studies = {bollinger:{},donchian:{},keltner:{},atr:[],momentum:[],squeeze:[]};
  for (const key of ['upper','middle','lower']) {
    studies.bollinger[key] = visible.flatMap(b => {
      const index = bars.indexOf(b), values = bars.slice(index-19,index+1).map(p=>p.close);
      if (index < 19) return [];
      const mean = values.reduce((a,c)=>a+c,0)/20, std = Math.sqrt(values.reduce((s,c)=>s+(c-mean)**2,0)/20);
      return [{time:b.time,value:mean + (key === 'upper' ? 2 : key === 'lower' ? -2 : 0)*std}];
    });
    studies.donchian[key] = visible.flatMap(b => {
      const index = bars.indexOf(b), prior = bars.slice(Math.max(0,index-20),index);
      if (index < 20) return [];
      const high = Math.max(...prior.map(p=>p.high)), low = Math.min(...prior.map(p=>p.low));
      return [{time:b.time,value:key === 'upper' ? high : key === 'lower' ? low : (high+low)/2}];
    });
  }
  for (const key of ['upper','middle','lower']) studies.keltner[key] = studies.bollinger.middle.map(p=>({...p,value:p.value+(key === 'upper' ? 5 : key === 'lower' ? -5 : 0)}));
  studies.atr = visible.map((b,i)=>({time:b.time,value:3+.8*Math.sin(i/20)}));
  studies.momentum = visible.map((b,i)=>({time:b.time,value:2*Math.sin(i/15)}));
  studies.squeeze = visible.map((b,i)=>({time:b.time,on:i%60<20,released:i%60===20}));
  const direction = symbol === 'MSFT' ? 'bearish' : 'bullish';
  const event = {time:visible.at(-5).time,kind:'ma20_50',label:'SMA 20 / 50',direction,held:true,age:4};
  const summary = {symbol,eligible:true,direction,score:symbol === 'MSFT' ? 64 : 78.5,as_of:visible.at(-1).time,
    close:visible.at(-1).close,change_pct:direction === 'bullish' ? 2.34 : -1.54,history_bars:bars.length,
    sma:Object.fromEntries(Object.entries(averages).map(([w,a])=>[w,a.at(-1).value])),trigger:event,signals:[event],
    warnings:['Synthetic browser test fixture; not market data.'],
    breakdown:[['Recent held trigger',25,25,'SMA 20 / 50'],['Trend alignment + slope',10,10,'Price / 20 / 50 / 200'],['Elliott wave context',2,5,'Standard impulse through 3'],
      ['Trigger-day volume',12,15,'1.8x prior 20 sessions'],['63-session strength vs SPY',6.5,10,'6.5 percentage points'],
      ['SPY trend agreement',10,10,'Price / 200 and 50 / 200'],['Peak anchored VWAP',10,10,'Above rising anchor'],
      ['Volatility compression',5,5,'Narrow bands, falling ATR and squeeze on'],['Donchian breakout confirmation',5,5,'Beyond prior range after compression'],
      ['Squeeze release confirmation',0,5,'No release'],['Earnings within 7 days',-10,0,'Scheduled date']]
      .map(([label,points,maximum,detail])=>({label,points,maximum,detail}))};
  const start = anchorMode === 'first_bar' ? bars[0].time : anchorMode === 'custom' && anchorDate ? anchorDate : visible.at(-150).time;
  let pv=0,v=0;
  const points = visible.filter(b=>b.time>=start).map(b=>{pv+=(b.high+b.low+b.close)/3*b.volume;v+=b.volume;return {time:b.time,value:pv/v};});
  const avwap = {anchor:{available:true,mode:anchorMode,date:start,label:anchorMode},method:'Daily HLC3 estimate',
    value:points.at(-1).value,distance_pct:2.5,slope:'rising',state:'Above anchored average',points};
  summary.avwap = {...avwap,points:undefined};
  summary.discovery = {state:'Inside prior range',above_52w:false,above_history:false,high_52w:180};
  const entry = summary.close + (direction === 'bullish' ? 1 : -1);
  const trade_plan = {status:'conditional',direction,entry,stop:entry+(direction === 'bullish' ? -4 : 4),
    target:entry+(direction === 'bullish' ? 8 : -8),risk_per_share:4,risk_pct:2.5,reward_risk:2,
    reasons:[],warnings:['Research plan; no order submitted.'],entry_rule:'Next-session breakout trigger',stop_rule:'Five-session structure plus ATR buffer',target_rule:'2R planning objective'};
  const current_day = {status:'provisional',date:summary.as_of,fetched_at:'2026-10-19T15:00:00Z',trade_at:'2026-10-19T14:59:59Z'};
  summary.provisional = true;
  summary.volatility = {available:true,squeeze:'on',momentum:studies.momentum.at(-1).value,atr:studies.atr.at(-1).value,atr_change5_pct:-4.5,bb_width_pct:5,bb_narrow:true,bb_contracting:true};
  summary.current_day = current_day;
  trade_plan.provisional = true;
  summary.chart_assessment = {version:'chart-v1',available:true,score:summary.score,direction,
    bullish_score:direction === 'bullish' ? summary.score : 12,bearish_score:direction === 'bearish' ? summary.score : 12,breakdown:summary.breakdown};
  if (symbol === 'QQQ') {
    summary.eligible = false;
    summary.score = 0;
    summary.trigger = null;
    summary.signals = [];
    summary.chart_assessment.score = summary.chart_assessment.bullish_score = 35;
    summary.chart_assessment.breakdown = [{label:'Trend alignment + slope',points:20,maximum:20,detail:'Synthetic trend'},
      {label:'Peak anchored VWAP',points:10,maximum:10,detail:'Above anchor'},
      {label:'63-session strength vs SPY',points:5,maximum:10,detail:'Synthetic comparison'}];
    trade_plan.status = 'unavailable';
    delete trade_plan.entry;
    delete trade_plan.entry_rule;
    delete trade_plan.stop_rule;
    delete trade_plan.target_rule;
    trade_plan.reasons = ['No qualifying recent held signal with score at least 50.'];
  }
  if (symbol === 'IPO') {
    summary.history_bars = 100;
    summary.eligible = false;
    summary.chart_assessment = {available:false,score:null,reason:'Chart score needs 220 usable daily bars; 100 available.'};
  }
  const elliott = {available:true,as_of:visible.at(-2).time,direction:'bullish',phase:'Impulse through 3',retracement2_pct:50,extension3:1.6,
    degree:'Standard',sessions:260,evidence:{bullish:2,bearish:0,detail:'Standard wave 3; territory holds.'},
    degrees:[{degree:'Standard',available:true,direction:'bullish',phase:'Impulse through 3',swing_count:27,reason:'Territory holds.'},{degree:'Short',available:false,swing_count:46,reason:'No impulse.'}],
    pivots:[-50,-40,-32,-15].map((index,i)=>({time:visible.at(index).time,confirmed_on:visible.at(index+3).time,price:visible.at(index).close,kind:i%2?'high':'low',label:String(i)}))};
  if (symbol === 'MSFT') { trade_plan.status='wait'; trade_plan.reasons=['Stop distance exceeds 8%.']; }
  summary.readiness = {status:trade_plan.status,reasons:trade_plan.reasons || []};
  return {symbol,years,bars:visible,averages,studies,elliott,events:summary.signals,summary,avwap,trade_plan,current_day,feed:'sip',adjustment:'split',interval:'1D'};
}

(async () => {
  fs.mkdirSync(output,{recursive:true});
  const browser = await chromium.launch({headless:true, ...(process.env.BROWSER_CHANNEL ? {channel:process.env.BROWSER_CHANNEL} : {})});
  const page = await browser.newPage({viewport:{width:1440,height:1050}});
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  // First verify the real server's unconfigured state, without a broker connection.
  await page.goto(`${base}/technicals`);
  await page.waitForFunction(()=>document.querySelector('#scan-status').textContent.includes('configure Alpaca'));
  assert.match(await page.locator('#chart-state').innerText(),/not configured/);
  let delay = false;
  let pendingCalendar;
  let chartFailure = false;
  let alertFailure = false;
  const alertData = {config:{symbols:'',enabled:false,minimum_score:60,direction:'both',mode:'intraday'},
    alerts:[],revision:0,coverage:[],unread:0,last_checked:null,last_error:null,worker_running:true};
  await page.route('**/api/technicals/**',async route => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname;
    let data;
    if (endpoint.includes('/company/')) data = {name:endpoint.endsWith('/AAPL') ? 'Apple Inc.' : 'Synthetic Company'};
    if (endpoint.endsWith('/outcomes')) data = {groups:[{band:'70+',matured:0,missing:0,pending:2,mean_excess:null}],feed:'iex',version:'test',status:'Monitoring',sessions:1,latest:'2026-11-06'};
    if (endpoint.includes('/alerts')) {
      if (alertFailure) return route.fulfill({status:503,json:{detail:'Alert journal unavailable.'}});
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON();
        if (body.revision !== alertData.revision) return route.fulfill({status:409,json:{detail:'Watchlist changed in another window.'}});
        const {revision,...config} = body;
        config.symbols = [...new Set(config.symbols.toUpperCase().split(/[\s,;]+/))].join(' ');
        alertData.config = config;
        alertData.revision++;
      }
      if (endpoint.endsWith('/check') && alertData.config.enabled) {
        alertData.last_checked = '2026-10-19T15:00:00Z';
        if (!alertData.alerts.length) alertData.alerts = ['NVDA','MSFT'].map(symbol => {
          const s = fixture(symbol,1).summary;
          return {id:symbol,symbol,direction:s.direction,action:s.direction === 'bullish' ? 'BUY' : 'SELL',score:Math.max(70,s.score),
            price:s.close,phase:'provisional',trigger:s.trigger,created_at:alertData.last_checked,as_of:s.as_of,
            read:false,status:'Qualifying',warnings:['Synthetic fixture; not market data.'],breakdown:s.breakdown,score_version:'daily-v4-volatility'};
        });
        alertData.coverage = ['NVDA','MSFT'].map(symbol=>({symbol,status:'Qualifying',score:70}));
      }
      if (endpoint.endsWith('/read')) {
        const ids = route.request().postDataJSON().ids;
        alertData.alerts.forEach(alert=>{if(ids.includes(alert.id)) alert.read=true;});
      }
      alertData.unread = alertData.alerts.filter(a=>!a.read).length;
      return route.fulfill({json:alertData});
    }
    if (endpoint.endsWith('/config')) data = {default_symbols:['AAPL','MSFT','NVDA'],history_configured:true,earnings_configured:true,feed:'sip'};
    if (endpoint.endsWith('/scan')) {
      const symbols = route.request().postDataJSON().symbols.split(' ');
      data = {items:symbols.map(s=>fixture(s,1).summary),current_day_count:symbols.length,generated_at:'2026-10-19T15:00:00Z',feed:'sip'};
    }
    if (endpoint.includes('/chart/')) {
      const symbol = endpoint.split('/').at(-1);
      if (symbol === 'ERROR' || chartFailure) return route.fulfill({status:503,json:{detail:'Feed access denied.'}});
      if (delay && symbol === 'AAPL') await new Promise(r=>setTimeout(r,600));
      data = fixture(symbol,Number(url.searchParams.get('years')),url.searchParams.get('anchor') || 'swing_high',url.searchParams.get('anchor_date'));
      if (symbol==='BASE') {
        data.summary.close=170;
        data.bars.slice(-121).forEach((bar,i)=>{
          const close = [170,172,170,168][i%4] - (i<60 ? 20 : 0);
          Object.assign(bar,{close,open:close-.5,low:close-1,high:close+1});
        });
      }
    }
    if (endpoint.includes('/earnings/')) {
      const symbol = endpoint.split('/').at(-1);
      if (symbol==='BASE' && pendingCalendar) await pendingCalendar;
      const chart = fixture(symbol,Number(url.searchParams.get('years')));
      data = {status:'available',message:'Synthetic test dates',events:[
        {symbol,date:chart.bars.at(-120).time,hour:'amc',status:'historical'},
        {symbol,date:chart.bars.at(-55).time,hour:'bmo',status:'historical'},
        {symbol,date:'2025-02-20',hour:'amc',status:'scheduled'},
      ]};
    }
    return route.fulfill({json:data});
  });
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#earnings-state').textContent.includes('3 dates'));
  assert.equal(await page.locator('#evidence-panel').evaluate(e=>e.open),false);
  assert.equal(await page.locator('#study-controls').evaluate(e=>e.open),false);
  await page.locator('#study-controls summary').first().click();
  await page.locator('#evidence-summary').click();
  assert.match(await page.locator('#trade-plan').innerText(),/Stop loss/);
  assert.match(await page.locator('#trade-plan').innerText(),/2R objective/);
  assert.match(await page.locator('#plan-status').innerText(),/conditional/);
  assert.match(await page.locator('#plan-status').innerText(),/provisional/);
  assert.match(await page.locator('#as-of').innerText(),/Today \/ provisional.*Checked/);
  assert.match(await page.locator('#scan-status').innerText(),/3\/3 with today's provisional candle/);
  assert(await page.evaluate(()=>bands.bollinger.upper.data().length > 200 && bands.donchian.upper.data().length > 200));
  assert(await page.evaluate(()=>panels.squeeze.series.data().length > 200 && panels.atr.series.data().length > 200));
  assert(await page.evaluate(()=>panels.squeeze.dots.markers().some(p=>p.color === '#edb85e') && panels.squeeze.dots.markers().some(p=>p.color === '#f47b7d')));
  assert.match(await page.locator('#atr-value').innerText(),/vs 5 sessions ago/);
  assert.match(await page.locator('#score-breakdown').innerText(),/Volatility compression/);
  assert.match(await page.locator('#score-readout').innerText(),/not a grade or win probability/);
  assert.match(await page.locator('#wave-context').innerText(),/bullish impulse through 3/);
  assert.match(await page.locator('#wave-context').innerText(),/Bullish \+2 \/ Bearish \+0/);
  await page.locator('#wave-details summary').click();
  assert.match(await page.locator('#wave-evidence').innerText(),/Short: 46 pivots/);
  await page.locator('#wave-details summary').click();
  assert.equal(await page.evaluate(()=>waveSeries.markers().length),4);
  await page.locator('#show-wave').uncheck();
  assert.equal(await page.locator('#wave-details').isVisible(),false);
  assert.match(await page.locator('#score-breakdown').innerText(),/Elliott wave context/);
  assert.equal(await page.evaluate(()=>waveSeries.data().length),0);
  await page.locator('#show-wave').check();
  for (const name of ['squeeze','atr']) {
    const colored = await page.locator(`#${name}-chart canvas`).first().evaluate(canvas=>{
      const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let n=0;for(let i=0;i<data.length;i+=4)if(Math.max(data[i],data[i+1],data[i+2])-Math.min(data[i],data[i+1],data[i+2])>60)n++;
      return n;
    });
    assert(colored>100,`${name} panel should render colored indicator pixels, got ${colored}`);
  }
  for (const name of ['bollinger','donchian','keltner']) {
    await page.locator(`#show-${name}`).uncheck();
    assert.equal(await page.evaluate(n=>bands[n].upper.options().visible,name),false);
    await page.locator(`#show-${name}`).check();
    assert.equal(await page.evaluate(n=>bands[n].upper.options().visible,name),true);
  }
  await page.locator('#show-keltner').uncheck();
  for (const name of ['squeeze','atr']) {
    await page.locator(`#show-${name}`).uncheck();
    assert.equal(await page.locator(`#${name}-panel`).isVisible(),false);
    await page.locator(`#show-${name}`).check();
    assert.equal(await page.locator(`#${name}-panel`).isVisible(),true);
  }
  await page.evaluate(()=>panels.squeeze.chart.timeScale().setVisibleLogicalRange({from:180,to:240}));
  await page.waitForFunction(()=>chart.timeScale().getVisibleLogicalRange().from === 180 && panels.atr.chart.timeScale().getVisibleLogicalRange().from === 180);
  await page.evaluate(()=>fitChart());
  await page.locator('#daily-chart').scrollIntoViewIfNeeded();
  const priceCanvas = await page.locator('#daily-chart canvas').first().boundingBox();
  await page.mouse.move(priceCanvas.x + priceCanvas.width*.5, priceCanvas.y + priceCanvas.height*.3);
  await page.waitForFunction(()=>document.querySelector('#atr-hover').textContent.length > 0 && document.querySelector('#squeeze-hover').textContent.length > 0);
  await page.mouse.move(0,0);
  await page.locator('#symbol-input').fill('QQQ');
  await page.locator('#symbol-input').press('Enter');
  await page.waitForFunction(()=>state.chartData?.symbol === 'QQQ');
  assert.equal(await page.locator('#total-score').innerText(),'35.0 / 100');
  assert.match(await page.locator('#quick-context').innerText(),/Chart 35.0.*bullish/);
  assert.match(await page.locator('#score-context').innerText(),/Bullish 35.0 \/ Bearish 12.0/);
  assert.match(await page.locator('#score-context').innerText(),/No recent qualifying breakout/);
  assert.match(await page.locator('#plan-status').innerText(),/unavailable/);
  assert.equal(await page.locator('.rank-row').count(),3);
  assert.match(await page.locator('[data-symbol="MSFT"]').innerText(), /Stop distance exceeds 8%/);
  await page.locator('#open-outcomes').click();
  await page.waitForFunction(()=>document.querySelector('#outcome-status').textContent.includes('No mature outcomes'));
  assert.match(await page.locator('#outcome-bands').innerText(), /70\+/);
  await page.locator('#close-outcomes').click();
  assert.deepEqual(await page.evaluate(()=>state.universe),['AAPL','MSFT','NVDA']);
  await page.screenshot({path:path.join(output,'daily-any-chart.png'),fullPage:true});
  await page.locator('#symbol-input').fill('IPO');
  await page.locator('#symbol-input').press('Enter');
  await page.waitForFunction(()=>state.chartData?.symbol === 'IPO');
  assert.equal(await page.locator('#total-score').innerText(),'Unavailable');
  assert.match(await page.locator('#score-context').innerText(),/220 usable daily bars; 100 available/);
  assert.equal(await page.locator('#score-breakdown').innerText(),'');
  await page.getByRole('button',{name:'Review AAPL',exact:true}).click();
  await page.waitForFunction(()=>state.chartData?.symbol === 'AAPL' && document.querySelector('#earnings-state').textContent.includes('3 dates'));
  assert.equal(await page.locator('.rank-row').count(),3);
  assert.equal(await page.locator('#chart-state').isVisible(),false);
  assert(await page.evaluate(() => chart.timeScale().timeToCoordinate('2025-02-20') > chart.timeScale().timeToCoordinate('2025-01-17')),'Future earnings must be after the last real candle');
  const coloredPixels = await page.locator('#daily-chart canvas').first().evaluate(canvas=>{
    const ctx=canvas.getContext('2d'), data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    let count=0; for(let i=0;i<data.length;i+=4) if(Math.max(data[i],data[i+1],data[i+2])-Math.min(data[i],data[i+1],data[i+2])>60) count++;
    return count;
  });
  assert(coloredPixels>1000,`Expected nonblank colored candles/averages, got ${coloredPixels}`);
  await page.screenshot({path:path.join(output,'daily-desktop.png'),fullPage:true});
  assert(await page.evaluate(()=>avwapSeries.data().length > 0),'AVWAP line must contain data');
  await page.locator('#show-avwap').uncheck();
  assert.equal(await page.evaluate(()=>avwapSeries.options().visible),false);
  await page.locator('#show-avwap').check();
  await page.locator('#anchor-mode').selectOption('first_bar');
  await page.waitForFunction(()=>state.chartData?.avwap?.anchor.mode === 'first_bar');
  const firstAnchor = await page.evaluate(()=>state.chartData.avwap.anchor.date);
  assert.match(await page.locator('#anchor-scope').innerText(),/not a verified IPO date/);
  await page.reload();
  await page.waitForFunction(()=>state.chartData?.symbol==='AAPL' && state.chartData?.avwap?.anchor.mode === 'first_bar');
  await page.locator('#study-controls summary').first().click();
  await page.locator('#evidence-summary').click();
  assert.equal(await page.evaluate(()=>state.chartData.avwap.anchor.date),firstAnchor);
  await page.getByRole('button',{name:'Review MSFT',exact:true}).click();
  await page.waitForFunction(()=>state.chartData?.symbol==='MSFT');
  assert.equal(await page.locator('#anchor-mode').inputValue(),'swing_high');
  await page.getByRole('button',{name:'Review AAPL',exact:true}).click();
  await page.waitForFunction(()=>state.chartData?.symbol==='AAPL' && state.chartData.avwap.anchor.mode === 'first_bar');
  await page.locator('#anchor-mode').selectOption('ytd');
  await page.waitForFunction(()=>state.chartData?.avwap?.anchor.mode === 'ytd');
  await page.locator('#anchor-mode').selectOption('custom');
  await page.waitForFunction(()=>state.chartData?.avwap?.anchor.mode === 'custom');
  assert.equal(await page.locator('#anchor-date').isVisible(),true);
  await page.locator('#anchor-mode').selectOption('swing_high');
  await page.waitForFunction(()=>state.chartData?.avwap?.anchor.mode === 'swing_high');
  await page.getByRole('button',{name:'Daily review',exact:true}).click();
  await page.waitForFunction(()=>state.reviewActive && state.chartData?.symbol === 'AAPL');
  await page.screenshot({path:path.join(output,'review-desktop.png'),fullPage:true});
  await page.keyboard.press('s');
  await page.waitForFunction(()=>state.chartData?.symbol === 'NVDA');
  assert.equal(await page.evaluate(()=>state.review.decisions.AAPL),'saved');
  await page.waitForFunction(()=>document.querySelector('#earnings-state').textContent.includes('3 dates'));
  await page.evaluate(()=>chart.timeScale().setVisibleLogicalRange({from:180,to:240}));
  await page.waitForFunction(()=>chart.timeScale().getVisibleLogicalRange().from === 180);
  const range = await page.evaluate(()=>chart.timeScale().getVisibleLogicalRange());
  const oldClose = await page.evaluate(()=>state.chartData.summary.close);
  priceShift = 1;
  await page.evaluate(()=>refreshDaily());
  assert.equal(await page.evaluate(()=>state.chartData.summary.close),oldClose+1);
  assert.equal(await page.evaluate(()=>candles.data().at(-1).close),oldClose+1);
  assert.equal(await page.evaluate(()=>state.symbol),'NVDA');
  assert.equal(await page.evaluate(()=>state.reviewActive && state.review.decisions.AAPL === 'saved'),true);
  assert.deepEqual(await page.evaluate(()=>chart.timeScale().getVisibleLogicalRange()),range);
  assert.deepEqual(await page.evaluate(()=>panels.atr.chart.timeScale().getVisibleLogicalRange()),range);
  assert.deepEqual(await page.evaluate(()=>panels.squeeze.chart.timeScale().getVisibleLogicalRange()),range);
  chartFailure = true;
  await page.evaluate(()=>refreshDaily());
  assert.match(await page.locator('#as-of').innerText(),/Refresh failed/);
  assert.match(await page.locator('#plan-status').innerText(),/Unavailable/);
  assert.equal(await page.evaluate(()=>planLines.length),0);
  chartFailure = false;
  priceShift = 2;
  await page.locator('#rescan').click();
  await page.waitForFunction(value=>state.chartData.summary.close === value,oldClose+2);
  assert.match(await page.locator('#as-of').innerText(),/Today \/ provisional/);
  assert.equal(await page.evaluate(()=>state.reviewActive),true);
  await page.evaluate(()=>fitChart());
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(()=>state.chartData?.symbol === 'AAPL');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(()=>state.chartData?.symbol === 'NVDA');
  await page.locator('#symbol-input').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(()=>state.symbol),'NVDA');
  await page.locator('#chart-symbol').click();
  await page.keyboard.press('x');
  await page.waitForFunction(()=>state.chartData?.symbol === 'MSFT');
  await page.getByRole('button',{name:'Reviewed and next',exact:true}).click();
  assert.match(await page.locator('#review-progress').innerText(),/Review complete/);
  await page.getByRole('button',{name:'Exit review',exact:true}).click();
  await page.getByRole('button',{name:'Saved picks',exact:true}).click();
  assert.equal(await page.locator('.rank-row').count(),1);
  await page.getByRole('button',{name:'Saved picks',exact:true}).click();
  await page.getByRole('button',{name:'Bearish',exact:true}).click();
  assert.equal(await page.locator('.rank-row').count(),1);
  await page.getByRole('button',{name:'Review MSFT',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#chart-symbol').textContent==='MSFT' && document.querySelector('#chart-state').hidden);
  await page.getByRole('button',{name:'5Y',exact:true}).click();
  await page.waitForFunction(count=>document.querySelector('#feed-label').textContent.includes(`${count} daily candles`),fixture('MSFT',5).bars.length);
  await page.locator('[data-average="20"]').uncheck();
  await page.locator('#show-earnings').uncheck();
  await page.locator('#show-events').uncheck();
  await page.getByRole('button',{name:'Fit chart',exact:true}).click();
  await page.screenshot({path:path.join(output,'daily-five-years.png'),fullPage:true});
  await page.getByRole('button',{name:'All',exact:true}).click();
  await page.locator('#min-score').fill('70');
  await page.locator('#min-score').dispatchEvent('change');
  assert.equal(await page.locator('.rank-row').count(),2);
  await page.locator('#min-score').fill('0');
  await page.locator('#min-score').dispatchEvent('change');
  delay = true;
  await page.evaluate(()=>chartCache.clear());
  await page.getByRole('button',{name:'Review AAPL',exact:true}).click();
  await page.getByRole('button',{name:'Review NVDA',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#chart-symbol').textContent==='NVDA' && document.querySelector('#chart-state').hidden);
  await page.waitForTimeout(800);
  assert.equal(await page.locator('#chart-symbol').innerText(),'NVDA');
  await page.locator('#symbol-input').fill('ERROR');
  await page.locator('#symbol-input').press('Enter');
  await page.waitForFunction(()=>document.querySelector('#chart-state').textContent==='Feed access denied.');
  assert.equal(await page.locator('#last-price').innerText(),'');
  await page.getByRole('button',{name:'Review NVDA',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#chart-state').hidden);
  await page.locator('[data-average="20"]').check();
  await page.locator('#show-earnings').check();
  await page.locator('#show-events').check();
  for (const width of [390,320]) {
    await page.setViewportSize({width,height:844});
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true,`Horizontal overflow at ${width}`);
    assert(await page.evaluate(()=>Math.abs(chart.timeScale().timeToCoordinate(state.chartData.bars.at(-10).time)-panels.atr.chart.timeScale().timeToCoordinate(state.chartData.bars.at(-10).time)) <= 1),'Indicator dates must align with candles');
    const visibleStart = await page.evaluate(()=>chart.timeScale().getVisibleRange().from);
    assert((typeof visibleStart === 'string' ? Number(visibleStart.slice(0,4)) : visibleStart.year) <= 2020,`Five-year view was clipped after resize at ${width}: ${JSON.stringify(visibleStart)}`);
    await page.screenshot({path:path.join(output,`daily-mobile-${width}.png`),fullPage:true});
  }
  await page.getByRole('button',{name:'Daily review',exact:true}).click();
  await page.waitForFunction(()=>state.chartData && state.reviewActive);
  await page.screenshot({path:path.join(output,'review-mobile.png'),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await page.getByRole('button',{name:'Exit review',exact:true}).click();
  await page.getByRole('button',{name:'Edit scan universe',exact:true}).click();
  await page.locator('#universe-input').fill('NVDA, AMD');
  await page.getByRole('button',{name:'Apply & scan',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#universe-count').textContent==='2 symbols');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#universe-count').textContent==='2 symbols');
  assert.equal(await page.locator('[data-years="5"]').getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>Boolean(state.savedPicks.AAPL)),true);
  await page.setViewportSize({width:1440,height:1050});
  await page.locator('#open-alerts').click();
  await page.waitForFunction(()=>!document.querySelector('#alerts-fields').disabled);
  await page.locator('#alert-use-universe').click();
  assert.equal(await page.locator('#alert-symbols').inputValue(),'NVDA, AMD');
  await page.locator('#alert-symbols').fill('NVDA, msft');
  await page.locator('#alert-minimum').fill('65');
  await page.locator('#alert-enabled').check();
  await page.locator('#save-alerts').click();
  await page.waitForFunction(()=>document.querySelectorAll('.technical-alert').length===2);
  assert.equal(alertData.config.symbols,'NVDA MSFT');
  assert.equal(alertData.config.minimum_score,65);
  assert.equal(await page.locator('#alert-count').innerText(),'2');
  assert.match(await page.locator('#alert-feed').innerText(),/Bullish setup/);
  assert.match(await page.locator('#alert-feed').innerText(),/Bearish setup/);
  assert.match(await page.locator('#alert-detail-status').innerText(),/Server checks every 60s/);
  await page.screenshot({path:path.join(output,'alerts-desktop.png')});
  for (const width of [390,320]) {
    await page.setViewportSize({width,height:844});
    assert(await page.locator('#alerts-dialog').evaluate(e=>e.scrollWidth<=e.clientWidth),`Alert dialog overflow at ${width}`);
    await page.screenshot({path:path.join(output,`alerts-mobile-${width}.png`)});
  }
  await page.getByRole('button',{name:'Open MSFT alert chart',exact:true}).click();
  await page.waitForFunction(()=>state.chartData?.symbol==='MSFT');
  await page.waitForFunction(()=>document.querySelector('#alert-count').textContent==='1');
  assert.equal(await page.locator('#alerts-dialog').evaluate(e=>e.open),false);
  await page.reload();
  await page.locator('#open-alerts').click();
  await page.waitForFunction(()=>!document.querySelector('#alerts-fields').disabled);
  assert.equal(await page.locator('#alert-symbols').inputValue(),'NVDA MSFT');
  assert.equal(await page.locator('#alert-minimum').inputValue(),'65');
  await page.locator('#read-alerts').click();
  await page.waitForFunction(()=>document.querySelector('#alert-count').textContent==='0');
  await page.locator('#alert-enabled').uncheck();
  await page.locator('#save-alerts').click();
  await page.waitForFunction(()=>document.querySelector('#alert-monitor-status').textContent==='Monitoring paused');
  await page.locator('#close-alerts').click();
  alertFailure = true;
  await page.locator('#open-alerts').click();
  await page.waitForFunction(()=>document.querySelector('#alert-error').textContent.includes('journal unavailable'));
  assert(await page.locator('#alert-symbols').isDisabled());
  await page.locator('#close-alerts').click();
  const members = Array.from({length:503},(_,i)=>`Z${String.fromCharCode(65+Math.floor(i/26),65+i%26)}`);
  const batches = [], baseline = fixture('AAPL',1).summary;
  await page.route('**/api/technicals/universes/*',route=>route.fulfill({json:{name:'Test index',as_of:'2026-11-06',symbols:members.slice(0,route.request().url().endsWith('sp500')?503:101)}}));
  await page.route('**/api/technicals/scan',route=>{
    const batch = route.request().postDataJSON().symbols.split(' '); batches.push(batch);
    if(batch[0]===members[50]) return route.fulfill({status:503,json:{detail:'Batch unavailable'}});
    return route.fulfill({json:{items:batch.map(symbol=>({...baseline,symbol,chart_assessment:{available:symbol!==members[0]}})),feed:'iex',current_day_count:0,generated_at:new Date().toISOString()}});
  });
  await page.locator('#universe-select').selectOption('sp500');
  await page.waitForFunction(()=>document.querySelector('#scan-status').textContent.includes('503 requested · 477 scored · 1 insufficient history · 25 failed'));
  assert.deepEqual(batches.flat(),members);
  assert(batches.every(b=>b.length<=25));
  await page.locator('#universe-select').selectOption('nasdaq100');
  await page.waitForFunction(()=>document.querySelector('#scan-status').textContent.includes('101 requested · 75 scored'));
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#scan-status').textContent.includes('101 requested'));
  assert.equal(await page.locator('#universe-select').inputValue(),'nasdaq100');
  let watchFailure = false, watchDelay = false, extraExit = false;
  await page.route('**/api/technicals/scan', async route => {
    const tickers = route.request().postDataJSON().symbols.split(' ');
    if (tickers.some(s=>s.startsWith('Z'))) return route.fallback();
    if (watchDelay) await new Promise(resolve=>setTimeout(resolve,700));
    if (watchFailure) return route.fulfill({status:503,json:{detail:'Watchlist feed unavailable.'}});
    const items = tickers.map(s=>fixture(s,1).summary);
    const stamp = new Date().toISOString();
    for (const item of items) {
      Object.assign(item.current_day,{fetched_at:stamp,trade_at:stamp});
      if (extraExit && item.symbol==='MSFT') item.close=0.75;
    }
    items.forEach(item=>{ if(item.symbol === 'NVDA') item.direction='bearish'; });
    items.forEach(item=>{ if(item.symbol==='QQQ') Object.assign(item,{eligible:true,score:29,trigger:{label:'Price / 200'},readiness:{status:'unavailable',reasons:['No qualifying recent held signal with score at least 50.']}}); });
    return route.fulfill({json:{items,session:'regular'}});
  });
  await page.evaluate(()=>localStorage.setItem('kenny.daily.pinned.v1',JSON.stringify(['AAPL'])));
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('[data-pinned-symbol="AAPL"]')?.textContent.includes('Review entry'));
  await page.locator('#edit-watchlist').click();
  await page.locator('#watchlist-input').fill('BAD1');
  await page.locator('#watchlist-form button[type="submit"]').click();
  assert.match(await page.locator('#watchlist-error').innerText(),/valid tickers/);
  await page.locator('#watchlist-input').fill('aapl, msft, NVDA, QQQ, IPO, aapl');
  await page.locator('[data-owned="NVDA"]').check();
  await page.locator('[data-stop="NVDA"]').fill('10000');
  watchDelay = true;
  await page.locator('#watchlist-form button[type="submit"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-pinned-symbol="AAPL"]')?.textContent.includes('Loading'));
  await page.waitForFunction(()=>document.querySelector('[data-pinned-symbol="AAPL"]')?.textContent.includes('Review entry'));
  watchDelay = false;
  assert.equal(await page.locator('.pinned-ticker').count(),5);
  assert.match(await page.locator('[data-pinned-symbol="MSFT"]').innerText(),/Wait[\s\S]*Stop distance exceeds/i);
  assert.match(await page.locator('#pins-owned [data-pinned-symbol="NVDA"]').innerText(),/Stop breached/i);
  assert.equal(await page.locator('#pins-watching button').count(),4);
  assert.match(await page.locator('#watchlist-exit').innerText(),/NVDA · STOP BREACHED.*10,000.00/);
  assert.equal(await page.locator('.pinned-ticker.signal-bearish').count(),1);
  assert.equal(await page.locator('.pinned-ticker.signal-bullish').count(),1);
  assert.equal(await page.locator('.pinned-ticker.signal-hold').count(),2);
  assert.equal(await page.locator('.pinned-ticker.signal-muted').count(),1);
  assert.match(await page.locator('#watchlist-counts').innerText(),/1 exit review[\s\S]*2 caution[\s\S]*1 constructive[\s\S]*1 unknown/);
  const tileColors = await page.locator('.pinned-ticker').evaluateAll(es=>es.map(e=>getComputedStyle(e).backgroundColor));
  assert.equal(new Set(tileColors).size,4,'All four states must have distinct whole-tile backgrounds');
  assert.match(await page.locator('[data-pinned-symbol="QQQ"]').innerText(),/Wait[\s\S]*29.0[\s\S]*at least 50/i);
  assert.match(await page.locator('[data-pinned-symbol="QQQ"]').innerText(),/Loaded/);
  assert.match(await page.locator('[data-pinned-symbol="IPO"]').innerText(),/More history[\s\S]*100 \/ 220 daily bars/i);
  await page.locator('#watchlist-view').selectOption('issues');
  assert.equal(await page.locator('.pinned-ticker').count(),1);
  await page.locator('#toggle-watchlist').click();
  assert.equal(await page.locator('#pinned-tickers').isVisible(),false);
  assert.equal(await page.locator('#watchlist-exit').isVisible(),true);
  await page.locator('#watchlist-exit').click();
  assert.equal(await page.locator('#pins-owned').isVisible(),true);
  assert.equal(await page.locator('#watchlist-view').inputValue(),'exits');
  assert.equal(await page.locator('#pins-owned .signal-bearish').count(),1);
  assert.equal(await page.locator('#pins-watching').count(),0);
  await page.locator('#watchlist-view').selectOption('review');
  assert.equal(await page.locator('.pinned-ticker').count(),2);
  await page.locator('#watchlist-view').selectOption('all');
  await page.locator('[data-pinned-symbol="QQQ"]').click();
  await page.waitForFunction(()=>state.chartData?.symbol==='QQQ');
  assert.equal(await page.locator('#universe-select').inputValue(),'nasdaq100');
  await page.locator('#pin-current').click();
  assert.equal(await page.locator('.pinned-ticker').count(),5);
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('[data-pinned-symbol="AAPL"]')?.textContent.includes('Review entry'));
  assert.match(await page.locator('#pins-owned [data-pinned-symbol="NVDA"]').innerText(),/Stop breached/i);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('kenny.daily.pinned.v2')).stops.NVDA),10000);
  const testGroups=['Semiconductors','Nuclear power','Gold miners','Crypto equities','Regional banks','Financials','Health care'].map((name,i)=>{
    const side=i<3?1:i===6?0:-1;
    return {name,side,stage:i===6?'Mixed':i%2?'Building':'Confirmed',previous:i%2?0:side,count:6,total:6,missing:[],
      delta:50*side,excess:side*2.5,absolute:side*3.5,high:2,breadth:side>0?[1,2,4,3,4,4]:[5,4,4,3,1,2],
      members:(i===0?['NVDA','AMD','MU','QCOM','INTC','AMAT']:['AAPL','MSFT','GOOG','META','AMZN','IBM']).map(symbol=>
        ({symbol,ret:side*3.5,excess:side*2.5,volume:1.75,above:side>0,breakout:side,context:['AVWAP loss (5D)']}))};
  });
  const studies=[1,-1].flatMap(side=>[1,5,20].map(horizon=>({side,horizon,n:5,median:1.4,wins:3,misses:2,controls:5,
    control:0.2,eligible:4,breaks:2,lead:1,adverse:-1,reversals:3,pending:1,missing:0})));
  await page.route('**/api/technicals/radar',route=>route.fulfill({json:{groups:testGroups,feed:'iex',as_of:'2026-12-11',
    since:'2026-06-12',captured:2,storage:true,replay:studies,forward:studies.map(r=>({...r,n:0}))}}));
  await page.route('**/api/technicals/positioning/stocks',route=>route.fulfill({json:{as_of:'2026-11-30',total:2,
    items:['NVDA','AAPL'].map((symbol,i)=>({symbol,delta:i?-7:8,cover:2.4,shares:135662234,date:'2026-11-30'}))}}));
  await page.route('**/api/technicals/positioning/crypto',route=>route.fulfill({json:{as_of:'2026-12-11T13:00:00Z',
    assets:['BTC','ETH'].map(coin=>({coin,windows:[4,24].map(hours=>({hours,label:'Bearish pressure',spot:-1.25,oi:5.525,funding:-0.0003,liquidations:3.2,basis:-0.01}))}))}}));
  await page.locator('#open-radar').click();
  await page.waitForSelector('.radar-group');
  assert.equal(await page.locator('.radar-group').count(),6);
  assert.match(await page.locator('#radar-exit').innerText(),/NVDA/);
  assert.match(await page.locator('.radar-group').first().innerText(),/Own: NVDA/);
  await page.locator('#radar-all').check();
  assert.equal(await page.locator('.radar-group').count(),7);
  await page.locator('#radar-all').uncheck();
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:844});
    for (const [tab,wait] of [['groups','.radar-group'],['stocks','#radar-stocks'],['crypto','.crypto-grid'],['study','#radar-horizon']]) {
      await page.locator('[data-radar="'+tab+'"]').click();
      await page.waitForSelector(wait);
      assert(await page.locator('#radar-dialog').evaluate(e=>e.scrollWidth<=e.clientWidth),'Radar overflow '+tab+' '+width);
      await page.screenshot({path:path.join(output,'radar-'+tab+'-'+width+'.png')});
      if(tab==='stocks'){
        await page.locator('#short-order').selectOption('owned');
        assert.equal(await page.locator('#radar-stocks button').count(),1);
        await page.locator('#short-order').selectOption('up');
      }
      if(tab==='study'){
        await page.locator('#radar-sample').selectOption('forward');
        assert.match(await page.locator('#radar-body').innerText(),/No mature/);
        await page.locator('#radar-sample').selectOption('replay');
      }
    }
  }
  await page.locator('[data-radar="groups"]').click();
  await page.locator('.radar-group summary').first().click();
  assert(await page.locator('#radar-dialog').evaluate(e=>e.scrollWidth<=e.clientWidth));
  await page.screenshot({path:path.join(output,'radar-detail-320.png')});
  await page.locator('[data-chart="AMD"]').first().click();
  await page.waitForFunction(()=>state.chartData?.symbol==='AMD');
  await page.locator('#open-radar').click();
  await page.locator('#radar-exit').click();
  assert.equal(await page.locator('#watchlist-view').inputValue(),'exits');
  await page.locator('#watchlist-view').selectOption('all');
  assert(await page.locator('.pinned-score>b').first().evaluate(e=>parseFloat(getComputedStyle(e).fontSize)>=26));
  for(const width of [1440,390,320]) {
    await page.setViewportSize({width,height:844});
    await page.waitForFunction(()=>document.documentElement.scrollWidth <= innerWidth);
    await page.evaluate(()=>window.scrollTo(0,600));
    const bounds = await page.locator('.pinned-watchlist').boundingBox();
    assert(Math.abs(bounds.y)<1,'Watchlist should remain pinned while scrolling');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),'No viewport overflow');
    await page.screenshot({path:path.join(output,`watchlist-${width}.png`)});
  }
  watchFailure = true;
  await page.locator('#refresh-watchlist').click();
  await page.waitForFunction(()=>document.querySelector('#watchlist-status').textContent.includes('feed unavailable'));
  assert.match(await page.locator('#pinned-tickers').innerText(),/Data error/i);
  assert(!/Review entry|Review exit|Stop breached/i.test(await page.locator('#pinned-tickers').innerText()),'Failed refresh must clear prior actionable labels');
  assert.equal(await page.locator('.pinned-ticker.signal-muted').count(),5);
  assert.equal(await page.locator('#watchlist-exit').isVisible(),false);
  watchFailure = false;
  await page.locator('#refresh-watchlist').click();
  await page.waitForFunction(()=>document.querySelector('[data-pinned-symbol="AAPL"]')?.textContent.includes('Review entry'));
  await page.locator('#edit-watchlist').click();
  assert.equal(await page.locator('[data-stop="NVDA"]').inputValue(),'10000');
  await page.locator('[data-owned="MSFT"]').check();
  await page.locator('[data-stop="MSFT"]').fill('1');
  extraExit = true;
  await page.locator('#watchlist-form button[type="submit"]').click();
  await page.waitForFunction(()=>document.querySelector('#watchlist-exit').textContent.includes('+1 more'));
  await page.locator('#watchlist-exit').click();
  assert.equal(await page.locator('#pins-owned button').count(),2);
  await page.locator('#watchlist-view').selectOption('all');
  extraExit = false;
  await page.locator('#edit-watchlist').click();
  await page.locator('[data-owned="MSFT"]').uncheck();
  await page.locator('[data-stop="NVDA"]').fill('1');
  await page.locator('#watchlist-form button[type="submit"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-pinned-symbol="NVDA"]')?.textContent.includes('Caution'));
  assert.equal(await page.locator('.pinned-ticker.signal-bearish').count(),0);
  await page.locator('#edit-watchlist').click();
  await page.locator('[data-owned="NVDA"]').uncheck();
  assert.equal(await page.locator('[data-stop="NVDA"]').isVisible(),false);
  await page.locator('#watchlist-form button[type="submit"]').click();
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('kenny.daily.pinned.v2')).stops),{});
  assert.equal(await page.locator('#pins-owned').count(),0);
  assert.equal(await page.locator('#pins-watching button').count(),5);
  await page.locator('#edit-watchlist').click();
  await page.locator('#watchlist-input').fill('');
  await page.locator('#watchlist-form button[type="submit"]').click();
  await page.reload();
  assert.equal(await page.locator('.pinned-ticker').count(),0);
  await page.setViewportSize({width:1440,height:1050});
  await page.locator('#symbol-input').fill('AAPL');
  await page.locator('#symbol-input').press('Enter');
  await page.waitForFunction(()=>state.chartData?.symbol==='AAPL' && document.querySelector('#company-name').textContent==='Apple Inc.');
  await page.locator('#symbol-form').scrollIntoViewIfNeeded();
  assert.equal(await page.locator('#evidence-panel').evaluate(e=>e.open),false);
  const toolbarY = (await page.locator('.chart-toolbar').boundingBox()).y;
  const chartY = (await page.locator('.chart-stage').boundingBox()).y;
  assert(chartY-toolbarY < 320,'Chart should follow compact controls, not paragraphs of evidence');
  const dailyCount = await page.evaluate(()=>candles.data().length);
  await page.locator('[data-interval="1W"]').click();
  assert(await page.evaluate(()=>candles.data().length > 10 && candles.data().length < state.chartData.bars.length/3));
  assert.match(await page.locator('#interval-context').innerText(),/Daily-based studies/);
  await page.reload();
  await page.waitForFunction(()=>state.chartData?.symbol==='AAPL' && state.interval==='1W');
  await page.locator('[data-interval="1D"]').click();
  assert.equal(await page.evaluate(()=>candles.data().length),dailyCount);
  await page.locator('#fullscreen-chart').click();
  await page.waitForFunction(()=>Boolean(document.fullscreenElement));
  assert(await page.locator('#company-name').isVisible());
  await page.locator('#fullscreen-chart').click();
  await page.waitForFunction(()=>!document.fullscreenElement);
  const fullSpan = await page.evaluate(()=>{
    chart.timeScale().fitContent();
    return new Promise(resolve=>requestAnimationFrame(()=>resolve(Math.abs(candles.coordinateToPrice(10)-candles.coordinateToPrice(250)))));
  });
  const zoomSpan = await page.evaluate(()=>{
    const n=displayData.bars.length;
    chart.timeScale().setVisibleLogicalRange({from:n-30,to:n-1});
    return new Promise(resolve=>requestAnimationFrame(()=>resolve(Math.abs(candles.coordinateToPrice(10)-candles.coordinateToPrice(250)))));
  });
  assert(zoomSpan < fullSpan*.7,`Visible candles should tighten Y scale: ${fullSpan} -> ${zoomSpan}`);
  await page.locator('#add-level').click();
  await page.locator('#daily-chart').click({position:{x:200,y:170}});
  await page.waitForFunction(()=>document.querySelector('#levels-dialog').open);
  assert(Number(await page.locator('#level-price').inputValue())>0);
  assert.match(await page.locator('#level-date').inputValue(),/^\d{4}-\d{2}-\d{2}$/);
  await page.locator('#level-date').fill('2025-01-02');
  await page.locator('#level-note').fill('Support from November base');
  await page.locator('#save-level').click();
  const originalLevel = await page.evaluate(()=>JSON.parse(localStorage.getItem('kenny.daily.levels.v1.AAPL'))[0]);
  assert(originalLevel.created && originalLevel.note==='Support from November base');
  await page.locator('#manage-levels').click();
  assert.match(await page.locator('#level-list').innerText(),/Created/);
  await page.locator('[data-edit-level]').click();
  await page.locator('#level-note').fill('Support retested');
  await page.locator('#save-level').click();
  await page.reload();
  await page.waitForFunction(()=>state.chartData?.symbol==='AAPL');
  const restoredLevel = await page.evaluate(()=>JSON.parse(localStorage.getItem('kenny.daily.levels.v1.AAPL'))[0]);
  assert.equal(restoredLevel.created,originalLevel.created);
  assert.equal(restoredLevel.date,'2025-01-02');
  assert.equal(restoredLevel.note,'Support retested');
  assert(restoredLevel.updated);
  await page.locator('#evidence-summary').click();
  assert.match(await page.locator('#score-breakdown').innerText(),/Missing/);
  await page.locator('#evidence-summary').click();
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:1000});
    await page.locator('#symbol-form').scrollIntoViewIfNeeded();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({path:path.join(output,`chart-workspace-${width}.png`)});
  }
  await page.locator('#symbol-input').fill('MSFT');
  await page.locator('#symbol-input').press('Enter');
  await page.waitForFunction(()=>state.chartData?.symbol==='MSFT');
  await page.locator('#manage-levels').click();
  assert.match(await page.locator('#level-list').innerText(),/No saved lines/);
  await page.locator('#close-levels').click();
  await page.locator('#symbol-input').fill('AAPL');
  await page.locator('#symbol-input').press('Enter');
  await page.waitForFunction(()=>state.chartData?.symbol==='AAPL');
  await page.locator('#manage-levels').click();
  await page.locator('[data-delete-level]').click();
  assert.match(await page.locator('#level-list').innerText(),/No saved lines/);
  await page.locator('#close-levels').click();
  await page.setViewportSize({width:1440,height:1000});
  let releaseCalendar;
  pendingCalendar = new Promise(resolve=>{releaseCalendar=resolve;});
  await page.locator('#symbol-input').fill('BASE');
  await page.locator('#symbol-input').press('Enter');
  await page.waitForFunction(()=>state.chartData?.symbol==='BASE');
  assert.match(await page.locator('#range-status').innerText(),/In range.*60 sessions/);
  assert.match(await page.locator('#range-lower').innerText(),/167.00/);
  assert.match(await page.locator('#range-upper').innerText(),/173.00/);
  await page.locator('#focus-range').click();
  await page.waitForFunction(()=>{
    const r=chart.timeScale().getVisibleLogicalRange();
    return r.to-r.from<81 && r.to-r.from>60;
  });
  const focused = await page.evaluate(()=>chart.timeScale().getVisibleLogicalRange());
  releaseCalendar();
  await page.waitForFunction(()=>document.querySelector('#earnings-state').textContent.includes('3 dates'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const afterCalendar = await page.evaluate(()=>chart.timeScale().getVisibleLogicalRange());
  assert(Math.abs(afterCalendar.from-focused.from)<0.1 && Math.abs(afterCalendar.to-focused.to)<0.1,
    'Late earnings must not reset range zoom');
  await page.locator('#range-lower').scrollIntoViewIfNeeded();
  await page.evaluate(()=>document.querySelector('.chart-meta').scrollIntoView({block:'center'}));
  await page.screenshot({path:path.join(output,'range-1440.png')});
  const history = page.locator('#range-history');
  assert.equal(await history.inputValue(),'recent');
  const past = await history.locator('optgroup option').nth(1).getAttribute('value');
  await history.selectOption('all');
  await history.selectOption(past);
  assert.match(await page.locator('#range-status').innerText(),/Past/);
  assert.match(await page.locator('#range-lower').innerText(),/147.00/);
  await page.locator('#focus-range').click();
  await page.waitForFunction(to=>chart.timeScale().getVisibleLogicalRange().to < to-50,focused.to);
  await page.waitForFunction(()=>{
    const counts = [0,0,0,0];
    for (const canvas of document.querySelectorAll('#daily-chart canvas')) {
      const w = canvas.width;
      if (w<300 || canvas.height<100) continue;
      const d = canvas.getContext('2d').getImageData(0,0,w,canvas.height).data;
      for (let i=0;i<d.length;i+=4) {
        const x = (i/4)%w;
        if (x>w*.1 && x<w*.9) continue;
        const side = x>w*.5 ? 2 : 0;
        if (d[i]===98 && d[i+1]===222 && d[i+2]===216) counts[side]++;
        if (d[i]===255 && d[i+1]===172 && d[i+2]===120) counts[side+1]++;
      }
    }
    return counts.every(count=>count>10);
  });
  await page.locator('[data-interval="1W"]').click();
  assert.equal(await history.inputValue(),past);
  assert.match(await page.locator('#range-upper').innerText(),/153.00/);
  await history.selectOption('current');
  assert.match(await page.locator('#range-lower').innerText(),/167.00/);
  await history.selectOption('recent');
  await page.locator('#focus-range').click();
  await page.waitForFunction(()=>{
    const r=chart.timeScale().getVisibleLogicalRange();
    return r.to-r.from<24 && r.to-r.from>12;
  });
  await page.locator('#fullscreen-chart').click();
  await page.waitForFunction(()=>Boolean(document.fullscreenElement));
  await page.locator('#range-lower').click();
  assert.equal(await page.locator('#level-price').inputValue(),'167');
  assert.match(await page.locator('#level-note').inputValue(),/Support.*60-session/);
  await page.locator('#save-level').click();
  await page.locator('#fullscreen-chart').click();
  await page.waitForFunction(()=>!document.fullscreenElement);
  await page.locator('#auto-range').uncheck();
  assert.equal(await page.locator('#range-lower').isVisible(),false);
  await page.reload();
  await page.waitForFunction(()=>state.chartData?.symbol==='BASE');
  assert.equal(await page.locator('#auto-range').isChecked(),false);
  assert.equal(await page.locator('#level-count').innerText(),'(1)');
  await page.locator('#manage-levels').click();
  assert.match(await page.locator('#level-list').innerText(),/Support.*60-session/);
  await page.locator('#close-levels').click();
  await page.locator('#auto-range').check();
  await page.setViewportSize({width:320,height:900});
  await page.locator('#focus-range').click();
  await page.evaluate(()=>document.querySelector('.chart-meta').scrollIntoView({block:'center'}));
  await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
  await page.screenshot({path:path.join(output,'range-320.png')});
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed:true,coloredPixels,screenshots:output,checks:['unconfigured state','daily chart pixels','BB/Donchian/Keltner overlays and toggles','squeeze dots and momentum pixels','ATR pixels and hover readouts','synchronized ranges and mobile date coordinates','arbitrary ticker chart assessment without setup qualification','insufficient history is unavailable not zero','current-day provisional labels','background and manual price refresh','review progress and zoom preserved on refresh','failed refresh hides trade plan','direction and score filters','5 year daily chart','AVWAP anchor selection and overlay','review queue and keyboard actions','saved picks and progress','earnings','fast ticker race','provider error','mobile 390 and 320','saved universe and range']}));
  await browser.close();
})().catch(error=>{console.error(error);process.exit(1);});
