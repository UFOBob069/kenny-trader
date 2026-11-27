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

function initPriceLevels({chart,candles,symbol,esc}) {
  const el = id => document.getElementById(id);
  let armed = false, lines = [], editing = null, editingSymbol = '', entries = [], unreadable = false;
  const key = ticker => 'kenny.daily.levels.v1.' + ticker;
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
    try {
      for (const row of read(symbol())) lines.push(candles.createPriceLine({price:row.price,
        color:'#edb85e',lineWidth:1,lineStyle:2,axisLabelVisible:true,title:row.note.slice(0,40) || 'Saved level'}));
    } catch { el('level-status').textContent = 'Saved levels unavailable in this browser.'; }
  }
  function disarm() {
    armed = false; el('add-level').setAttribute('aria-pressed','false');
    el('daily-chart').style.cursor = '';
    el('level-status').textContent = '';
  }
  function list() {
    el('level-list').innerHTML = entries.map(r=>`<div class="saved-level"><div><strong>$${r.price.toFixed(2)}</strong> ${esc(r.note)}<small>Created ${esc(new Date(r.created).toLocaleString())}${r.updated ? ` · Edited ${esc(new Date(r.updated).toLocaleString())}` : ''}</small></div><button type="button" class="icon-button" data-edit-level="${esc(r.id)}" title="Edit level" aria-label="Edit level"><i data-lucide="pencil"></i></button><button type="button" class="icon-button" data-delete-level="${esc(r.id)}" title="Delete level" aria-label="Delete level"><i data-lucide="trash-2"></i></button></div>`).join('') || '<p>No saved levels.</p>';
    window.lucide?.createIcons();
  }
  function open(value) {
    disarm(); editing = null; editingSymbol = symbol();
    if (!editingSymbol) return;
    el('levels-title').textContent = editingSymbol + ' price levels';
    el('level-price').value = value ? Number(value.toFixed(4)) : '';
    el('level-note').value = '';
    el('level-error').textContent = '';
    try { entries = read(editingSymbol); unreadable = false; }
    catch(error) { entries = []; unreadable = true; el('level-error').textContent = error.message; }
    el('save-level').disabled = unreadable;
    list(); el('levels-dialog').showModal();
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
    try {
      if (unreadable) throw new Error('Reload before changing unavailable levels.');
      if (!Number.isFinite(value) || value <= 0 || !note || note.length > 200) throw new Error('Enter a positive price and a note up to 200 characters.');
      const current = read(editingSymbol);
      if (editing && !current.some(r=>r.id === editing)) throw new Error('Level was removed in another tab. Reopen levels.');
      if (!editing && current.length >= 100) throw new Error('Maximum 100 levels per ticker.');
      const now = new Date().toISOString();
      const next = editing ? current.map(r=>r.id === editing ? {...r,price:value,note,updated:now} : r) :
        [...current,{id:crypto.randomUUID(),price:value,note,created:now}];
      write(next); entries = next; redraw(); el('levels-dialog').close();
    } catch(error) { el('level-error').textContent = error.message; }
  };
  el('level-list').onclick = event => {
    const edit = event.target.closest('[data-edit-level]')?.dataset.editLevel;
    const remove = event.target.closest('[data-delete-level]')?.dataset.deleteLevel;
    if (edit) {
      const row = entries.find(r=>r.id === edit);
      editing = edit; el('level-price').value = row.price; el('level-note').value = row.note;
      el('level-note').focus();
    } else if (remove) {
      try {
        const next = read(editingSymbol).filter(r=>r.id !== remove);
        write(next); entries = next;
        if (editing === remove) { editing = null; el('level-price').value=''; el('level-note').value=''; }
        list(); redraw();
      } catch(error) { el('level-error').textContent = error.message; }
    }
  };
  window.addEventListener('storage',event=>{if(event.key === key(symbol())) redraw();});
  return {redraw,disarm};
}

if (typeof module !== 'undefined') module.exports = {weekStart,weeklyChartData};
