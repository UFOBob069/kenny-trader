'use strict';

const $ = id => document.getElementById(id);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const price = value => Number.isFinite(value) ? value.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:value < 1 ? 4 : 2}) : '--';
const signed = value => Number.isFinite(value) ? `${value >= 0 ? '+' : ''}${value.toFixed(2)}%` : '--';
const state = {items:[], visible:[], universe:[], defaults:[], symbol:'', years:1, direction:'all', chartData:null, earnings:[], generation:0, scanGeneration:0, controller:null,
  anchor:'swing_high', anchorDate:'', interval:'1D', reviewActive:false, review:null, reviewDate:'', savedPicks:{}, savedOnly:false};
let chart, candles, volume, earningsSeries, avwapSeries;
const averages = {};
const chartCache = new Map();
let planLines = [];
let refreshing = false;
let refreshGeneration = 0;
const bands = {};
const panels = {};
let syncingRange = false;
let syncingCrosshair = false;
let waveSeries, scanController, lastWideScan = 0;
let displayData = null, priceLevels, drawRange;
let universeKey = 'starter';
const isIndex = () => ['nasdaq100','sp500'].includes(universeKey);

function renderTradePlan(plan) {
  planLines.forEach(line => candles?.removePriceLine(line));
  planLines = [];
  $('plan-status').textContent = plan ? `${plan.direction || ''} / ${plan.status}${plan.provisional ? ' / provisional' : ''}` : 'No plan available';
  if (!plan) { $('trade-plan').textContent = ''; return; }
  const levels = plan.entry ? `<div class="plan-levels"><div><span>Entry trigger</span><strong>$${price(plan.entry)}</strong></div><div><span>Stop loss</span><strong class="negative">$${price(plan.stop)}</strong></div><div><span>2R objective</span><strong>$${price(plan.target)}</strong></div><div><span>Risk / share</span><strong>$${price(plan.risk_per_share)}</strong><span>${plan.risk_pct}% / ${plan.reward_risk}R</span></div></div>` : '';
  const notes = [...(plan.reasons || []), plan.entry_rule, plan.stop_rule, plan.target_rule,
    plan.nearby_level ? `Nearby price structure $${price(plan.nearby_level)} (${plan.room_r}R away).` : '',
    plan.validity, ...(plan.warnings || [])].filter(Boolean);
  $('trade-plan').innerHTML = levels + `<ul class="plan-notes">${notes.map(n => `<li>${escapeHtml(n)}</li>`).join('')}</ul>`;
  if (candles && plan.entry) {
    for (const [key, title, color] of [['entry','Plan entry','#7ab9ee'],['stop','Plan stop','#f47b7d'],['target','2R objective','#54c8a0']]) {
      planLines.push(candles.createPriceLine({price:plan[key],color,lineWidth:1,lineStyle:2,axisLabelVisible:true,title}));
    }
  }
}

function saved(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function persist(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private browsing can disable storage. */ }
}
async function request(url, options = {}) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Request failed. Check the ticker and try again.');
  return data;
}

function filteredItems(items, direction, kind, minimum, recentOnly) {
  return items.filter(item => (!recentOnly || item.eligible) && item.score >= minimum &&
    (direction === 'all' || item.direction === direction) &&
    (kind === 'discovery' ? item.discovery?.above_52w || item.discovery?.above_history : kind === 'all' || (item.signals || []).some(e => e.held && e.direction === item.direction &&
      (direction === 'all' || e.direction === direction) && (kind === 'range' ? e.kind.startsWith('range') : e.kind === kind))));
}

function renderRankings() {
  const source = state.savedOnly ? Object.entries(state.savedPicks).map(([symbol,item]) => state.items.find(i => i.symbol === symbol) ||
    {...item,readiness:{status:'unavailable',reasons:['Saved snapshot; not verified in this scan.']}}) : state.items;
  state.visible = filteredItems(source, state.direction, $('signal-filter').value,
    Number($('min-score').value) || 0, state.savedOnly ? false : $('recent-only').checked).sort(byReadiness);
  const groups = ['Conditional plans','Wait','Plan unavailable'];
  const counts = groups.map((_,i) => state.visible.filter(x => planTier(x) === i).length);
  $('rankings').innerHTML = state.visible.map((item,i) => `${(!i || planTier(item) !== planTier(state.visible[i-1])) ? `<h3 class="queue-heading">${groups[planTier(item)]} (${counts[planTier(item)]})</h3>` : ''}<button class="rank-row ${item.symbol === state.symbol ? 'selected' : ''}" data-symbol="${escapeHtml(item.symbol)}" aria-label="Review ${escapeHtml(item.symbol)}">
    <span><b>${escapeHtml(item.symbol)}</b><small>${escapeHtml(item.trigger?.label || (item.history_bars < 220 ? 'Insufficient history' : 'No recent held signal'))}${item.trigger ? ` &middot; ${item.trigger.age}d` : ''}</small><small>${escapeHtml(item.as_of || 'No bars')}${item.provisional ? ' &middot; provisional' : ' &middot; prior sessions'}</small>${state.savedPicks[item.symbol] ? '<small class="saved-label">Saved</small>' : ''}</span>
    <span class="score ${item.direction}">${item.score.toFixed(0)}</span><span class="${item.change_pct >= 0 ? 'positive' : 'negative'}">${signed(item.change_pct)}</span>${item.readiness?.reasons?.length ? `<small class="blocker">${escapeHtml(item.readiness.reasons.join(' '))}</small>` : ''}</button>`).join('') || '<div class="empty">No charts match these filters.</div>';
  if (state.visible.length && !counts[0]) $('rankings').insertAdjacentHTML('afterbegin','<h3 class="queue-heading">No conditional plans in these results</h3>');
  $('result-count').textContent = `${state.visible.length} / ${state.items.length} charts`;
  $('universe-count').textContent = `${state.universe.length} symbols`;
  const navigation = navigationSymbols();
  const index = navigation.indexOf(state.symbol);
  $('previous').disabled = index <= 0;
  $('next').disabled = index >= navigation.length - 1 || !navigation.length;
  $('save-pick').setAttribute('aria-pressed', Boolean(state.savedPicks[state.symbol]));
  $('save-pick').disabled = !state.chartData;
  $('start-review').disabled = (isIndex() && $('rescan').disabled) || !state.visible.some(i => state.items.includes(i) && i.eligible && i.score > 0);
  renderReview();
}

function navigationSymbols() {
  return state.reviewActive ? state.review.symbols : state.visible.map(i => i.symbol);
}

function planTier(item) {
  return ({conditional:0,wait:1})[item.readiness?.status] ?? 2;
}
function byReadiness(a,b) {
  return planTier(a)-planTier(b) || b.score-a.score || a.symbol.localeCompare(b.symbol);
}
function reviewQueue(items, count) {
  return items.filter(i => i.eligible && i.score > 0).sort(byReadiness).slice(0,count).map(i => i.symbol);
}

function renderReview() {
  $('review-session').hidden = !state.reviewActive;
  document.body.classList.toggle('reviewing', state.reviewActive);
  if (!state.reviewActive) return;
  const {symbols,decisions,date} = state.review;
  const complete = symbols.filter(s => decisions[s]).length;
  const index = symbols.indexOf(state.symbol);
  $('review-progress').textContent = complete === symbols.length ? `Review complete · ${complete}/${symbols.length}` : `${Math.max(0,index + 1)} / ${symbols.length} · ${complete} reviewed`;
  $('review-date').textContent = `${date} · ${symbols.filter(s => decisions[s] === 'saved').length} saved`;
  for (const id of ['review-done','review-save','review-pass']) $(id).disabled = !state.chartData || index < 0;
}

function startReview() {
  const symbols = reviewQueue(state.visible.filter(i => state.items.includes(i)), Number($('review-limit').value));
  if (!symbols.length) return;
  const date = state.reviewDate || state.items.find(i => i.as_of)?.as_of || '';
  const previous = saved('kenny.daily.review',{});
  const decisions = previous.date === date && previous.decisions && typeof previous.decisions === 'object' ? previous.decisions : {};
  state.review = {date,symbols,decisions};
  state.reviewActive = true;
  persist('kenny.daily.review',state.review);
  selectSymbol(symbols.find(s => !decisions[s]) || symbols[0]);
}

function savePick() {
  if (!state.chartData) return;
  if (state.savedPicks[state.symbol]) delete state.savedPicks[state.symbol];
  else state.savedPicks[state.symbol] = state.chartData.summary;
  persist('kenny.daily.picks',state.savedPicks);
  renderRankings();
}

function recordReview(decision) {
  if (!state.reviewActive || !state.chartData || !state.review.symbols.includes(state.symbol)) return;
  state.review.decisions[state.symbol] = decision;
  if (decision === 'saved') {
    state.savedPicks[state.symbol] = state.chartData.summary;
    persist('kenny.daily.picks',state.savedPicks);
  }
  persist('kenny.daily.review',state.review);
  const symbols = state.review.symbols;
  const index = symbols.indexOf(state.symbol);
  const remaining = [...symbols.slice(index + 1),...symbols.slice(0,index)].find(s => !state.review.decisions[s]);
  renderRankings();
  if (remaining) selectSymbol(remaining);
}

function cachedChart(symbol) {
  const params = new URLSearchParams({years:String(state.years),anchor:state.anchor});
  if (state.anchor === 'custom') params.set('anchor_date',state.anchorDate);
  const url = `/api/technicals/chart/${encodeURIComponent(symbol)}?${params}`;
  const existing = chartCache.get(url);
  if (existing && Date.now() - existing.at < 30000) return existing.promise;
  const promise = request(url).catch(error => { if (chartCache.get(url)?.promise === promise) chartCache.delete(url); throw error; });
  chartCache.set(url,{promise,at:Date.now()});
  while (chartCache.size > 40) chartCache.delete(chartCache.keys().next().value);
  return promise;
}

function scoreExplanation(summary, plan) {
  const assessment = summary.chart_assessment;
  if (!assessment?.available || !Number.isFinite(assessment.score)) {
    return {heading:'Score unavailable', lines:[assessment?.reason || 'Insufficient evidence.',
      'VWAP and available chart studies are independent of the full-history score.']};
  }
  const components = assessment.breakdown || [];
  const positives = components.filter(c=>c.points > 0);
  const deductions = components.filter(c=>c.points < 0);
  const earned = positives.reduce((n,c)=>n+c.points,0);
  const risk = -deductions.reduce((n,c)=>n+c.points,0);
  const strongest = positives.slice().sort((a,b)=>b.points-a.points).slice(0,2);
  const gaps = components.filter(c=>c.maximum > c.points && c.maximum > 0 && c.points >= 0)
    .sort((a,b)=>(b.maximum-b.points)-(a.maximum-a.points)).slice(0,2);
  const describe = rows => rows.map(c=>`${c.label}: ${c.points}/${c.maximum}`).join('; ');
  return {
    heading:`${assessment.direction === 'bullish' ? 'Bullish' : 'Bearish'} evidence: ${assessment.score.toFixed(1)} / 100`,
    lines:[
      `Evidence points ${earned.toFixed(1)}; risk deductions ${risk.toFixed(1)}. Checklist alignment, not a grade or win probability.`,
      strongest.length ? `Main support: ${describe(strongest)}.` : 'No positive directional confirmation.',
      gaps.length ? `Unconfirmed or partial evidence: ${describe(gaps)}.` : '',
      deductions.length ? `Deductions: ${deductions.map(c=>`${c.label} ${c.points}`).join('; ')}.` : '',
      `Entry plan: ${plan?.status || 'unavailable'}${plan?.direction ? ` / ${plan.direction}` : ''}. ${(plan?.reasons || []).join(' ')}`,
      summary.provisional ? 'Forming daily candle; evidence can change before the close.' : '',
    ].filter(Boolean),
  };
}

function scoreLedger(assessment) {
  const rows = assessment?.breakdown || [];
  const earned = rows.reduce((n,r)=>n+Math.max(0,r.points),0);
  const deductions = -rows.reduce((n,r)=>n+Math.min(0,r.points),0);
  const missing = rows.reduce((n,r)=>n+(r.maximum > 0 ? Math.max(0,r.maximum-r.points) : 0),0);
  const round = n=>Math.round(n*10)/10 || 0;
  return {earned:round(earned),deductions:round(deductions),missing:round(missing),
    adjustment:round(assessment.score-earned+deductions),to90:round(Math.max(0,90-assessment.score))};
}

function displayedEarnings() {
  return state.interval === '1W' ? state.earnings.map(e=>({...e,date:weekStart(e.date)})) : state.earnings;
}

function prefetchNext() {
  const symbols = navigationSymbols();
  const index = symbols.indexOf(state.symbol);
  if (index >= 0) for (const symbol of symbols.slice(index + 1,index + 3)) cachedChart(symbol).catch(() => {});
}

async function scan({background = false} = {}) {
  if (background && $('rescan').disabled) return;
  chartCache.clear();
  const generation = ++state.scanGeneration;
  scanController?.abort();
  scanController = new AbortController();
  const signal = scanController.signal;
  $('rescan').disabled = true;
  $('scan-status').classList.remove('error');
  if (!background) $('scan-status').textContent = `Scanning ${state.universe.length} symbols...`;
  renderRankings();
  try {
    let membership = null;
    if (isIndex()) {
      $('scan-status').textContent = 'Loading index membership...';
      membership = await request(`/api/technicals/universes/${universeKey}`,{signal});
      if (generation !== state.scanGeneration) return;
      state.universe = membership.symbols;
      renderRankings();
    }
    const symbols = state.universe.slice(), items = [], failed = [];
    const batchSize = membership ? 25 : 100;
    let current = 0, feed = '', checked = '';
    for (let offset=0; offset<symbols.length; offset+=batchSize) {
      const batch = symbols.slice(offset,offset+batchSize);
      try {
        const result = await request('/api/technicals/scan',{method:'POST',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({symbols:batch.join(' ')})});
        if (generation !== state.scanGeneration) return;
        items.push(...result.items); current += result.current_day_count || 0;
        feed = result.feed.toUpperCase(); checked = result.generated_at;
      } catch (error) {
        if (generation !== state.scanGeneration) return;
        if (!membership) throw error;
        failed.push(...batch);
        if (/rate limit|credentials|feed access/i.test(error.message)) {failed.push(...symbols.slice(offset+batchSize)); break;}
      }
      if (membership) {
        state.items = items.slice(); renderRankings();
        $('scan-status').textContent = `${membership.name} · ${Math.min(offset+batchSize,symbols.length)}/${symbols.length} checked · ${items.filter(i=>i.chart_assessment?.available).length} scored`;
      }
    }
    state.items = items;
    state.reviewDate = items.reduce((date,i)=>i.as_of > date ? i.as_of : date,'');
    const scored = items.filter(i=>i.chart_assessment?.available).length;
    $('scan-status').textContent = `${membership ? `${membership.name} · Members ${membership.as_of} · ` : ''}${symbols.length} requested · ${scored} scored · ${items.length-scored} insufficient history · ${failed.length} failed · ${items.filter(i=>i.eligible).length} held setups · ${feed || 'No'} feed · ${current}/${items.length} with today's provisional candle${checked ? ` · Checked ${new Date(checked).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}` : ''}`;
    $('scan-status').title = failed.length ? `Not scored: ${failed.join(', ')}` : '';
    $('scan-status').classList.toggle('error',failed.length > 0);
    if (membership) lastWideScan = Date.now();
    renderRankings();
    if (!state.symbol && state.visible.length) selectSymbol(state.visible[0].symbol);
  } catch (error) {
    if (generation !== state.scanGeneration) return;
    $('scan-status').textContent = `Refresh failed; rankings may be stale. ${error.message}`;
    $('scan-status').classList.add('error');
  } finally {
    if (generation === state.scanGeneration) { $('rescan').disabled = false; renderRankings(); }
  }
  if (generation === state.scanGeneration) await refreshCurrentChart();
}

function drawChartData(data) {
  drawRange?.($('add-level').disabled ? null : data,state.interval);
  displayData = state.interval === '1W' ? weeklyChartData(data) : data;
  data = displayData;
  $('interval-context').textContent = state.interval === '1W' ?
    'Weekly candles · Daily-based studies and score · Latest week may be partial' : 'Daily candles and daily studies';
  for (const w of [20,50,200]) averages[w].setData(data.averages[w] || []);
  avwapSeries.setData(data.avwap?.points || []);
  avwapSeries.setMarkers(data.avwap?.anchor?.available && data.avwap.points.some(p => p.time === data.avwap.anchor.date) ? [{time:data.avwap.anchor.date,position:'aboveBar',shape:'square',color:'#f5a07f',text:'Anchor',size:.5}] : []);
  volume.setData(data.bars.map(b => ({time:b.time,value:b.volume,color:b.close >= b.open ? '#54c8a045' : '#f47b7d45'})));
  for (const name of ['bollinger','donchian','keltner']) {
    for (const key of ['upper','middle','lower']) bands[name][key].setData(data.studies?.[name]?.[key] || []);
  }
  const momentum = data.studies?.momentum || [];
  panels.squeeze.series.setData(momentum.map((p,i) => ({...p,color:p.value >= 0 ? (p.value >= (momentum[i-1]?.value ?? p.value) ? '#62c8ee' : '#42829b') : (p.value <= (momentum[i-1]?.value ?? p.value) ? '#f47b7d' : '#b96f80')})));
  const dots = data.studies?.squeeze || [];
  panels.squeeze.dots.setData(dots.map(p => ({time:p.time,value:0})));
  panels.squeeze.dots.setMarkers(dots.map(p => ({time:p.time,position:'inBar',shape:'circle',size:.35,color:p.on ? '#f47b7d' : p.released ? '#edb85e' : '#54c8a0'})));
  panels.atr.series.setData(data.studies?.atr || []);
  updateMarkers();
  priceLevels?.redraw();
}

function syncStudyDates() {
  if (!chart || !state.chartData) return;
  const first = displayData.bars[0]?.time;
  const dates = [...new Set([...displayData.bars.map(b => b.time), ...($('show-earnings').checked ? displayedEarnings().filter(e => e.date >= first).map(e => e.date) : [])])].sort();
  for (const panel of Object.values(panels)) panel.timeline.setData(dates.map(time => ({time,value:0})));
}

function createStudyPanels() {
  for (const name of ['squeeze','atr']) {
    const studyChart = LightweightCharts.createChart($(`${name}-chart`), {
      layout:{background:{color:'#141617'},textColor:'#a0aaae',fontFamily:'Segoe UI, sans-serif',fontSize:10},
      grid:{vertLines:{color:'#202527'},horzLines:{color:'#252a2c'}},
      rightPriceScale:{minimumWidth:80,borderColor:'#34393c',scaleMargins:{top:.18,bottom:.18}},
      timeScale:{visible:name === 'atr',borderColor:'#34393c',minBarSpacing:.05,lockVisibleTimeRangeOnResize:true},
      crosshair:{mode:0},
    });
    const options = {priceLineVisible:false,lastValueVisible:false,priceFormat:{type:'price',precision:4,minMove:.0001}};
    const series = name === 'atr' ? studyChart.addLineSeries({...options,color:'#edb85e',lineWidth:2}) : studyChart.addHistogramSeries(options);
    const invisible = {...options,lineVisible:false,crosshairMarkerVisible:false,autoscaleInfoProvider:() => null};
    const timeline = studyChart.addLineSeries(invisible);
    const dots = name === 'squeeze' ? studyChart.addLineSeries({...invisible,autoscaleInfoProvider:undefined}) : null;
    panels[name] = {chart:studyChart,series,timeline,dots};
    new ResizeObserver(entries => {
      const {width,height} = entries[0].contentRect;
      if (width && height) {
        studyChart.resize(width,height);
        const range = chart.timeScale().getVisibleLogicalRange();
        if (range) studyChart.timeScale().setVisibleLogicalRange(range);
      }
    }).observe($(`${name}-chart`));
  }
  const charts = [chart, ...Object.values(panels).map(p => p.chart)];
  for (const source of charts) source.timeScale().subscribeVisibleLogicalRangeChange(range => {
    if (!range || syncingRange) return;
    syncingRange = true;
    for (const target of charts) if (target !== source) {
      const current = target.timeScale().getVisibleLogicalRange();
      if (!current || Math.abs(current.from-range.from) > .001 || Math.abs(current.to-range.to) > .001) target.timeScale().setVisibleLogicalRange(range);
    }
    syncingRange = false;
    if ($('auto-price').checked) chart.priceScale('right').applyOptions({autoScale:true});
  });
  for (const source of charts) source.subscribeCrosshairMove(param => {
    if (syncingCrosshair || !state.chartData) return;
    syncingCrosshair = true;
    try {
      const time = typeof param.time === 'string' ? param.time : param.time ? `${param.time.year}-${String(param.time.month).padStart(2,'0')}-${String(param.time.day).padStart(2,'0')}` : null;
      const momentum = displayData?.studies?.momentum?.find(p => p.time === time);
      const atr = displayData?.studies?.atr?.find(p => p.time === time);
      const squeeze = displayData?.studies?.squeeze?.find(p => p.time === time);
      $('squeeze-hover').textContent = time && squeeze ? `${time} · ${price(momentum?.value)} · ${squeeze.on ? 'On' : squeeze.released ? 'Released' : 'Off'}` : '';
      $('atr-hover').textContent = atr ? `${time} · ${price(atr.value)}` : '';
      for (const [target,series,rows,key] of [[chart,candles,displayData?.bars || [],'close'],
        [panels.squeeze.chart,panels.squeeze.series,displayData?.studies?.momentum || [],'value'],
        [panels.atr.chart,panels.atr.series,displayData?.studies?.atr || [],'value']]) {
        if (target === source) continue;
        const point = rows.find(p => p.time === time);
        if (point) target.setCrosshairPosition(point[key],time,series);
        else target.clearCrosshairPosition();
      }
    } finally { syncingCrosshair = false; }
  });
}

async function refreshCurrentChart() {
  if (!state.chartData) return;
  const generation = state.generation;
  const refresh = ++refreshGeneration;
  try {
    const data = await cachedChart(state.symbol);
    if (generation !== state.generation || refresh !== refreshGeneration) return;
    const range = chart?.timeScale().getVisibleLogicalRange();
    state.chartData = data;
    renderSummary(data);
    if (chart && data.bars.length) {
      drawChartData(data);
      if (range) chart.timeScale().setVisibleLogicalRange(range);
    }
  } catch (error) {
    if (generation !== state.generation || refresh !== refreshGeneration) return;
    $('as-of').textContent = `Through ${state.chartData?.summary.as_of || '--'} · Refresh failed; data may be stale`;
    renderTradePlan(null);
    $('plan-status').textContent = 'Unavailable until refresh succeeds';
    $('evidence-summary').textContent = 'Score unverified · Refresh failed';
    $('score-readout').textContent = 'Refresh failed; score and entry status are unverified until refresh succeeds.';
    $('add-level').disabled = true;
    drawRange?.(null);
    priceLevels?.disarm();
  }
}

async function refreshDaily() {
  if (document.hidden || refreshing || $('rescan').disabled) return;
  refreshing = true;
  try {
    if (isIndex() && Date.now()-lastWideScan < 300000) await refreshCurrentChart();
    else await scan({background:true});
  } finally { refreshing = false; }
}

function initChart() {
  if (!window.LightweightCharts) {
    $('chart-state').textContent = 'Chart library could not load. Check your connection and reload.';
    return;
  }
  chart = LightweightCharts.createChart($('daily-chart'), {
    layout:{background:{color:'#141617'}, textColor:'#a0aaae', fontFamily:'Segoe UI, sans-serif'},
    grid:{vertLines:{color:'#202527'}, horzLines:{color:'#252a2c'}},
    rightPriceScale:{minimumWidth:80,borderColor:'#34393c', scaleMargins:{top:.1,bottom:.22}},
    timeScale:{borderColor:'#34393c', timeVisible:false, rightOffset:8, minBarSpacing:.05, lockVisibleTimeRangeOnResize:true},
    crosshair:{mode:0}, handleScroll:true, handleScale:true,
  });
  candles = chart.addCandlestickSeries({upColor:'#54c8a0', downColor:'#f47b7d', borderVisible:false, wickUpColor:'#54c8a0', wickDownColor:'#f47b7d'});
  avwapSeries = chart.addLineSeries({color:'#f5a07f',lineWidth:2,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:true,autoscaleInfoProvider:()=>null});
  waveSeries = chart.addLineSeries({color:'#e9a5cb',lineWidth:2,lineStyle:2,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,autoscaleInfoProvider:()=>null});
  // A separate invisible series anchors future events on their actual dates, not the last candle.
  earningsSeries = chart.addLineSeries({color:'transparent', lineVisible:false, lastValueVisible:false,
    priceLineVisible:false, crosshairMarkerVisible:false, autoscaleInfoProvider:() => null});
  volume = chart.addHistogramSeries({priceFormat:{type:'volume'}, priceScaleId:'volume', lastValueVisible:false, priceLineVisible:false});
  chart.priceScale('volume').applyOptions({scaleMargins:{top:.83,bottom:0}, visible:false});
  for (const [window, color] of Object.entries({20:'#62c8ee',50:'#edb85e',200:'#c29bef'})) {
    averages[window] = chart.addLineSeries({color,lineWidth:2, priceLineVisible:false, lastValueVisible:false, crosshairMarkerVisible:false,autoscaleInfoProvider:()=>null});
  }
  for (const [name,color] of Object.entries({bollinger:'#5fa9d4',donchian:'#e0c66c',keltner:'#95aaa0'})) {
    bands[name] = {};
    for (const key of ['upper','middle','lower']) bands[name][key] = chart.addLineSeries({color,lineWidth:1,lineStyle:name === 'donchian' ? 1 : 2,visible:$(`show-${name}`).checked,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,autoscaleInfoProvider:()=>null});
  }
  createStudyPanels();
  priceLevels = initPriceLevels({chart,candles,symbol:()=>state.symbol,esc:escapeHtml});
  drawRange = initRangeLines({chart,candles,openLevel:priceLevels.open,price,saved,persist});
  new ResizeObserver(entries => {
    const {width,height} = entries[0].contentRect;
    if (width && height) chart.resize(width,height);
  }).observe($('daily-chart'));
  chart.subscribeCrosshairMove(param => {
    if (!param.time || !state.chartData) { $('crosshair-info').textContent = ''; return; }
    const time = typeof param.time === 'string' ? param.time : `${param.time.year}-${String(param.time.month).padStart(2,'0')}-${String(param.time.day).padStart(2,'0')}`;
    const bar = param.seriesData.get(candles);
    const event = state.earnings.filter(e => (state.interval === '1W' ? weekStart(e.date) : e.date) === time).map(e => `Earnings ${e.date} ${hourLabel(e.hour)}`).join(' · ');
    const avwap = param.seriesData.get(avwapSeries)?.value;
    $('crosshair-info').textContent = `${time}${bar?.close != null ? `  O ${price(bar.open)}  H ${price(bar.high)}  L ${price(bar.low)}  C ${price(bar.close)}` : ''}${avwap ? ` · AVWAP ${price(avwap)}` : ''}${event ? ` · ${event}` : ''}`;
  });
}

function hourLabel(hour) {
  return ({bmo:'before open',amc:'after close',dmh:'during market',unknown:'time unknown'})[hour] || 'time unknown';
}

function chartMarkers(data, earnings, showEvents, showEarnings) {
  const first = data.bars[0]?.time;
  const markers = showEvents ? data.events.filter(e => e.kind.startsWith('ma') || ['price200','avwap','range252'].includes(e.kind)).map(e => ({
    time:e.time, position:e.direction === 'bullish' ? 'belowBar' : 'aboveBar',
    color:e.direction === 'bullish' ? '#54c8a0' : '#f47b7d', shape:e.direction === 'bullish' ? 'arrowUp' : 'arrowDown',
    text:e.label.replace('SMA ','') + (e.provisional ? ' (provisional)' : ''), size:.5,
  })) : [];
  if (showEarnings) for (const e of earnings.filter(e => first && e.date >= first)) {
    markers.push({time:e.date, position:'aboveBar', color:'#edb85e', shape:'circle', text:'E', size:.6});
  }
  return markers.sort((a,b) => a.time.localeCompare(b.time));
}

function updateMarkers() {
  if (!candles || !state.chartData) return;
  const data = displayData || state.chartData;
  const wave = data.elliott;
  const show = $('show-wave').checked;
  const pivots = show && wave?.available ? wave.pivots.filter(p=>p.time >= data.bars[0]?.time) : [];
  waveSeries.setData(pivots.map(p=>({time:p.time,value:p.price})));
  waveSeries.setMarkers(pivots.map(p=>({time:p.time,position:p.kind==='high'?'aboveBar':'belowBar',shape:'circle',size:.5,color:'#e9a5cb',text:`EW ${p.label}`})));
  const evidence = wave?.evidence;
  const contribution = evidence ? ` · Bullish +${evidence.bullish} / Bearish +${evidence.bearish} (max 5)` : '';
  $('wave-context').textContent = !show || !wave ? '' : `Elliott candidate · ${wave.degree || 'Standard'} · ${wave.available ? `${wave.direction} ${wave.phase.toLowerCase()} · W2 retraced ${wave.retracement2_pct}%${Number.isFinite(wave.extension3) ? ` · W3 ${wave.extension3}× W1` : ''}` : wave.reason}${contribution} · Completed sessions through ${wave.as_of || 'unavailable'}`;
  $('wave-details').hidden = !(show && evidence);
  $('wave-evidence').textContent = show && evidence ? [evidence.detail, `${wave.sessions} completed sessions.`, ...wave.degrees.map(d=>`${d.degree}: ${d.swing_count} pivots · ${d.available ? `${d.direction} ${d.phase.toLowerCase()}. ` : ''}${d.reason}`)].join('\n') : '';
  $('wave-context').title = pivots.map(p=>`${p.label}: ${p.time} at $${price(p.price)}, pivot confirmed ${p.confirmed_on}`).join('\n');
  candles.setData(data.bars);
  candles.setMarkers(chartMarkers(data, [], $('show-events').checked, false));
  const markers = chartMarkers(data, displayedEarnings(), false, $('show-earnings').checked);
  const points = markers.map(marker => {
    const anchor = data.bars.findLast(bar => bar.time <= marker.time) || data.bars[0];
    return {time:marker.time, value:anchor.high};
  });
  earningsSeries.setData([...new Map(points.map(p=>[p.time,p])).values()]);
  earningsSeries.setMarkers(markers);
  syncStudyDates();
}

function fitChart() {
  if (!chart || !state.chartData?.bars.length) return;
  const bars = (displayData || state.chartData).bars;
  const next = displayedEarnings().find(e => e.date > bars.at(-1).time);
  const eventDates = $('show-earnings').checked ? displayedEarnings().filter(e => e.date >= bars[0].time).map(e => e.date) : [];
  const dates = [...new Set([...bars.map(b => b.time), ...eventDates])].sort();
  const end = $('show-earnings').checked && next ? next.date : bars.at(-1).time;
  chart.timeScale().setVisibleLogicalRange({from:-2,to:dates.indexOf(end) + 6});
  if ($('auto-price').checked) chart.priceScale('right').applyOptions({autoScale:true});
}

function renderSummary(data) {
  renderTradePlan(data.trade_plan);
  $('add-level').disabled = !priceLevels || !data.bars.length;
  $('manage-levels').disabled = !priceLevels;
  const summary = data.summary;
  const interpretation = scoreExplanation(summary, data.trade_plan);
  $('chart-symbol').textContent = data.symbol;
  $('last-price').textContent = `$${price(summary.close)}`;
  $('day-change').textContent = signed(summary.change_pct);
  $('day-change').className = summary.change_pct >= 0 ? 'positive' : 'negative';
  const current = data.current_day;
  const checked = current?.fetched_at ? ` · Checked ${new Date(current.fetched_at).toLocaleTimeString()}` : '';
  $('as-of').textContent = `Through ${summary.as_of || '--'} · ${summary.provisional ? 'Today / provisional' : 'Prior sessions'}${checked}`;
  $('as-of').title = current?.trade_at ? `Latest feed trade: ${new Date(current.trade_at).toLocaleString()}. Snapshot check time is not the last trade time.` : 'Last trade timestamp unavailable.';
  for (const w of [20,50,200]) $(`ma${w}-value`).textContent = price(summary.sma?.[w]);
  $('feed-label').textContent = `${data.feed.toUpperCase()} · Split adjusted · ${data.bars.length} daily candles`;
  const assessment = summary.chart_assessment;
  const scored = assessment?.available && Number.isFinite(assessment.score);
  const ledger = scored ? scoreLedger(assessment) : null;
  $('evidence-summary').textContent = scored ?
    `${assessment.direction === 'bullish' ? 'Bullish' : 'Bearish'} ${assessment.score.toFixed(1)} / 100 · ${data.trade_plan?.status || 'Unavailable'} · ${ledger.to90 ? `${ledger.to90} points to 90` : '90+ evidence'}` : 'Score unavailable · Details';
  $('score-readout').innerHTML = scored ?
    `<h3>${ledger.earned} earned - ${ledger.deductions} deducted${ledger.adjustment ? ` + ${ledger.adjustment} floor/rounding adjustment` : ''} = ${assessment.score.toFixed(1)}</h3><p>${ledger.missing} available evidence points not earned. ${ledger.to90 ? `Reaching 90 would require ${ledger.to90} additional net points.` : ''} This is checklist alignment, not a grade or win probability. Missing confirmations may never occur together.</p><p>${escapeHtml((data.trade_plan?.reasons || []).join(' '))}</p>` :
    `<p>${escapeHtml(interpretation.lines.join(' '))}</p>`;
  const setup = summary.eligible ? `Setup ${summary.score.toFixed(1)} / 100 · ${summary.direction}` : summary.trigger ? 'Setup not ranked: data unavailable or stale' : 'No recent qualifying breakout / breakdown';
  $('total-score').textContent = scored ? `${assessment.score.toFixed(1)} / 100` : 'Unavailable';
  $('total-score').className = scored ? assessment.direction : '';
  $('score-context').textContent = scored ? `${assessment.direction.toUpperCase()} breakdown · Bullish ${assessment.bullish_score.toFixed(1)} / Bearish ${assessment.bearish_score.toFixed(1)} · ${summary.provisional ? 'Provisional · ' : ''}${setup} · Not a win probability` : assessment?.reason || 'Chart score unavailable.';
  $('score-breakdown').innerHTML = scored ? `<table class="score-ledger"><thead><tr><th>Evidence</th><th>Earned</th><th>Missing</th></tr></thead><tbody>${assessment.breakdown.map(row=>`<tr><td>${escapeHtml(row.label)}<small>${escapeHtml(row.detail)}</small></td><td class="${row.points < 0 ? 'negative' : ''}">${row.points}${row.maximum ? ` / ${row.maximum}` : ''}</td><td>${row.maximum ? Math.max(0,row.maximum-row.points).toFixed(1) : '--'}</td></tr>`).join('')}</tbody></table>` : '';
  $('risk-flags').innerHTML = summary.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('') + (data.feed === 'iex' ? '<li>IEX-only volume, not consolidated market liquidity.</li>' : '');
  $('signal-events').innerHTML = summary.signals.slice().reverse().map(e => `<div class="event-row"><time>${e.time}</time><span class="${e.direction}">${escapeHtml(e.label)} ${e.direction === 'bullish' ? 'up' : 'down'}</span><small>${e.provisional ? 'Provisional' : e.held ? 'Held' : 'Failed'}</small></div>`).join('') || '<div class="empty">No crosses or range breaks in the last 10 sessions.</div>';
  const vwap = data.avwap;
  $('avwap-value').textContent = price(vwap?.value);
  $('anchor-info').textContent = vwap?.anchor?.available ? `${vwap.anchor.date} · ${vwap.method}` : vwap?.anchor?.reason || 'Anchored VWAP unavailable';
  $('anchor-info').title = 'A traded-price average, not the cost basis of current holders. Scores always use the confirmed swing-high anchor.';
  $('anchor-scope').textContent = (vwap?.anchor?.mode === 'first_bar' ?
    'Starts at the earliest bar supplied by the feed, not a verified IPO date. Older listings may have earlier history outside the fetched window. ' : '') +
    'Chart anchor only; scoring uses the confirmed 6-month swing high.';
  const context = [scored ? `<span class="${assessment.direction}">Chart ${assessment.score.toFixed(1)} / 100 · ${escapeHtml(assessment.direction)}</span><span>Bullish ${assessment.bullish_score.toFixed(1)} · Bearish ${assessment.bearish_score.toFixed(1)}</span><span>${escapeHtml(setup)}</span>` : `<span class="caution">${escapeHtml(assessment?.reason || 'Chart score unavailable.')}</span>`];
  if (vwap?.value) context.push(`<span class="${vwap.distance_pct >= 0 ? 'positive' : 'negative'}">${escapeHtml(vwap.state)} ${signed(vwap.distance_pct)} · ${escapeHtml(vwap.slope)}</span>`);
  if (summary.discovery) context.push(`<span>${escapeHtml(summary.discovery.state)}${summary.discovery.high_52w ? ` · Prior 52W $${price(summary.discovery.high_52w)}` : ''}</span>`);
  const volatility = summary.volatility;
  $('squeeze-value').textContent = volatility?.available ? `${volatility.squeeze.toUpperCase()} · Momentum ${price(volatility.momentum)}` : 'Unavailable';
  $('atr-value').textContent = Number.isFinite(volatility?.atr) ? `$${price(volatility.atr)} · ${signed(volatility.atr_change5_pct)} vs 5 sessions ago` : 'Unavailable';
  if (volatility?.available) context.push(`<span>BB width ${price(volatility.bb_width_pct)}%${volatility.bb_narrow ? ' · narrow' : ''}${volatility.bb_contracting ? ' · contracting' : ''}</span><span>Squeeze ${escapeHtml(volatility.squeeze)} · ATR ${price(volatility.atr)}</span>`);
  if (summary.next_earnings) context.push(`<span class="caution">Earnings ${escapeHtml(summary.next_earnings.date)}</span>`);
  else context.push('<span class="caution">Upcoming earnings unconfirmed</span>');
  if (vwap?.calendar_status && vwap.calendar_status !== 'available') context.push('<span class="caution">Earnings-anchor calendar incomplete</span>');
  for (const warning of summary.warnings) context.push(`<span class="caution">${escapeHtml(warning)}</span>`);
  if (data.feed === 'iex') context.push('<span class="caution">IEX-only volume</span>');
  $('quick-context').innerHTML = context.join('');
  renderRankings();
}

async function selectSymbol(symbol) {
  symbol = symbol.trim().toUpperCase();
  if (!/^[A-Z]{1,5}(?:[.-][A-Z])?$/.test(symbol)) {
    $('chart-state').hidden = false;
    $('chart-state').textContent = 'Enter a valid ticker symbol.';
    return;
  }
  const generation = ++state.generation;
  state.controller?.abort();
  state.controller = new AbortController();
  const {signal} = state.controller;
  if (symbol !== state.symbol) {
    const preference = saved(`kenny.daily.anchor.${symbol}`, null);
    const modes = ['swing_high','swing_low','earnings','ytd','custom','first_bar'];
    state.anchor = modes.includes(preference?.mode) ? preference.mode : 'swing_high';
    state.anchorDate = typeof preference?.date === 'string' ? preference.date : '';
  }
  $('anchor-mode').value = state.anchor;
  $('anchor-date').value = state.anchorDate;
  $('anchor-date').hidden = state.anchor !== 'custom';
  state.symbol = symbol;
  drawRange?.(null);
  $('add-level').disabled = true;
  $('manage-levels').disabled = true;
  priceLevels?.disarm();
  priceLevels?.redraw();
  displayData = null;
  $('company-name').textContent = '';
  request(`/api/technicals/company/${encodeURIComponent(symbol)}`,{signal}).then(company=>{
    if (generation === state.generation) $('company-name').textContent = company.name || '';
  }).catch(()=>{});
  state.chartData = null;
  $('wave-context').textContent = '';
  $('wave-details').hidden = true;
  renderTradePlan(null);
  state.earnings = [];
  for (const panel of Object.values(panels)) { panel.series.setData([]); panel.timeline.setData([]); if (panel.dots) {panel.dots.setData([]);panel.dots.setMarkers([]);} }
  for (const id of ['squeeze-value','atr-value','squeeze-hover','atr-hover']) $(id).textContent = '';
  $('symbol-input').value = symbol;
  $('chart-symbol').textContent = symbol;
  for (const id of ['last-price','day-change','as-of','crosshair-info','score-breakdown','signal-events','earnings-list','risk-flags','quick-context','avwap-value','anchor-info','anchor-scope','score-readout']) $(id).textContent = '';
  for (const w of [20,50,200]) $(`ma${w}-value`).textContent = '--';
  $('total-score').textContent = '-- / 100';
  $('score-context').textContent = 'Loading...';
  $('evidence-summary').textContent = 'Loading score evidence...';
  $('earnings-state').textContent = 'Loading earnings...';
  $('chart-state').hidden = false;
  $('chart-state').textContent = 'Loading daily history...';
  persist('kenny.daily.symbol', symbol);
  renderRankings();
  try {
    const data = await cachedChart(symbol);
    if (generation !== state.generation) return;
    state.chartData = data;
    renderSummary(data);
    if (chart && data.bars.length) {
      drawChartData(data);
      fitChart();
      $('chart-state').hidden = true;
      prefetchNext();
    } else {
      $('chart-state').textContent = chart ? 'No candles in this date range.' : 'Chart library unavailable. Reload to retry.';
    }
    const calendar = await request(`/api/technicals/earnings/${encodeURIComponent(symbol)}?years=${state.years}`, {signal});
    if (generation !== state.generation) return;
    state.earnings = calendar.events;
    $('earnings-state').textContent = `Earnings: ${calendar.status} · ${calendar.events.length} dates`;
    $('earnings-state').title = calendar.message;
    const lastDate = data.bars.at(-1)?.time || '';
    const upcoming = calendar.events.filter(e => e.date > lastDate);
    const historical = calendar.events.filter(e => e.date <= lastDate).slice().reverse();
    $('earnings-list').innerHTML = [...upcoming,...historical].map(e => `<div class="event-row"><time>${e.date}</time><span>${escapeHtml(hourLabel(e.hour))}</span><small>${escapeHtml(e.status)}</small></div>`).join('') || `<div class="empty">${escapeHtml(calendar.message)} No dates returned.</div>`;
    if (calendar.status !== 'available') $('risk-flags').insertAdjacentHTML('beforeend', `<li>${escapeHtml(calendar.message)}</li>`);
    // Earnings can arrive after the user has already zoomed into a range.
    const viewport = chart?.timeScale().getVisibleLogicalRange();
    const zoomed = viewport && viewport.to - viewport.from < (displayData || data).bars.length - 1;
    updateMarkers();
    if (zoomed) chart.timeScale().setVisibleLogicalRange(viewport);
    else fitChart();
  } catch (error) {
    if (generation !== state.generation || error.name === 'AbortError') return;
    if (state.chartData) {
      $('earnings-state').textContent = 'Earnings unavailable';
      $('earnings-list').textContent = error.message;
    } else {
      $('chart-state').hidden = false;
      $('chart-state').textContent = error.message;
      $('score-context').textContent = 'Chart unavailable';
      $('evidence-summary').textContent = 'Score unavailable · Chart refresh failed';
      $('earnings-state').textContent = 'Earnings not loaded';
    }
  }
}

function moveSelection(delta) {
  const symbols = navigationSymbols();
  const i = symbols.indexOf(state.symbol);
  const next = symbols[i + delta];
  if (next) selectSymbol(next);
}

async function init() {
  const openTicker = symbol => {
    state.reviewActive = false;
    renderRankings();
    selectSymbol(symbol);
  };
  const holdings = initTechnicalWatchlist({request, escapeHtml, selectSymbol:openTicker, currentSymbol:() => state.symbol});
  initRadar({request, holdings, selectSymbol:openTicker, esc:escapeHtml});
  let reportGeneration = 0;
  async function loadOutcomes() {
    const gen = ++reportGeneration;
    $('outcome-status').textContent = 'Loading outcomes...';
    $('outcome-bands').replaceChildren();
    try {
      const r = await request(`/api/technicals/outcomes?horizon=${$('outcome-horizon').value}&direction=${$('outcome-side').value}&plan=${$('outcome-plan').value}`);
      if (gen !== reportGeneration) return;
      const n = r.groups.reduce((a,g)=>a+g.matured,0);
      $('outcome-status').textContent = [r.status, r.latest ? `${r.sessions} captured sessions through ${r.latest}` : 'No completed-session cohort captured yet', r.feed.toUpperCase(), r.version, n ? `${n} measured setups` : 'No mature outcomes for this selection'].join(' · ');
      $('outcome-bands').innerHTML = r.groups.map(g=>`<tr><th scope="row">${escapeHtml(g.band)}</th><td>${g.matured}</td><td>${g.pending}</td><td>${g.missing}</td><td>${g.mean_excess == null ? '--' : `${g.mean_excess > 0 ? '+' : ''}${g.mean_excess.toFixed(2)} pp`}</td></tr>`).join('');
    } catch(error) {
      if (gen === reportGeneration) $('outcome-status').textContent = error.message;
    }
  }
  $('open-outcomes').onclick = () => { $('outcomes-dialog').showModal(); loadOutcomes(); };
  $('close-outcomes').onclick = () => $('outcomes-dialog').close();
  for (const id of ['outcome-horizon','outcome-side','outcome-plan']) $(id).onchange = loadOutcomes;
  window.lucide?.createIcons();
  initChart();
  state.interval = saved('kenny.daily.interval','1D') === '1W' ? '1W' : '1D';
  document.querySelectorAll('[data-interval]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.interval===state.interval));
  $('intervals').onclick = event => {
    const value = event.target.closest('[data-interval]')?.dataset.interval;
    if (!value) return;
    state.interval = value; persist('kenny.daily.interval',value);
    document.querySelectorAll('[data-interval]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.interval===value));
    if (state.chartData && chart) { drawChartData(state.chartData); fitChart(); }
  };
  $('auto-price').onchange = () => chart?.priceScale('right').applyOptions({autoScale:$('auto-price').checked});
  $('fullscreen-chart').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.querySelector('.review').requestFullscreen();
    } catch { $('level-status').textContent = 'Full screen unavailable in this browser.'; }
  };
  initTechnicalAlerts({request, escapeHtml, selectSymbol, universe:() => state.universe});
  const storedPicks = saved('kenny.daily.picks',{});
  state.savedPicks = storedPicks && typeof storedPicks === 'object' && !Array.isArray(storedPicks) ? storedPicks : {};
  const savedYears = Number(saved('kenny.daily.years',1));
  state.years = [1,2,3,4,5].includes(savedYears) ? savedYears : 1;
  document.querySelectorAll('[data-years]').forEach(button => button.setAttribute('aria-pressed',Number(button.dataset.years) === state.years));
  $('rankings').addEventListener('click', e => { const row = e.target.closest('[data-symbol]'); if (row) selectSymbol(row.dataset.symbol); });
  $('symbol-form').addEventListener('submit', e => { e.preventDefault(); selectSymbol($('symbol-input').value); });
  $('rescan').addEventListener('click', scan);
  $('previous').addEventListener('click', () => moveSelection(-1));
  $('next').addEventListener('click', () => moveSelection(1));
  $('fit-chart').addEventListener('click', fitChart);
  $('start-review').addEventListener('click',startReview);
  $('review-done').addEventListener('click',() => recordReview('reviewed'));
  $('review-save').addEventListener('click',() => recordReview('saved'));
  $('review-pass').addEventListener('click',() => recordReview('passed'));
  $('end-review').addEventListener('click',() => {state.reviewActive=false;renderRankings();});
  $('save-pick').addEventListener('click',savePick);
  $('saved-only').addEventListener('click',() => {state.savedOnly=!state.savedOnly;$('saved-only').setAttribute('aria-pressed',state.savedOnly);renderRankings();});
  $('show-avwap').addEventListener('change',() => avwapSeries?.applyOptions({visible:$('show-avwap').checked}));
  for (const name of ['bollinger','donchian','keltner']) $(`show-${name}`).addEventListener('change',() => {
    for (const series of Object.values(bands[name] || {})) series.applyOptions({visible:$(`show-${name}`).checked});
  });
  for (const name of ['squeeze','atr']) $(`show-${name}`).addEventListener('change',() => { $(`${name}-panel`).hidden = !$(`show-${name}`).checked; });
  function changeAnchor() {
    state.anchor = $('anchor-mode').value;
    if (state.anchor === 'custom' && !$('anchor-date').value) $('anchor-date').value = state.chartData?.avwap?.anchor?.date || state.chartData?.bars[0]?.time || '';
    state.anchorDate = $('anchor-date').value;
    $('anchor-date').hidden = state.anchor !== 'custom';
    if (state.anchor === 'custom' && !state.anchorDate) {
      $('anchor-info').textContent = 'Choose an anchor date.';
      avwapSeries?.setData([]);
      $('avwap-value').textContent = '--';
      return;
    }
    if (state.symbol) {
      persist(`kenny.daily.anchor.${state.symbol}`, {mode:state.anchor,date:state.anchorDate});
      selectSymbol(state.symbol);
    }
  }
  $('anchor-mode').addEventListener('change',changeAnchor);
  $('anchor-date').addEventListener('change',changeAnchor);
  document.addEventListener('keydown',event => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target.closest('input,textarea,select,[contenteditable=true]') || document.querySelector('dialog[open]')) return;
    if (event.key === 'ArrowRight') {event.preventDefault();moveSelection(1);}
    if (event.key === 'ArrowLeft') {event.preventDefault();moveSelection(-1);}
    if (state.reviewActive && ['d','s','x'].includes(event.key.toLowerCase())) {
      event.preventDefault();recordReview({d:'reviewed',s:'saved',x:'passed'}[event.key.toLowerCase()]);
    }
  });
  for (const id of ['signal-filter','min-score','recent-only']) $(id).addEventListener('change', renderRankings);
  $('directions').addEventListener('click', e => {
    const button = e.target.closest('[data-direction]'); if (!button) return;
    state.direction = button.dataset.direction;
    document.querySelectorAll('[data-direction]').forEach(b => b.setAttribute('aria-pressed', b === button));
    renderRankings();
  });
  $('years').addEventListener('click', e => {
    const button = e.target.closest('[data-years]'); if (!button) return;
    state.years = Number(button.dataset.years);
    persist('kenny.daily.years',state.years);
    document.querySelectorAll('[data-years]').forEach(b => b.setAttribute('aria-pressed',b === button));
    if (state.symbol) selectSymbol(state.symbol);
  });
  document.querySelectorAll('[data-average]').forEach(input => input.addEventListener('change', () => averages[input.dataset.average]?.applyOptions({visible:input.checked})));
  for (const id of ['show-events','show-earnings','show-wave']) $(id).addEventListener('change', updateMarkers);
  function editCustom() { $('universe-input').value = saved('kenny.daily.universe',state.defaults).join(', '); $('universe-error').textContent = ''; $('universe-dialog').showModal(); }
  function changeUniverse(key,symbols) {
    universeKey = key; state.universe = symbols; state.items = []; state.reviewActive = false; lastWideScan = 0;
    $('universe-select').value = key; persist('kenny.daily.universeKey',key); scan();
  }
  $('universe-select').addEventListener('change',e=>{
    if (e.target.value === 'custom') {e.target.value = universeKey; editCustom();}
    else changeUniverse(e.target.value,e.target.value === 'starter' ? state.defaults : []);
  });
  $('edit-universe').addEventListener('click', editCustom);
  $('close-universe').addEventListener('click', () => $('universe-dialog').close());
  $('default-universe').addEventListener('click', () => { $('universe-input').value = state.defaults.join(', '); });
  $('universe-form').addEventListener('submit', e => {
    e.preventDefault();
    const symbols = [...new Set($('universe-input').value.trim().toUpperCase().split(/[\s,;]+/))];
    if (!symbols.length || symbols.length > 100 || symbols.some(s => !/^[A-Z]{1,5}(?:[.-][A-Z])?$/.test(s))) {
      $('universe-error').textContent = 'Enter 1 to 100 valid ticker symbols.'; return;
    }
    persist('kenny.daily.universe',symbols);
    $('universe-dialog').close();
    changeUniverse('custom',symbols);
  });
  try {
    const config = await request('/api/technicals/config');
    state.defaults = config.default_symbols;
    const stored = saved('kenny.daily.universe', null);
    const hasCustom = Array.isArray(stored) && stored.length && stored.length <= 100;
    const preferred = saved('kenny.daily.universeKey',hasCustom ? 'custom' : config.default_universe || 'starter');
    universeKey = ['sp500','nasdaq100','starter','custom'].includes(preferred) ? preferred : 'starter';
    state.universe = isIndex() ? [] : universeKey === 'custom' && hasCustom ? stored : state.defaults;
    $('universe-select').value = universeKey;
    renderRankings();
    if (!config.history_configured) {
      $('scan-status').textContent = 'Daily history unavailable: configure Alpaca credentials on the server.';
      $('scan-status').classList.add('error');
      $('chart-state').textContent = 'Alpaca daily-history connection is not configured.';
      return;
    }
    const last = saved('kenny.daily.symbol', '');
    if (typeof last === 'string' && last) selectSymbol(last);
    scan();
    setInterval(refreshDaily, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDaily(); });
  } catch (error) {
    $('scan-status').textContent = error.message;
    $('scan-status').classList.add('error');
  }
}

if (typeof module !== 'undefined') module.exports = {filteredItems, chartMarkers, hourLabel, escapeHtml, reviewQueue, scoreExplanation, scoreLedger};
else init();
