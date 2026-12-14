const {test} = require('node:test');
const assert = require('node:assert/strict');
const {weekStart,weeklyChartData,detectTradingRange,tradingRangeHistory} = require('../app/web/chart-tools.js');
const {scoreLedger} = require('../app/web/technicals.js');

function sideways(n) {
  return Array.from({length:n},(_,i)=>{
    const close = [100,102,100,98][i%4];
    return {time:i,high:close+1,low:close-1,close};
  });
}

test('range uses the longest retested base without moving the boundary for today', () => {
  for (const days of [20,40,60]) {
    const rows = sideways(days+1);
    assert.deepEqual(detectTradingRange(rows),{days,lower:97,upper:103,start:0,end:days,position:'In range'});
    for (const [close,position] of [[110,'Above range'],[90,'Below range'],[103,'In range']]) {
      rows[days] = {time:days,high:115,low:85,close};
      assert.deepEqual(detectTradingRange(rows),{days,lower:97,upper:103,start:0,end:days,position});
    }
  }
  const rows=sideways(61);
  rows[28].high=160;
  assert.equal(detectTradingRange(rows).days,20);
});

test('history separates bases and tests each against its own next candle', () => {
  const rows = sideways(121);
  for (const row of rows.slice(60)) {
    for (const field of ['low','high','close']) row[field] += 20;
  }
  assert.deepEqual(tradingRangeHistory(rows),[
    {days:60,lower:117,upper:123,start:60,end:120,position:'In range'},
    {days:60,lower:97,upper:103,start:0,end:60,position:'Above range'}
  ]);
  for (let i=121;i<180;i++) rows.push({time:i,high:i+6,low:i+1,close:i+3});
  assert.equal(detectTradingRange(rows),null);
  assert.equal(tradingRangeHistory(rows).at(-1).end,60);
  assert.deepEqual(tradingRangeHistory(sideways(20)),[]);
});

test('short, trending, one-touch, invalid and flat histories do not get range lines', () => {
  const rows=sideways(21);
  rows[6].high=109;
  assert.equal(detectTradingRange(rows),null);
  rows[6].high=NaN;
  assert.equal(detectTradingRange(rows),null);
  assert.equal(detectTradingRange(sideways(20)),null);
  assert.equal(detectTradingRange([]),null);
  assert.equal(detectTradingRange(sideways(61).map(()=>({high:1,low:1,close:1}))),null);
  assert.equal(detectTradingRange(sideways(61).map((_,i)=>({high:i+6,low:i+1,close:i+3}))),null);
});

test('weekly OHLCV groups exchange dates, preserves daily study samples, and does not mutate source', () => {
  const data = {bars:[
    {time:'2026-11-23',open:10,high:14,low:9,close:12,volume:100},
    {time:'2026-11-25',open:12,high:15,low:11,close:14,volume:200},
    {time:'2026-11-27',open:14,high:16,low:13,close:15,volume:300},
    {time:'2026-11-30',open:15,high:17,low:14,close:16,volume:400}],
    averages:{20:[{time:'2026-11-23',value:10},{time:'2026-11-27',value:13}]},
    studies:{atr:[{time:'2026-11-27',value:2}]}, events:[],
    avwap:{anchor:{date:'2026-11-25'},points:[{time:'2026-11-27',value:12}]}};
  const copy = JSON.stringify(data), weekly = weeklyChartData(data);
  assert.deepEqual(weekly.bars[0],{time:'2026-11-23',open:10,high:16,low:9,close:15,volume:600});
  assert.equal(weekly.bars.length,2);
  assert.equal(weekly.averages[20][0].value,13);
  assert.equal(weekly.avwap.anchor.date,'2026-11-23');
  assert.equal(weekStart('2027-01-01'),'2026-12-28');
  assert.equal(JSON.stringify(data),copy);
});

test('L score ledger accounts for every point missing from 100 and the gap to 90', () => {
  const pairs = [[17.5,25],[8,10],[0,5],[15,15],[7.3,10],[5,10],[10,10],[5,5],[0,5],[0,5]];
  const ledger = scoreLedger({score:67.8,breakdown:pairs.map(([points,maximum])=>({points,maximum}))});
  assert.deepEqual(ledger,{earned:67.8,deductions:0,missing:32.2,adjustment:0,to90:22.2});
  assert.equal(scoreLedger({score:0,breakdown:[{points:5,maximum:100},{points:-10,maximum:0}]}).adjustment,5);
});
