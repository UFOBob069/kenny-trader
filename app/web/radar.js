'use strict';

function initRadar({request, holdings, selectSymbol, esc}) {
  const el = id => document.getElementById(id);
  const dialog = el('radar-dialog'), body = el('radar-body'), message = el('radar-message');
  const pct = (x, digits=1, unit='%') => Number.isFinite(x) ? (x>0?'+':'')+x.toFixed(digits)+unit : '--';
  const fmt = x => Number.isFinite(x) ? x.toLocaleString('en-US',{maximumFractionDigits:4}) : '--';
  const points = x => pct(x,1,' pp');
  const tone = x => x>0 ? 'radar-up' : x<0 ? 'radar-down' : '';
  const stamp = value => new Date(value).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  let view='groups', report, generation=0, horizon=5, sample='replay', all=false, stockOrder='up';
  let selected = '';
  const owned = s => holdings().has(s);
  const chart = s => `<button class="radar-chart" data-chart="${esc(s)}">${esc(s)}${owned(s)?' <small>Owned</small>':''}</button>`;
  function strip(g) {
    if (!g.members.length) return '';
    return `<span class="radar-spark" aria-label="Members above SMA20: ${g.breadth.join(', ')}">${g.breadth.map(n=>
      `<i style="height:${Math.max(2,Math.round(26*n/g.count))}px"></i>`).join('')}</span>`;
  }
  function group(g) {
    const names = g.members.map(m=>m.symbol).concat(g.missing).filter(owned);
    const top = g.members.slice(0,2).map(m=>m.symbol).join(' · ');
    const reason = g.members.length ?
      `${g.breadth[0]} to ${g.breadth.at(-1)} of ${g.count} above SMA20 · ${points(g.excess)} vs SPY` :
      `${g.count} of ${g.total} liquid and aligned`;
    return `<details class="radar-group ${tone(g.side)}"><summary>
      <span><b>${esc(g.name)}</b> <span class="radar-stage">${g.side && g.previous!==g.side?'New · ':''}${esc(g.stage)}</span>
        <small>${reason}</small><small>${top}${names.length?` <em>Own: ${names.join(', ')}</em>`:''}</small></span>
      <span class="radar-change">${points(g.delta)}${strip(g)}</span>
      </summary>
      <div class="radar-members">${g.members.length ? `<p>5D median ${pct(g.absolute)}${g.side?` · ${g.high}/${g.count} moving with trend at 1.5x volume`:''}</p>
      <div class="radar-grid"><small>Stock</small><small>5D</small><small>vs SPY</small><small>Vol.</small><small>20D</small>
      ${g.members.map(m=>`${chart(m.symbol)}<span>${pct(m.ret)}</span><span>${points(m.excess)}</span>
        <span>${m.volume.toFixed(1)}x</span><span>${m.breakout===1?'High':m.breakout===-1?'Low':m.above?'Above':'Below'}</span>
        ${m.context?.length?`<small class="member-context">${esc(m.context.join(' · '))}</small>`:''}`).join('')}</div>`:''}
      ${g.missing.length?`<p>Excluded: ${g.missing.map(chart).join(' ')}</p>`:''}</div></details>`;
  }
  function groups() {
    const data = report.groups;
    const column = (side,title) => {
      const rows = data.filter(g=>g.side===side);
      return `<section><h3 class="${tone(side)}">${title} <span>${rows.length}</span></h3>
        ${rows.slice(0,all?rows.length:3).map(group).join('') || '<p>No qualifying groups.</p>'}</section>`;
    };
    const mixed = data.filter(g=>!g.side);
    body.innerHTML = `<div class="radar-controls"><b>5-session breadth change</b>
      <label><input type="checkbox" id="radar-all" ${all?'checked':''}> All ${data.length} groups</label></div>
      <div class="radar-columns">${column(1,'Long watch')}${column(-1,'Short watch')}</div>
      ${all || data.every(g=>!g.side)?`<h3>Mixed or limited · ${mixed.length}</h3><div class="radar-mixed">${mixed.map(group).join('')}</div>`:''}
      <details class="radar-notes"><summary>What qualifies?</summary><p>Building: share above the 20-day average changed by at least 20 percentage points in five sessions, with median performance vs SPY pointing the same way. New compares with the previous session. Confirmed: two sessions in the same direction and at least 30% moving that way on 1.5x normal volume.</p>
      <p>Fixed research baskets, not entire sectors. At least five liquid stocks and 80% aligned coverage. 20D high/low means a close outside the prior 20-session range; otherwise above/below refers to SMA20. No short-position inference.</p></details>`;
    el('radar-all').onchange = event => {all=event.target.checked;groups();};
  }
  function stocks() {
    const rows = Object.values(report.items).filter(r=>r.symbol.includes(selected) && (stockOrder!=='owned'||owned(r.symbol)));
    rows.sort((a,b)=>Number(a.stale)-Number(b.stale) || Number(a.delta==null)-Number(b.delta==null) ||
      (stockOrder==='down'?1:-1)*(a.delta-b.delta));
    el('radar-stocks').innerHTML = rows.map(r=>`<div class="stock-line">${chart(r.symbol)}
      <span class="${r.stale?'':tone(-r.delta)}">${r.stale?'Older':r.split?'Split':pct(r.delta)}</span><span>${fmt(r.shares)}</span><span>${fmt(r.cover)}</span><span>${esc(r.date)}</span></div>`).join('')||'<p>No matching reports in these baskets.</p>';
  }
  function stockView() {
    body.innerHTML = `<div class="radar-controls"><input type="search" id="radar-find" aria-label="Find reported ticker" placeholder="Find ticker" maxlength="8" value="${esc(selected)}">
      <select id="short-order" aria-label="Short interest order"><option value="up">Largest increases</option><option value="down">Largest decreases</option><option value="owned">Owned in baskets</option></select></div>
      <p>FINRA · ${Object.keys(report.items).length}/${report.total} basket stocks · Change since prior settlement, not live flows.</p>
      <div class="stock-line stock-head"><span>Stock</span><span>Change</span><span>Shares short</span><span>Days to cover</span><span>Settled</span></div><div id="radar-stocks"></div>`;
    el('short-order').value=stockOrder;
    el('short-order').onchange=e=>{stockOrder=e.target.value;stocks();};
    el('radar-find').oninput=e=>{selected=e.target.value.toUpperCase().trim();stocks();};
    stocks();
  }
  function cryptoView() {
    body.innerHTML=`<p>Kraken perpetuals · Completed hours · Open interest measures outstanding contracts, not net shorts.</p>
      <div class="radar-columns">${report.assets.map(a=>`<section><h3>${esc(a.coin)}</h3>
        <div class="crypto-grid"><span>Window</span>${a.windows.map(w=>`<b>${w.hours}h</b>`).join('')}
        <span>Pressure</span>${a.windows.map(w=>`<b class="${w.label==='Bearish pressure'?'radar-down':w.label==='Bullish pressure'?'radar-up':''}">${esc(w.label)}</b>`).join('')}
        ${[['Spot','spot',2],['Open interest','oi',2],['Funding sum','funding',4],['End premium','basis',3],['Liquidated · '+a.coin,'liquidations']].map(([label,key,d])=>
          `<span>${label}</span>${a.windows.map(w=>`<span>${d?pct(w[key],d):fmt(w[key])}</span>`).join('')}`).join('')}</div>
        <p>${a.deribit?`Deribit · ${stamp(a.deribit.at)}<br>8h funding ${pct(a.deribit.funding,4)} · Premium ${pct(a.deribit.basis,3)} · Open interest $${fmt(a.deribit.oi)}`:'Deribit snapshot unavailable'}</p></section>`).join('')}</div>
      <p>Pressure requires rising open interest, spot and funding moving in the same direction, and a non-conflicting premium. Liquidation volume is unsigned. Deribit is a separate snapshot.</p>`;
  }
  function study() {
    const rows = report[sample].filter(r=>r.horizon===horizon);
    body.innerHTML=`<div class="radar-controls"><select id="radar-sample" aria-label="Study sample"><option value="replay">Historical replay</option><option value="forward">Recorded live</option></select>
      <select id="radar-horizon" aria-label="Forward sessions">${[1,5,20].map(h=>`<option value="${h}">${h} session${h>1?'s':''}</option>`).join('')}</select></div>
      <p>${sample==='replay'?`Since ${esc(report.since)} · Today's baskets applied to past data. Selection bias possible.`:
        `${report.captured} recorded sessions · ${report.storage?'First observations saved before the next open.':'Storage unavailable; collection unverified.'}`}</p>
      <div class="radar-columns">${rows.map(r=>`<section><h3 class="${tone(r.side)}">${r.side===1?'Long':'Short'} · ${r.n} measured</h3>
        ${r.n?`<div class="radar-metric">${points(r.median)} <small>median vs SPY</small></div>
        <p>${r.wins} favorable · ${r.misses} flat or adverse</p>
        <p>Mixed-group comparison: ${points(r.control)} (${r.controls})<br>Median worst close vs SPY: ${points(r.adverse)}
        ${horizon>1?`<br>Adverse within two sessions: ${r.reversals}`:''}
        <br>Later 20-day breaks: ${r.breaks}/${r.eligible} eligible · Median lead: ${fmt(r.lead)} sessions</p>`:'<p>No mature observations yet.</p>'}
        <p>${r.pending} pending · ${r.missing} missing</p></section>`).join('')}</div>
      <p>First flag per direction until reset. Equal-weight basket from next open, relative to SPY; sign reversed for shorts. Comparison uses other stocks in mixed groups on those dates. Lead measures the first subsequent member range break, excluding groups already breaking. Not news prediction or trading returns.</p>`;
    el('radar-sample').value=sample; el('radar-horizon').value=horizon;
    el('radar-sample').onchange=e=>{sample=e.target.value;study();};
    el('radar-horizon').onchange=e=>{horizon=Number(e.target.value);study();};
  }
  async function load() {
    const id=++generation;
    dialog.scrollTop=0;
    const equity = ['groups','study'].includes(view);
    body.replaceChildren();
    el('radar-time').textContent='';
    message.textContent='Loading '+(equity?'completed sessions':view==='stocks'?'short interest':'crypto markets')+'...';
    el('refresh-radar').disabled=true;
    el('radar-tabs').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.radar===view)));
    try {
      const data = await request('/api/technicals/'+(equity?'radar':'positioning/'+view));
      if(id!==generation) return;
      report=data;
      message.textContent=data.stale?'Refresh failed. Previous session shown; not current.':'';
      el('radar-time').textContent=equity?`Completed ${data.as_of} · ${data.feed.toUpperCase()} · Fixed baskets`:
        view==='stocks'?`Latest settlement ${data.as_of}`:`Through ${stamp(data.as_of)}`;
      ({groups,stocks:stockView,crypto:cryptoView,study})[view]();
    } catch(error) {
      if(id===generation) message.textContent=error.message;
    } finally {
      if(id===generation) el('refresh-radar').disabled=false;
    }
  }
  function syncExit() {
    el('radar-exit').hidden=el('watchlist-exit').hidden;
    el('radar-exit').textContent=el('watchlist-exit').textContent;
  }
  new MutationObserver(syncExit).observe(el('watchlist-exit'),{attributes:true,childList:true});
  el('radar-exit').onclick=()=>{dialog.close();el('watchlist-exit').click();};
  body.onclick=e=>{
    const ticker=e.target.closest('[data-chart]')?.dataset.chart;
    if(ticker) {dialog.close();selectSymbol(ticker);el('symbol-form').scrollIntoView({block:'center'});}
  };
  el('radar-tabs').onclick=e=>{if(e.target.dataset.radar){view=e.target.dataset.radar;load();}};
  el('refresh-radar').onclick=load;
  el('close-radar').onclick=()=>dialog.close();
  const open=()=>{syncExit();dialog.showModal();load();};
  dialog.onclose=()=>{generation++;if(location.hash==='#radar')history.replaceState(null,'',location.pathname+location.search);};
  el('open-radar').onclick=e=>{e.preventDefault();open();};
  if(location.hash==='#radar')open();
}
