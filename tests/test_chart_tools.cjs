const {test} = require('node:test');
const assert = require('node:assert/strict');
const {weekStart,weeklyChartData} = require('../app/web/chart-tools.js');
const {scoreLedger} = require('../app/web/technicals.js');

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
