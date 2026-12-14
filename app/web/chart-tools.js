'use strict';

function weekStart(value) {
  const date = new Date(value + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0,10);
}

function weeklyChartData(data) {
  // Aggregate only the displayed candles; all studies retain their daily computation.
  const weeks = new Map();
  for (const bar of data.bars) {
    const time = weekStart(bar.time), existing = weeks.get(time);
    if (!existing) weeks.set(time,{...bar,time});
    else Object.assign(existing,{high:Math.max(existing.high,bar.high),low:Math.min(existing.low,bar.low),
      close:bar.close,volume:existing.volume+bar.volume});
  }
  const sample = rows => [...new Map((rows || []).map(row=>[weekStart(row.time),{...row,time:weekStart(row.time)}])).values()];
  const studies = {};
  for (const [key,value] of Object.entries(data.studies || {})) {
    studies[key] = Array.isArray(value) ? sample(value) :
      Object.fromEntries(Object.entries(value).map(([k,rows])=>[k,sample(rows)]));
  }
  return {...data,bars:[...weeks.values()],studies,
    averages:Object.fromEntries(Object.entries(data.averages).map(([k,rows])=>[k,sample(rows)])),
    avwap:data.avwap ? {...data.avwap,points:sample(data.avwap.points),
      anchor:{...data.avwap.anchor,date:data.avwap.anchor?.date ? weekStart(data.avwap.anchor.date) : null}} : null,
    events:data.events.map(event=>({...event,time:weekStart(event.time)})),
    elliott:data.elliott ? {...data.elliott,pivots:sample(data.elliott.pivots)} : null};
}

function detectTradingRange(bars) {
  // Test the latest price against an already established range. Today's
  // wick or breakout must not move the boundaries it is being tested against.
  const latest = bars.at(-1);
  if (!Number.isFinite(latest?.close) || latest.close <= 0) return null;
  for (const days of [60,40,20]) {
    if (bars.length <= days) continue;
    const sample = bars.slice(-days-1,-1);
    if (sample.some(b=>![b.high,b.low,b.close].every(Number.isFinite) ||
      b.low<=0 || b.high<b.close || b.low>b.close)) continue;
    const upper = Math.max(...sample.map(b=>b.high)), lower = Math.min(...sample.map(b=>b.low));
    const width = upper-lower;
    const moves = sample.map((b,i)=>{
      const prev = sample[i-1]?.close ?? b.close;
      return Math.max(b.high,prev)-Math.min(b.low,prev);
    }).sort((a,b)=>a-b);
    const typical = (moves[days/2-1]+moves[days/2])/2;
    if (!width || width > 6*typical) continue;
    const mean = rows => rows.reduce((sum,b)=>sum+b.close,0)/rows.length;
    if (Math.abs(mean(sample.slice(days/2))-mean(sample.slice(0,days/2))) > width*.3) continue;
    const retested = test => sample.findLastIndex(test)-sample.findIndex(test) >= Math.ceil(days/4);
    const tolerance = width*.15;
    if (!retested(b=>b.low <= lower+tolerance) || !retested(b=>b.high >= upper-tolerance)) continue;
    return {days,upper,lower,start:sample[0].time,end:latest.time,
      position:latest.close > upper ? 'Above range' : latest.close < lower ? 'Below range' : 'In range'};
  }
  return null;
}

function initRangeLines({chart,openLevel,price,saved,persist}) {
  const toggle = document.getElementById('auto-range');
  const status = document.getElementById('range-status');
  const preference = 'kenny.daily.autoRange';
  toggle.checked = saved(preference,true) !== false;
  let active = null, weekly = false, provisional = false, empty = '';
  const displayTime = day => weekly ? weekStart(day) : day;
  document.getElementById('focus-range').onclick = () => {
    if (!active || !toggle.checked) return;
    const scale = chart.timeScale();
    const from = scale.timeToCoordinate(displayTime(active.start));
    const to = scale.timeToCoordinate(displayTime(active.end));
    if (from == null || to == null) return;
    const first = scale.coordinateToLogical(from), last = scale.coordinateToLogical(to);
    if (first == null || last == null) return;
    chart.priceScale('right').applyOptions({autoScale:true});
    document.getElementById('auto-price').checked = true;
    scale.setVisibleLogicalRange({from:first-Math.ceil((last-first)*.25),to:last+3});
  };
  const edges = ['lower','upper'].map((key,i)=>{
    const button = document.getElementById('range-'+key);
    const label = i ? 'Resistance' : 'Support';
    const series = chart.addLineSeries({color:i?'#ffac78':'#62ded8',lineWidth:2,lineStyle:2,
      priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,autoscaleInfoProvider:()=>null});
    button.onclick = () => {
      if (active && toggle.checked) openLevel(active[key],label+' · '+active.days+'-session range from '+active.start);
    };
    return {button,label,series,key};
  });
  function render() {
    const show = active && toggle.checked;
    document.getElementById('range-actions').hidden = !show;
    for (const {button,label,series,key} of edges) {
      const points = show ? [active.start,active.end].map(time=>({time:displayTime(time),value:active[key]})) : [];
      series.setData(points);
      button.textContent = show ? label+' $'+price(active[key]) : '';
    }
    status.textContent = !toggle.checked ? '' : show ?
      active.position+' · '+active.days+' sessions'+(provisional?' · Provisional':'') : empty;
    status.title = show ? 'Range since '+active.start : '';
  }
  toggle.onchange = () => {persist(preference,toggle.checked);render();};
  return (data,interval) => {
    active = data ? detectTradingRange(data.bars) : null;
    weekly = interval === '1W';
    provisional = data?.summary?.provisional;
    empty = !data ? '' : data.bars.length<21 ? 'Range needs 21 daily bars' : 'No clear range';
    render();
  };
}

function localDay(date) {
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
}

function initPriceLevels({chart,candles,symbol,esc}) {
  const el = id => document.getElementById(id);
  let armed = false, lines = [], editing = null, editingSymbol = '', entries = [], unreadable = false;
  const key = ticker => 'kenny.daily.levels.v1.' + ticker;
  const levelDate = r => r.date || localDay(new Date(r.created));
  function read(ticker) {
    const rows = JSON.parse(localStorage.getItem(key(ticker)) || '[]');
    if (!Array.isArray(rows) || rows.length > 100 || rows.some(r=>!r || typeof r.id !== 'string' ||
      !Number.isFinite(r.price) || r.price <= 0 || typeof r.note !== 'string' ||
      typeof r.created !== 'string' || !Number.isFinite(Date.parse(r.created)))) throw new Error('Saved levels could not be read; nothing was overwritten.');
    return rows;
  }
  function write(rows) {
    localStorage.setItem(key(editingSymbol),JSON.stringify(rows));
  }
  function redraw() {
    lines.forEach(line=>candles.removePriceLine(line)); lines = [];
    el('level-count').textContent = '';
    try {
      const rows = read(symbol());
      el('level-count').textContent = rows.length ? '('+rows.length+')' : '';
      for (const row of rows) lines.push(candles.createPriceLine({price:row.price,
        color:'#edb85e',lineWidth:2,lineStyle:0,axisLabelVisible:true,
        title:row.note.split(' · ')[0].slice(0,18)}));
    } catch { el('level-status').textContent = 'Saved levels unavailable in this browser.'; }
  }
  function disarm() {
    armed = false; el('add-level').setAttribute('aria-pressed','false');
    el('daily-chart').style.cursor = '';
    el('level-status').textContent = '';
  }
  function list() {
    el('level-list').innerHTML = entries.map(r=>`<div class="saved-level"><div><strong>$${r.price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4})} · ${esc(levelDate(r))}</strong><div>${esc(r.note)}</div><small>Created ${esc(new Date(r.created).toLocaleString())}${r.updated ? ` · Edited ${esc(new Date(r.updated).toLocaleString())}` : ''}</small></div><button type="button" class="icon-button" data-edit-level="${esc(r.id)}" title="Edit level" aria-label="Edit level"><i data-lucide="pencil"></i></button><button type="button" class="icon-button" data-delete-level="${esc(r.id)}" title="Delete level" aria-label="Delete level"><i data-lucide="trash-2"></i></button></div>`).join('') || '<p>No saved lines.</p>';
    window.lucide?.createIcons();
  }
  function open(value,note='') {
    disarm(); editing = null; editingSymbol = symbol();
    if (!editingSymbol) return;
    el('levels-title').textContent = editingSymbol + ' price levels';
    el('level-price').value = value ? Number(value.toFixed(4)) : '';
    el('level-date').value = localDay(new Date());
    el('level-note').value = note;
    el('level-error').textContent = '';
    try { entries = read(editingSymbol); unreadable = false; }
    catch(error) { entries = []; unreadable = true; el('level-error').textContent = error.message; }
    el('save-level').disabled = unreadable;
    list(); el('levels-dialog').showModal();
    el(value?'level-note':'level-price').focus();
  }
  el('add-level').onclick = () => {
    if (!candles.data().length) return;
    if (armed) { disarm(); return; }
    armed = true; el('add-level').setAttribute('aria-pressed','true');
    el('daily-chart').style.cursor = 'crosshair';
    el('level-status').textContent = 'Choose a price on the chart; Esc to cancel.';
  };
  el('manage-levels').onclick = () => open(null);
  chart.subscribeClick(event=>{
    if (!armed || !event.point) return;
    const value = candles.coordinateToPrice(event.point.y);
    if (Number.isFinite(value) && value > 0) open(value);
  });
  document.addEventListener('keydown',event=>{if(event.key === 'Escape') disarm();});
  el('close-levels').onclick = () => el('levels-dialog').close();
  el('level-form').onsubmit = event => {
    event.preventDefault();
    const value = Number(el('level-price').value), note = el('level-note').value.trim();
    const date = el('level-date').value;
    try {
      if (unreadable) throw new Error('Reload before changing unavailable levels.');
      if (!Number.isFinite(value) || value <= 0 || !note || note.length > 200) throw new Error('Enter a positive price and a note up to 200 characters.');
      const current = read(editingSymbol);
      if (editing && !current.some(r=>r.id === editing)) throw new Error('Level was removed in another tab. Reopen levels.');
      if (!editing && current.length >= 100) throw new Error('Maximum 100 levels per ticker.');
      const now = new Date().toISOString();
      const next = editing ? current.map(r=>r.id === editing ? {...r,price:value,date,note,updated:now} : r) :
        [...current,{id:crypto.randomUUID(),price:value,date,note,created:now}];
      write(next); entries = next; redraw(); el('levels-dialog').close();
    } catch(error) { el('level-error').textContent = error.message; }
  };
  el('level-list').onclick = event => {
    const edit = event.target.closest('[data-edit-level]')?.dataset.editLevel;
    const remove = event.target.closest('[data-delete-level]')?.dataset.deleteLevel;
    if (edit) {
      const row = entries.find(r=>r.id === edit);
      editing = edit; el('level-price').value = row.price; el('level-note').value = row.note;
      el('level-date').value = levelDate(row);
      el('level-note').focus();
    } else if (remove) {
      try {
        const next = read(editingSymbol).filter(r=>r.id !== remove);
        write(next); entries = next;
        if (editing === remove) { editing = null; el('level-price').value=''; el('level-note').value=''; el('level-date').value=localDay(new Date()); }
        list(); redraw();
      } catch(error) { el('level-error').textContent = error.message; }
    }
  };
  window.addEventListener('storage',event=>{if(event.key === key(symbol())) redraw();});
  return {redraw,disarm,open};
}

if (typeof module !== 'undefined') module.exports = {weekStart,weeklyChartData,detectTradingRange};
