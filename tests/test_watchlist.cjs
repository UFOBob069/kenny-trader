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
  assert.equal(watchlistVerdict({...candidate,direction:'bearish'}).action,'Bearish setup');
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

test('owned labels prompt risk review without recommending an automatic sale', () => {
  const v = watchlistVerdict({...candidate,direction:'bearish',score:29,readiness:{status:'unavailable'}},{holding:true});
  assert.equal(v.action,'Review risk');
  assert.equal(v.attention,true);
  assert.match(v.reason,/no automatic sell/);
  assert.equal(watchlistVerdict(candidate,{holding:true}).action,'Bullish setup');
  assert.equal(watchlistVerdict({...candidate,score:29},{holding:true}).action,'Monitor');
  assert.equal(watchlistVerdict(candidate,{holding:true,status:'error',error:'Feed denied'}).action,'Data error');
});

test('loading, missing, stale and failed requests are distinct and never actionable', () => {
  for(const [status,action] of [['loading','Loading'],['error','Data error'],['stale','Refresh needed']]) {
    const v = watchlistVerdict(candidate,{status});
    assert.equal(v.action,action);
    assert.equal(v.attention,false);
    assert.equal(v.score,null);
  }
});
