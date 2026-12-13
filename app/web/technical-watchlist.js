'use strict';

const watchPrice = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:6});

function parseWatchlist(text) {
  const symbols = [...new Set(text.trim().toUpperCase().split(/[\s,;]+/).filter(Boolean))];
  if (symbols.length > 100 || symbols.some(s => !/^[A-Z]{1,5}(?:[.-][A-Z])?$/.test(s))) {
    throw new Error('Enter up to 100 valid tickers separated by spaces or commas.');
  }
  return symbols;
}

function watchlistFresh(item, scan, now) {
  const current = item.current_day;
  if (!current || !item.as_of || !Number.isFinite(item.close) || item.close <= 0) return false;
  const recent = (timestamp, seconds) => {
    const age = now - Date.parse(timestamp);
    return age >= -5000 && age <= seconds * 1000;
  };
  if (!recent(current.fetched_at,120)) return false;
  if (item.provisional) {
    return current.status === 'provisional' && item.as_of === current.date &&
      (scan.session !== 'regular' || recent(current.trade_at,900));
  }
  const days = (Date.parse(current.date) - Date.parse(item.as_of)) / 86400000;
  return ['pre','closed'].includes(scan.session) && current.status === 'not_returned' &&
    item.as_of === scan.benchmark_as_of && days >= 1 && days <= 5;
}

function watchlistVerdict(item, {holding=false, stop=null, status='ready', error='', scan, now=Date.now()} = {}) {
  const blank = {tone:'muted',score:null,label:'Score',direction:'',attention:false,issue:true,data:'Not loaded'};
  if (status === 'loading') return {...blank,action:'Loading',issue:false,reason:'Fetching current chart data.'};
  if (status === 'error') return {...blank,action:'Data error',reason:error || 'Refresh failed. Retry; no action is verified.'};
  if (status === 'stale') return {...blank,action:'Refresh needed',data:'Stale',reason:'Refresh overdue; action not verified.'};
  if (!item) return {...blank,action:'No data',reason:'The feed returned no assessment for this ticker.'};
  if ((scan && !watchlistFresh(item,scan,now)) || item.current_day?.status === 'unavailable' || (item.warnings || []).some(w => /stale daily history|current-day data missing/i.test(w))) {
    return {...blank,action:'Refresh needed',data:'Incomplete',reason:'Current data not verified. Refresh before reviewing a setup.'};
  }
  const chart = item?.chart_assessment;
  // A personal long-position stop can be evaluated even before a full score exists.
  if (holding && Number.isFinite(stop) && stop > 0 && Number.isFinite(item.close) && item.close > 0 && item.close <= stop) {
    const scored = chart?.available && Number.isFinite(chart.score);
    const setup = scored && item.eligible && Number.isFinite(item.score);
    return {...blank,action:'Stop breached',exit:'stop',tone:'bearish',attention:true,issue:!scored,data:'Loaded',
      score:scored ? setup ? item.score : chart.score : null,label:setup ? 'Setup' : 'Chart',
      direction:setup ? item.direction : chart?.direction || '',
      reason:`${item.provisional ? 'Latest daily bar' : 'Daily close'} ${watchPrice.format(item.close)} is at/below your ${watchPrice.format(stop)} stop. Review exit; no order placed.`};
  }
  if (!chart?.available || !Number.isFinite(chart.score)) {
    const short = item.history_bars > 0 && item.history_bars < 220;
    return {...blank,action:short ? 'More history' : 'No score',data:item.history_bars > 0 ? 'Loaded' : 'Incomplete',
      reason:short ? `${item.history_bars} / 220 daily bars. Chart loaded; full score needs more history.` : chart?.reason || 'Full score could not be calculated.'};
  }
  const setup = item.eligible && Number.isFinite(item.score);
  const score = setup ? item.score : chart.score;
  const label = setup ? 'Setup' : 'Chart';
  const plan = item.readiness;
  const side = item.direction;
  const base = {score,label,direction:setup ? side : chart.direction || '',attention:false,issue:false,data:'Loaded'};
  if (holding && setup && side === 'bearish' && score >= 50 && item.trigger?.held === true && item.provisional === false) {
    return {...base,action:'Review exit',exit:'technical',tone:'bearish',attention:true,
      reason:`Confirmed ${item.trigger.label || 'breakdown'} still holds on a completed daily bar. Review your exit; no order placed.`};
  }
  if (holding && base.direction === 'bearish') {
    return {...base,action:'Caution',tone:'hold',
      reason:item.provisional ? 'Bearish evidence is provisional; a completed-bar breakdown is not confirmed.' :
        'Bearish evidence, but no qualifying confirmed breakdown. Review your stop; a low score alone is not a sell signal.'};
  }
  if (setup && score >= 50 && plan?.status === 'conditional' && ['bullish','bearish'].includes(side)) {
    return {...base,action:side === 'bullish' ? holding ? 'Holding firm' : 'Review entry' : 'Avoid entry',
      attention:side === 'bullish' && !holding,tone:side === 'bullish' ? 'bullish' : 'hold',
      reason:`Conditional ${item.trigger?.label || 'setup'}; ${holding ? 'not an instruction to add.' : side === 'bullish' ? 'check chart entry and stop.' : 'not a long entry signal.'}${item.provisional ? ' Provisional.' : ''}`};
  }
  const reasons = plan?.reasons?.join(' ');
  if (holding && !setup && chart.direction === 'bullish' && chart.score >= 50) {
    return {...base,action:'Holding firm',tone:'bullish',
      reason:`Constructive bullish chart evidence; no new entry signal.${item.provisional ? ' Provisional.' : ''}`};
  }
  if (!item.trigger || score < 50) {
    return {...base,action:holding ? 'Monitor' : 'Wait',tone:'hold',
      reason:item.trigger && score < 50 ? `${score.toFixed(1)} setup score; entry plans need at least 50. Data loaded successfully.` :
        'No recent held breakout or breakdown. Data loaded successfully.'};
  }
  if (!plan || plan.status === 'unavailable') {
    return {...base,action:'Plan blocked',tone:'muted',issue:true,reason:reasons || 'Entry plan could not be verified.'};
  }
  return {...base,action:holding ? 'Monitor' : 'Wait',tone:'hold',
    reason:reasons || 'Entry conditions are not met.'};
}

function initTechnicalWatchlist({request, escapeHtml:esc, selectSymbol, currentSymbol}) {
  const el = id => document.getElementById(id);
  const key = 'kenny.daily.pinned.v2', legacyKey = 'kenny.daily.pinned.v1';
  let symbols = [], rows = [], generation = 0, controller, busy = false, checked = 0;
  let scan = {};
  let problem = '', editing = false, holdings = [], stops = {}, draftStops = {}, draftHoldings = new Set();
  const validStops = (values, owned) => Object.fromEntries(owned.filter(s=>Number.isFinite(values?.[s]) && values[s]>0).map(s=>[s,values[s]]));
  new ResizeObserver(entries => {
    document.documentElement.style.setProperty('--pinned-height', `${entries[0].target.getBoundingClientRect().height}px`);
  }).observe(document.querySelector('.pinned-watchlist'));
  try {
    const stored = JSON.parse(localStorage.getItem(key) || 'null') ||
      {symbols:JSON.parse(localStorage.getItem(legacyKey) || '[]'),holdings:[]};
    if (!Array.isArray(stored.symbols) || stored.symbols.some(s => typeof s !== 'string') || !Array.isArray(stored.holdings)) throw new Error();
    symbols = parseWatchlist(stored.symbols.join(' '));
    holdings = symbols.filter(s=>stored.holdings.includes(s));
    stops = validStops(stored.stops,holdings);
  } catch { problem = 'Saved watchlist could not be read. Edit the list to replace it.'; }

  function render() {
    const stale = checked && Date.now() - checked > 120000;
    const assessments = symbols.map(symbol=>{
      const item = rows.find(row=>row.symbol===symbol);
      const status = problem ? 'error' : stale ? 'stale' : !item && busy ? 'loading' : 'ready';
      const holding = holdings.includes(symbol);
      return {symbol,item,holding,v:watchlistVerdict(item,{holding,stop:stops[symbol],status,error:problem,scan})};
    });
    el('watchlist-status').textContent = problem || (busy ? 'Updating...' : symbols.length ?
      `${symbols.length} pinned${checked ? ` · Checked ${new Date(checked).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}` : ''}${stale ? ' · Refresh overdue' : ''}` : 'No pinned stocks');
    el('watchlist-counts').innerHTML = symbols.length ? [['bearish','exit review'],['hold','caution'],['bullish','constructive'],['muted','unknown']]
      .map(([tone,label])=>`<span class="signal-count signal-${tone}">${assessments.filter(a=>a.v.tone===tone).length} ${label}</span>`).join('') : '';
    el('refresh-watchlist').disabled = busy || !symbols.length;
    const filter = el('watchlist-view').value;
    const priority = a => a.v.exit === 'stop' ? 0 : a.v.exit ? 1 : 2;
    const owned = assessments.filter(a=>a.holding).sort((a,b)=>priority(a)-priority(b));
    const exits = owned.filter(a=>a.v.exit);
    const banner = el('watchlist-exit');
    banner.hidden = !exits.length;
    const lead = exits[0];
    let message = '';
    if (lead) {
      const detail = lead.v.exit === 'stop' ?
        `${watchPrice.format(lead.item.close)} / stop ${watchPrice.format(stops[lead.symbol])}` :
        lead.item.trigger.label || 'Bearish trigger';
      message = `${lead.symbol} · ${lead.v.action.toUpperCase()} · ${detail}${exits.length>1 ? ' · +'+(exits.length-1)+' more' : ''}`;
    }
    if (banner.textContent !== message) banner.textContent = message;
    const matches = ({v}) => filter==='all' || (filter==='exits' ? v.exit : filter==='review' ? v.attention : v.issue);
    function tile({symbol,item,v}) {
      return `<button class="pinned-ticker signal-${v.tone}" data-pinned-symbol="${esc(symbol)}" title="${esc(v.reason)}" aria-label="Open ${esc(symbol)} chart: ${v.action}. ${esc(v.reason)}">
        <span class="pinned-head"><b>${esc(symbol)}</b><strong>${v.action}</strong></span>
        <span class="pinned-score"><b>${v.score == null ? '--' : v.score.toFixed(1)}</b><span>/ 100<br>${v.label}${v.direction ? ` · ${esc(v.direction)}` : ''}</span></span>
        <span class="pinned-reason">${esc(v.reason)}</span>
        <small>${v.data}${v.data === 'Loaded' && item?.as_of ? ` · ${esc(item.as_of)}${item.provisional ? ' · Provisional' : ' · Prior close'}` : ''}</small>
      </button>`;
    }
    const board = el('pinned-tickers');
    const offsets = new Map(Array.from(board.querySelectorAll('.pin-strip'),strip=>[strip.id,strip.scrollLeft]));
    function group(name,list) {
      const visible = list.filter(matches);
      if (!visible.length) return '';
      return `<section class="pin-group" aria-label="${name}"><h3>${name} <span>${visible.length}</span></h3>
        <div class="pin-strip" id="pins-${name.toLowerCase()}">${visible.map(tile).join('')}</div></section>`;
    }
    board.innerHTML = group('Owned',owned) + group('Watching',assessments.filter(a=>!a.holding)) ||
      (symbols.length ? '<span class="watchlist-empty">No tickers match this view.</span>' : '');
    for (const strip of board.querySelectorAll('.pin-strip')) strip.scrollLeft = offsets.get(strip.id) || 0;
  }

  async function refresh() {
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal, id = ++generation;
    if (!symbols.length) { rows = []; busy = false; checked = 0; render(); return; }
    busy = true; problem = ''; render();
    const timeout = setTimeout(() => controller?.signal === signal && controller.abort(), 45000);
    try {
      const result = await request('/api/technicals/scan', {method:'POST', signal,
        headers:{'Content-Type':'application/json'}, body:JSON.stringify({symbols:symbols.join(' ')})});
      if (id !== generation) return;
      if (!Array.isArray(result.items)) throw new Error('Watchlist response unavailable.');
      scan = {session:result.session,benchmark_as_of:result.benchmark_as_of};
      rows = result.items; checked = Date.now();
    } catch (error) {
      if (id !== generation) return;
      rows = []; checked = 0;
      problem = error.name === 'AbortError' ? 'Watchlist refresh timed out. Retry.' : error.message;
    } finally {
      clearTimeout(timeout);
      if (id === generation) { busy = false; render(); }
    }
  }

  function save(next, owned=holdings, values=stops) {
    const nextHoldings = next.filter(s=>owned.includes(s));
    const nextStops = validStops(values,nextHoldings);
    try { localStorage.setItem(key, JSON.stringify({symbols:next,holdings:nextHoldings,stops:nextStops})); }
    catch { throw new Error('Browser storage unavailable; watchlist was not saved.'); }
    symbols = next; holdings = nextHoldings; stops = nextStops; rows = []; checked = 0;
    refresh();
  }

  el('edit-watchlist').onclick = () => {
    el('watchlist-input').value = symbols.join(', ');
    el('watchlist-error').textContent = '';
    draftHoldings = new Set(holdings);
    draftStops = {...stops};
    renderRoles();
    editing = true; el('watchlist-dialog').showModal();
  };
  el('close-watchlist').onclick = () => el('watchlist-dialog').close();
  el('watchlist-dialog').addEventListener('close', () => { editing = false; });
  el('watchlist-form').onsubmit = event => {
    event.preventDefault();
    try {
      const next = parseWatchlist(el('watchlist-input').value), values = {};
      for (const symbol of next.filter(s=>draftHoldings.has(s))) {
        const raw = draftStops[symbol];
        if (raw == null || String(raw).trim() === '') continue;
        const value = Number(raw);
        if (!Number.isFinite(value) || value <= 0) throw new Error(`${symbol}: enter a stop greater than zero, or leave it blank.`);
        values[symbol] = value;
      }
      save(next,[...draftHoldings],values); el('watchlist-dialog').close();
    }
    catch(error) { el('watchlist-error').textContent = error.message; }
  };
  function renderRoles() {
    try {
      const parsed = parseWatchlist(el('watchlist-input').value);
      el('watchlist-roles').innerHTML = parsed.map(s=>`<div class="watchlist-position"><label><input type="checkbox" data-owned="${esc(s)}" ${draftHoldings.has(s) ? 'checked' : ''}> ${esc(s)} <span>Owned</span></label>
        <label class="watchlist-stop" ${draftHoldings.has(s) ? '' : 'hidden'}>Stop $<input type="number" step="any" min="0.000001" data-stop="${esc(s)}" aria-label="${esc(s)} personal stop" placeholder="Optional" value="${esc(String(draftStops[s] ?? ''))}" ${draftHoldings.has(s) ? '' : 'disabled'}></label></div>`).join('');
    } catch { el('watchlist-roles').textContent = 'Correct the ticker list to mark holdings.'; }
  }
  el('watchlist-input').addEventListener('input',renderRoles);
  el('watchlist-roles').addEventListener('change',event=>{
    const symbol = event.target.dataset.owned;
    if (symbol) {
      event.target.checked ? draftHoldings.add(symbol) : draftHoldings.delete(symbol);
      renderRoles();
    }
  });
  el('watchlist-roles').addEventListener('input',event=>{
    if (event.target.dataset.stop) draftStops[event.target.dataset.stop] = event.target.value;
  });
  function setExpanded(expanded) {
    const toggle = el('toggle-watchlist');
    toggle.title = expanded ? 'Collapse watchlist' : 'Expand watchlist';
    toggle.setAttribute('aria-label',toggle.title);
    toggle.setAttribute('aria-expanded',String(expanded));
    el('pinned-tickers').hidden = !expanded;
  }
  el('toggle-watchlist').onclick = () => setExpanded(el('pinned-tickers').hidden);
  el('watchlist-view').onchange = () => {
    render();
    for (const strip of document.querySelectorAll('.pin-strip')) strip.scrollLeft = 0;
  };
  el('watchlist-exit').onclick = () => {
    setExpanded(true);
    el('watchlist-view').value = 'exits';
    el('watchlist-view').onchange();
    el('pins-owned')?.querySelector('button')?.focus({preventScroll:true});
  };
  el('pin-current').onclick = () => {
    const symbol = currentSymbol();
    if (!symbol) { el('watchlist-status').textContent = 'Open a chart to pin its ticker.'; return; }
    try { save(parseWatchlist([...symbols, symbol].join(' '))); }
    catch(error) { el('watchlist-status').textContent = error.message; }
  };
  el('refresh-watchlist').onclick = refresh;
  el('pinned-tickers').onclick = event => {
    const symbol = event.target.closest('[data-pinned-symbol]')?.dataset.pinnedSymbol;
    if (symbol) selectSymbol(symbol);
  };
  window.addEventListener('storage', event => {
    if (![key,legacyKey].includes(event.key) || editing) return;
    try {
      const data = JSON.parse(localStorage.getItem(key) || 'null') ||
        {symbols:JSON.parse(localStorage.getItem(legacyKey) || '[]'),holdings:[]};
      if (!Array.isArray(data.symbols) || !Array.isArray(data.holdings)) throw new Error();
      symbols = parseWatchlist(data.symbols.join(' '));
      holdings = symbols.filter(s=>data.holdings.includes(s)); stops = validStops(data.stops,holdings); rows = []; checked = 0; refresh();
    } catch { problem = 'Watchlist changed but could not be read. Reload the page.'; render(); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !busy) refresh(); });
  setInterval(() => {
    render();
    if (!document.hidden && !busy && symbols.length) refresh();
  }, 60000);
  render();
  if (symbols.length) refresh();
  return () => new Set(holdings);
}

if (typeof module !== 'undefined') module.exports = {parseWatchlist, watchlistVerdict};
