const {test} = require('node:test');
const assert = require('node:assert/strict');
const {parseWatchlist,watchlistVerdict} = require('../app/web/technical-watchlist.js');
const candidate = {eligible:true,score:65,direction:'bullish',trigger:{label:'Price / 200'},
  chart_assessment:{available:true,score:72},readiness:{status:'conditional',reasons:[]}};

test('watchlist validates, deduplicates and preserves manual order; empty removes all', () => {
  assert.deepEqual(parseWatchlist(' nvda, aapl; NVDA\nBRK.B '), ['NVDA','AAPL','BRK.B']);
  assert.deepEqual(parseWatchlist('  '), []);
  assert.throws(()=>parseWatchlist('<script>'));
  assert.throws(()=>parseWatchlist('BAD1'));
  assert.throws(()=>parseWatchlist(Array.from({length:101},(_,i)=>'X'+String.fromCharCode(65+Math.floor(i/26),65+i%26)).join(' ')));
});
test('action uses plan readiness and direction, not high chart score', () => {
  assert.equal(watchlistVerdict(candidate).action,'Review entry');
  assert.equal(watchlistVerdict({...candidate,direction:'bearish'}).action,'Avoid entry');
  assert.equal(watchlistVerdict({...candidate,direction:'bearish'}).tone,'hold');
  const wait = watchlistVerdict({...candidate,score:99,readiness:{status:'wait',reasons:['Stop too wide.']}});
  assert.equal(wait.action,'Wait');
  assert.equal(wait.reason,'Stop too wide.');
  assert.equal(watchlistVerdict(candidate).score,65);
  assert.match(watchlistVerdict({...candidate,provisional:true}).reason,/provisional/i);
});
test('no trigger gives chart context and Wait; stale data is never an entry', () => {
  const context = watchlistVerdict({...candidate,eligible:false,trigger:null,readiness:{status:'unavailable',reasons:['No held trigger.']}});
  assert.equal(context.action,'Wait');
  assert.equal(context.label,'Chart');
  assert.equal(context.score,72);
  assert.equal(watchlistVerdict(null).action,'No data');
  assert.equal(watchlistVerdict({...candidate,history_bars:119,chart_assessment:{available:false,reason:'119 of 220 bars'}}).action,'More history');
  assert.equal(watchlistVerdict({...candidate,eligible:false,readiness:{status:'unavailable'}}).action,'Plan blocked');
  for (const item of [
    {...candidate,current_day:{status:'unavailable'}},
    {...candidate,warnings:['Stale daily history; excluded from ranked signals.']}]) {
    assert.equal(watchlistVerdict(item).action,'Refresh needed');
  }
});

test('loaded under-threshold trigger is Wait, not a data error (screenshot regression)', () => {
  for(const score of [29,47.4,41.8,46.1,41.1,28.4]) {
    const v = watchlistVerdict({...candidate,score,readiness:{status:'unavailable',reasons:['No qualifying recent held signal with score at least 50.']}});
    assert.equal(v.action,'Wait');
    assert.equal(v.data,'Loaded');
    assert.equal(v.issue,false);
    assert.match(v.reason,/at least 50/);
  }
});

test('weak bearish evidence is caution, not an exit alert', () => {
  const v = watchlistVerdict({...candidate,direction:'bearish',score:29,readiness:{status:'unavailable'}},{holding:true});
  assert.equal(v.action,'Caution');
  assert.equal(v.tone,'hold');
  assert.equal(v.attention,false);
  assert.match(v.reason,/low score alone is not a sell signal/);
  assert.equal(watchlistVerdict(candidate,{holding:true}).action,'Holding firm');
  assert.equal(watchlistVerdict({...candidate,score:29},{holding:true}).action,'Monitor');
  assert.equal(watchlistVerdict(candidate,{holding:true,status:'error',error:'Feed denied'}).action,'Data error');
});

test('red breakdown requires owned, eligible, held, completed and threshold score', () => {
  const breakdown = {...candidate,direction:'bearish',provisional:false,trigger:{label:'Price / 200',held:true},readiness:{status:'wait'}};
  const v = watchlistVerdict(breakdown,{holding:true});
  assert.equal(v.tone,'bearish');
  assert.equal(v.action,'Review exit');
  assert.equal(v.attention,true);
  assert.match(v.reason,/Price \/ 200/);
  assert.notEqual(watchlistVerdict(breakdown).tone,'bearish');
  for (const patch of [{eligible:false},{score:49.9},{provisional:true},{provisional:undefined},{trigger:null},{trigger:{held:false}}]) {
    assert.notEqual(watchlistVerdict({...breakdown,...patch},{holding:true}).tone,'bearish');
  }
  assert.equal(watchlistVerdict({...breakdown,score:50},{holding:true}).tone,'bearish');
});

test('personal stop is an owned long-position price check, not a score or order', () => {
  const item = {...candidate,close:100,provisional:true};
  for (const stop of [100,101]) {
    const v = watchlistVerdict(item,{holding:true,stop});
    assert.equal(v.action,'Stop breached');
    assert.equal(v.tone,'bearish');
    assert.match(v.reason,/Latest daily bar \$100.00/);
    assert.match(v.reason,/no order placed/);
  }
  for (const stop of [99,0,-1,null,NaN,Infinity,'101']) {
    assert.notEqual(watchlistVerdict(item,{holding:true,stop}).tone,'bearish');
  }
  assert.notEqual(watchlistVerdict(item,{stop:101}).tone,'bearish');
  for (const close of [0,null,undefined,NaN,Infinity]) {
    assert.notEqual(watchlistVerdict({...item,close},{holding:true,stop:101}).tone,'bearish');
  }
  const ipo = watchlistVerdict({...item,history_bars:20,chart_assessment:{available:false}},{holding:true,stop:101});
  assert.equal(ipo.action,'Stop breached');
  assert.equal(ipo.score,null);
  assert.equal(ipo.issue,true);
  for (const status of ['stale','error','loading']) {
    assert.equal(watchlistVerdict(item,{holding:true,stop:101,status}).tone,'muted');
  }
  assert.equal(watchlistVerdict({...item,current_day:{status:'unavailable'}},{holding:true,stop:101}).tone,'muted');
  assert.equal(watchlistVerdict({...item,warnings:['current-day data missing']},{holding:true,stop:101}).tone,'muted');
});

test('recent HTTP responses do not turn stale trades or unaligned closes into exit alerts', () => {
  const now = Date.parse('2026-12-11T16:00:00Z');
  const options = {holding:true,stop:100,now,scan:{session:'regular'}};
  const current = {status:'provisional',date:'2026-12-11',fetched_at:new Date(now).toISOString(),trade_at:new Date(now-3000).toISOString()};
  const item = {...candidate,as_of:current.date,close:99,provisional:true,current_day:current};
  assert.equal(watchlistVerdict(item,options).exit,'stop');
  for (const patch of [{trade_at:null},{trade_at:new Date(now-901000).toISOString()},
    {fetched_at:new Date(now-121000).toISOString()},{date:'2026-12-10'}]) {
    assert.equal(watchlistVerdict({...item,current_day:{...current,...patch}},options).tone,'muted');
  }
  const prior = {...item,as_of:'2026-12-10',provisional:false,current_day:{...current,status:'not_returned'}};
  assert.equal(watchlistVerdict(prior,options).tone,'muted');
  assert.equal(watchlistVerdict(prior,{...options,scan:{session:'closed',benchmark_as_of:prior.as_of}}).exit,'stop');
  assert.equal(watchlistVerdict(prior,{...options,scan:{session:'closed',benchmark_as_of:'2026-12-09'}}).tone,'muted');
});

test('green holdings context is separate from an entry recommendation', () => {
  const item = {...candidate,eligible:false,trigger:null,chart_assessment:{available:true,direction:'bullish',score:65}};
  assert.equal(watchlistVerdict(item,{holding:true}).action,'Holding firm');
  assert.equal(watchlistVerdict(item,{holding:true}).tone,'bullish');
  assert.equal(watchlistVerdict(item).action,'Wait');
  assert.equal(watchlistVerdict({...item,chart_assessment:{...item.chart_assessment,score:49}},{holding:true}).tone,'hold');
});

test('loading, missing, stale and failed requests are distinct and never actionable', () => {
  for(const [status,action] of [['loading','Loading'],['error','Data error'],['stale','Refresh needed']]) {
    const v = watchlistVerdict(candidate,{status});
    assert.equal(v.action,action);
    assert.equal(v.attention,false);
    assert.equal(v.score,null);
  }
});
