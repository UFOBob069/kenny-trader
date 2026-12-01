'use strict';

function parseWatchlist(text) {
  const symbols = [...new Set(text.trim().toUpperCase().split(/[\s,;]+/).filter(Boolean))];
  if (symbols.length > 100 || symbols.some(s => !/^[A-Z]{1,5}(?:[.-][A-Z])?$/.test(s))) {
    throw new Error('Enter up to 100 valid tickers separated by spaces or commas.');
  }
  return symbols;
}

function watchlistVerdict(item, {holding=false, status='ready', error=''} = {}) {
  const blank = {tone:'muted',score:null,label:'Score',direction:'',attention:false,issue:true,data:'Not loaded'};
  if (status === 'loading') return {...blank,action:'Loading',issue:false,reason:'Fetching current chart data.'};
  if (status === 'error') return {...blank,action:'Data error',reason:error || 'Refresh failed. Retry; no action is verified.'};
  if (status === 'stale') return {...blank,action:'Refresh needed',data:'Stale',reason:'Refresh overdue; action not verified.'};
  if (!item) return {...blank,action:'No data',reason:'The feed returned no assessment for this ticker.'};
  if (item.current_day?.status === 'unavailable' || (item.warnings || []).some(w => /stale daily history|current-day data missing/i.test(w))) {
    return {...blank,action:'Refresh needed',data:'Incomplete',reason:'Current data not verified. Refresh before reviewing a setup.'};
  }
  const chart = item?.chart_assessment;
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
  // This is a review prompt, not a position-aware exit recommendation.
  if (holding && base.direction === 'bearish' && score > 0) {
    return {...base,action:'Review risk',tone:'bearish',attention:true,
      reason:'Bearish technical evidence on an owned stock. Review your stop and position; no automatic sell.'};
  }
  if (setup && score >= 50 && plan?.status === 'conditional' && ['bullish','bearish'].includes(side)) {
    return {...base,action:side === 'bullish' ? holding ? 'Bullish setup' : 'Review entry' : 'Bearish setup',
      attention:side === 'bullish' && !holding,tone:side,
      reason:`Conditional ${item.trigger?.label || 'setup'}; ${holding ? 'not an instruction to add.' : side === 'bullish' ? 'check chart entry and stop.' : 'not a long entry signal.'}${item.provisional ? ' Provisional.' : ''}`};
  }
  const reasons = plan?.reasons?.join(' ');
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
  let problem = '', editing = false, holdings = [], draftHoldings = new Set();
  new ResizeObserver(entries => {
    document.documentElement.style.setProperty('--pinned-height', `${entries[0].target.getBoundingClientRect().height}px`);
  }).observe(document.querySelector('.pinned-watchlist'));
  try {
    const stored = JSON.parse(localStorage.getItem(key) || 'null') ||
      {symbols:JSON.parse(localStorage.getItem(legacyKey) || '[]'),holdings:[]};
    if (!Array.isArray(stored.symbols) || stored.symbols.some(s => typeof s !== 'string') || !Array.isArray(stored.holdings)) throw new Error();
    symbols = parseWatchlist(stored.symbols.join(' '));
    holdings = symbols.filter(s=>stored.holdings.includes(s));
  } catch { problem = 'Saved watchlist could not be read. Edit the list to replace it.'; }

  function render() {
    const stale = checked && Date.now() - checked > 120000;
    const assessments = symbols.map(symbol=>{
      const item = rows.find(row=>row.symbol===symbol);
      const status = problem ? 'error' : stale ? 'stale' : !item && busy ? 'loading' : 'ready';
      return {symbol,item,v:watchlistVerdict(item,{holding:holdings.includes(symbol),status,error:problem})};
    });
    const attention = assessments.filter(a=>a.v.attention).length;
    const issues = assessments.filter(a=>a.v.issue).length;
    el('watchlist-status').textContent = problem || (busy ? 'Updating...' : symbols.length ?
      `${symbols.length} pinned${checked ? ` · Checked ${new Date(checked).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}` : ''}${stale ? ' · Refresh overdue' : ''}` : 'No pinned stocks');
    el('watchlist-counts').textContent = symbols.length ? `${attention} need review · ${issues} data / scoring issues` : '';
    el('refresh-watchlist').disabled = busy || !symbols.length;
    const filter = el('watchlist-view').value;
    el('pinned-tickers').innerHTML = assessments.filter(a=>filter==='all' || (filter==='review' ? a.v.attention : a.v.issue)).map(({symbol,item,v}) => {
      return `<button class="pinned-ticker ${v.attention ? 'needs-review' : ''} ${v.tone}" data-pinned-symbol="${esc(symbol)}" title="${esc(v.reason)}" aria-label="Open ${esc(symbol)} chart">
        <span class="pinned-head"><b>${esc(symbol)}</b><span class="pinned-role">${holdings.includes(symbol) ? 'Owned' : 'Watch'}</span><strong>${v.action}</strong></span>
        <span class="pinned-score"><b>${v.score == null ? '--' : v.score.toFixed(1)}</b><span>/ 100<br>${v.label}${v.direction ? ` · ${esc(v.direction)}` : ''}</span></span>
        <span class="pinned-reason">${esc(v.reason)}</span>
        <small>${v.data}${v.data === 'Loaded' && item?.as_of ? ` · ${esc(item.as_of)}${item.provisional ? ' · Provisional' : ' · Prior close'}` : ''}</small>
      </button>`;
    }).join('') || (symbols.length ? '<span class="watchlist-empty">No tickers match this view.</span>' : '');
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

  function save(next, owned=holdings) {
    const nextHoldings = next.filter(s=>owned.includes(s));
    try { localStorage.setItem(key, JSON.stringify({symbols:next,holdings:nextHoldings})); }
    catch { throw new Error('Browser storage unavailable; watchlist was not saved.'); }
    symbols = next; holdings = nextHoldings; rows = []; checked = 0;
    refresh();
  }

  el('edit-watchlist').onclick = () => {
    el('watchlist-input').value = symbols.join(', ');
    el('watchlist-error').textContent = '';
    draftHoldings = new Set(holdings);
    renderRoles();
    editing = true; el('watchlist-dialog').showModal();
  };
  el('close-watchlist').onclick = () => el('watchlist-dialog').close();
  el('watchlist-dialog').addEventListener('close', () => { editing = false; });
  el('watchlist-form').onsubmit = event => {
    event.preventDefault();
    try { save(parseWatchlist(el('watchlist-input').value),[...draftHoldings]); el('watchlist-dialog').close(); }
    catch(error) { el('watchlist-error').textContent = error.message; }
  };
  function renderRoles() {
    try {
      const parsed = parseWatchlist(el('watchlist-input').value);
      el('watchlist-roles').innerHTML = parsed.map(s=>`<label><input type="checkbox" data-owned="${esc(s)}" ${draftHoldings.has(s) ? 'checked' : ''}> ${esc(s)} <span>Owned</span></label>`).join('');
    } catch { el('watchlist-roles').textContent = 'Correct the ticker list to mark holdings.'; }
  }
  el('watchlist-input').addEventListener('input',renderRoles);
  el('watchlist-roles').addEventListener('change',event=>{
    const symbol = event.target.dataset.owned;
    if (symbol) event.target.checked ? draftHoldings.add(symbol) : draftHoldings.delete(symbol);
  });
  el('watchlist-view').onchange = render;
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
      holdings = symbols.filter(s=>data.holdings.includes(s)); rows = []; checked = 0; refresh();
    } catch { problem = 'Watchlist changed but could not be read. Reload the page.'; render(); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !busy) refresh(); });
  setInterval(() => {
    render();
    if (!document.hidden && !busy && symbols.length) refresh();
  }, 60000);
  render();
  if (symbols.length) refresh();
}

if (typeof module !== 'undefined') module.exports = {parseWatchlist, watchlistVerdict};
