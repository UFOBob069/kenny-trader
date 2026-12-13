"""Completed-session breadth, directional pressure and first-flag studies."""
import asyncio
from contextlib import suppress
from datetime import date, datetime, time, timedelta
import logging
from statistics import median
from time import monotonic

import pandas as pd

from app.config import settings
from app.data.daily_research import ET, ResearchDataError
from app.db.daily_outcomes import OutcomeStore
from app.engine.anchored_vwap import anchored_vwap

log = logging.getLogger(__name__)
VERSION = 'v2-20261212'
# Fixed research baskets, not representations of full indexes or historical membership.
BASKETS = {
    'Technology': 'AAPL MSFT NVDA AVGO ORCL CRM IBM ADBE',
    'Financials': 'JPM BAC WFC C GS MS V MA',
    'Health care': 'LLY UNH JNJ ABBV MRK PFE ABT TMO',
    'Energy': 'XOM CVX COP EOG SLB OXY MPC VLO',
    'Industrials': 'CAT GE RTX BA HON DE UNP UPS',
    'Consumer discretionary': 'AMZN TSLA HD LOW NKE MCD SBUX TJX',
    'Consumer staples': 'WMT COST PG KO PEP PM MO CL',
    'Communications': 'META GOOGL NFLX DIS T VZ TMUS CMCSA',
    'Utilities': 'NEE SO DUK AEP EXC XEL SRE D',
    'Materials': 'LIN SHW FCX NEM NUE APD DOW DD',
    'Real estate': 'PLD AMT EQIX WELL SPG O CCI PSA',
    'Semiconductors': 'NVDA AMD AVGO MU QCOM INTC AMAT LRCX',
    'Regional banks': 'MTB FITB RF HBAN KEY ZION WAL EWBC',
    'Crypto equities': 'COIN MSTR HOOD MARA RIOT CLSK HUT IREN',
    'Nuclear power': 'CEG VST CCJ BWXT LEU OKLO SMR UEC',
    'Gold miners': 'NEM AEM KGC AU GFI FNV WPM HMY',
}
MEMBERS = {name: symbols.split() for name, symbols in BASKETS.items()}
SYMBOLS = list(dict.fromkeys(s for members in MEMBERS.values() for s in members))
HORIZONS = (1, 5, 20)


def change(end, start):
    return 100 * (end / start - 1)


def context(bars):
    """Explanatory only, evaluated once for the latest session, never in replay."""
    recent = [b for b in bars if b]
    if len(recent) < 25:
        return []
    result = []
    avwap = anchored_vwap(pd.DataFrame(recent))
    crosses = [e for e in avwap['events'] if e['held'] and e['index'] >= len(recent)-5]
    if crosses:
        result.append(crosses[-1]['label']+' (5D)')
    for i in range(len(recent)-5,len(recent)-1):
        prior = recent[i-20:i]
        high, low = max(b['high'] for b in prior), min(b['low'] for b in prior)
        if recent[i]['close'] > high >= recent[-1]['close']:
            result.append('Failed breakout (5D)')
            break
        if recent[i]['close'] < low <= recent[-1]['close']:
            result.append('Failed breakdown (5D)')
            break
    return result


def features(bars, spy, i):
    # A gap anywhere in the rolling window disqualifies the name, not the basket.
    window = bars[i-24:i+1]
    if not all(window):
        return None
    if sum(b['close'] * b['volume'] for b in window[-21:-1]) < 20_000_000:
        return None
    closes = [b['close'] for b in window]
    above = [closes[k] * 20 > sum(closes[k-19:k+1]) for k in range(19, 25)]
    ret = change(closes[-1], closes[-6])
    expected = sum(b['volume'] for b in window[-21:-1]) / 20
    ratio = window[-1]['volume'] / expected
    day = change(closes[-1], closes[-2])
    breakout = 1 if closes[-1] > max(b['high'] for b in window[-21:-1]) else (
        -1 if closes[-1] < min(b['low'] for b in window[-21:-1]) else 0)
    return dict(above=above, ret=ret, excess=ret-change(spy[i]['close'], spy[i-5]['close']),
                volume=ratio, day=day, breakout=breakout)


def pressure(name, members, data, previous):
    valid = [s for s in members if data.get(s)]
    n = len(valid)
    row = dict(name=name, count=n, total=len(members), side=0, stage='Limited coverage',
               missing=[s for s in members if s not in valid], members=[])
    if n < 5 or n < .8 * len(members):
        return row
    items = [data[s] for s in valid]
    breadth = [sum(d['above'][j] for d in items) for j in range(6)]
    delta = 100 * (breadth[-1] - breadth[0]) / n
    excess = median(d['excess'] for d in items)
    side = 1 if delta >= 20 and excess > 0 else -1 if delta <= -20 and excess < 0 else 0
    high = sum(d['volume'] >= 1.5 and side * d['day'] > 0 for d in items)
    stage = 'Mixed'
    if side:
        stage = 'Confirmed' if previous == side and high >= .3*n else 'Building'
    ranked = sorted(valid, key=lambda s: data[s]['excess'], reverse=side >= 0)
    return dict(row, side=side, stage=stage, breadth=breadth, delta=round(delta, 1),
                excess=round(excess, 2), absolute=round(median(d['ret'] for d in items), 2),
                high=high, previous=previous, members=[dict(symbol=s,
                    above=data[s]['above'][-1], breakout=data[s]['breakout'],
                    **{key: round(data[s][key], 2) for key in ('day','ret','excess','volume')}) for s in ranked])


def returns(bars, spy, start, end, side):
    if not all(bars[start:end+1]):
        return None
    return side*(change(bars[end]['close'], bars[start]['open']) -
                 change(spy[end]['close'], spy[start]['open']))


def study(events, bars, spy):
    """Next-open, equal-weight excess vs SPY. Do not drop missing members."""
    rows = []
    for side in (1, -1):
        for horizon in HORIZONS:
            values, controls, adverse, leads = [], [], [], []
            pending = missing = reversals = eligible = 0
            for e in events:
                if e['side'] != side:
                    continue
                start = e['start']
                end = start + horizon - 1
                if end >= len(spy):
                    pending += 1
                    continue
                group = [bars[s] for s in e['symbols']]
                sample = [returns(b, spy, start, end, side) for b in group]
                if not group or None in sample:
                    missing += 1
                    continue
                values.append(sum(sample)/len(sample))
                other = [returns(bars[s], spy, start, end, side) for s in e['control']]
                if other and None not in other:
                    controls.append(sum(other)/len(other))
                path = [sum(returns(b, spy, start, j, side) for b in group)/len(group)
                        for j in range(start, end+1)]
                adverse.append(min(0, *path))
                if horizon >= 2 and min(path[:2]) < 0:
                    reversals += 1
                # Only count new range breaks, not a level already broken on flag day.
                if not e['broken']:
                    eligible += 1
                    for j in range(start, end+1):
                        if any(all(b[j-20:j]) and (b[j]['close'] > max(x['high'] for x in b[j-20:j])
                               if side == 1 else b[j]['close'] < min(x['low'] for x in b[j-20:j])) for b in group):
                            leads.append(j-start+1)
                            break
            rows.append(dict(side=side, horizon=horizon, n=len(values), pending=pending, missing=missing,
                             wins=sum(v > 0 for v in values), misses=sum(v <= 0 for v in values),
                             median=round(median(values), 2) if values else None,
                             control=round(median(controls), 2) if controls else None, controls=len(controls),
                             adverse=round(median(adverse), 2) if adverse else None,
                             reversals=reversals, eligible=eligible, breaks=len(leads),
                             lead=median(leads) if leads else None))
    return rows


def first_flags(groups, prior):
    result = []
    for g in groups:
        if not g['side'] or prior.get(g['name']) == g['side']:
            continue
        symbols = [m['symbol'] for m in g['members']]
        control = sorted({m['symbol'] for other in groups if other['stage'] == 'Mixed'
                          for m in other['members']} - set(symbols))
        result.append(dict(name=g['name'], side=g['side'], symbols=symbols, control=control,
                           broken=any(m['breakout'] == g['side'] for m in g['members'])))
    return result


def replay(histories, today, records, members=MEMBERS):
    spy = histories.get('SPY', [])[-153:]
    if len(spy) < 27 or not 1 <= (today-date.fromisoformat(spy[-1]['time'])).days <= 5:
        raise ResearchDataError('Not enough recent, completed SPY history for radar.')
    days = [b['time'] for b in spy]
    bars = {}
    for symbol in {s for basket in members.values() for s in basket}:
        by_day = {b['time']: b for b in histories.get(symbol, [])}
        bars[symbol] = [by_day.get(day) for day in days]
    prior, events = {}, []
    for i in range(24, len(days)):
        data = {s: features(b, spy, i) for s, b in bars.items()}
        groups = [pressure(name, names, data, prior.get(name)) for name, names in members.items()]
        if i >= max(25, len(days)-126):
            events.extend(dict(e, start=i+1) for e in first_flags(groups, prior))
        prior = {g['name']: g['side'] for g in groups if g['members']}
    recorded = []
    for day, record in sorted(records.items()):
        if day in days and days.index(day) >= 24:
            recorded.extend(dict(e, start=days.index(day)+1) for e in record['events'])
    groups.sort(key=lambda g: (-abs(g.get('delta',0)), -abs(g.get('excess',0)), g['name']))
    notes = {s: context(b) for s,b in bars.items() if data[s]}
    for group in groups:
        for member in group['members']:
            member['context'] = notes[member['symbol']]
    return dict(as_of=days[-1], since=days[max(25,len(days)-126)], groups=groups,
                replay=study(events,bars,spy), forward=study(recorded,bars,spy),
                feed=settings.alpaca_data_feed, version=VERSION, captured=len(records))


class MarketRadar:
    def __init__(self, research, store=None):
        self.research = research
        self.store = store or OutcomeStore()
        self.lock = asyncio.Lock()
        self.cache = None
        self.until = 0
        self.task = None

    async def report(self):
        async with self.lock:
            now = datetime.now(ET)
            today = now.date()
            if self.cache and self.day == today and monotonic() < self.until:
                return self.cache
            prefix = f'radar.{VERSION}.{settings.alpaca_data_feed}.'
            since = (today-timedelta(days=180)).isoformat()
            try:
                records = await asyncio.to_thread(self.store.records, prefix, since)
            except Exception:
                records = None
            try:
                histories = await self.research.histories(['SPY', *SYMBOLS], today)
                result = await asyncio.to_thread(replay, histories, today, records or {})
            except ResearchDataError:
                if self.cache:
                    return dict(self.cache, stale=True)
                raise
            stamp = datetime.now(ET)
            day = result['as_of']
            if (records is not None and day not in records and stamp.date() == today and
                    (stamp.weekday() >= 5 or stamp.time() < time(9, 30)) and
                    any(g['members'] for g in result['groups'])):
                prior = records[max(records)]['sides'] if records else {}
                row = dict(at=stamp.isoformat(), sides={g['name']:g['side'] for g in result['groups'] if g['members']},
                           events=first_flags(result['groups'],prior))
                try:
                    await asyncio.to_thread(self.store.insert,prefix+day,row)
                    result['captured'] += 1
                    for e in row['events']:
                        for r in result['forward']:
                            if r['side'] == e['side']:
                                r['pending'] += 1
                except Exception:
                    records = None
            result['storage'] = records is not None
            self.cache, self.day, self.until = result, today, monotonic() + (3600 if result['storage'] else 300)
            return result

    async def run(self):
        while True:
            try:
                if settings.alpaca_api_key and datetime.now(ET).hour in (6, 7, 8):
                    await self.report()
            except Exception as exc:
                log.warning('Radar collection interrupted: %s', type(exc).__name__)
            await asyncio.sleep(1800)

    def start(self):
        self.task = asyncio.create_task(self.run(), name='market-radar')

    async def stop(self):
        if self.task:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task
