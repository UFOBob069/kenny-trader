"""Read-only public positioning reports. Never use positioning as an exit rule."""
import asyncio
from datetime import datetime, timedelta, timezone
import math
from time import monotonic

import httpx

from app.data.daily_research import ET, ResearchDataError
from app.engine.radar import SYMBOLS, change

FINRA = 'https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest'
KRAKEN = 'https://futures.kraken.com/api/charts/v1'
DERIBIT = 'https://www.deribit.com/api/v2/public/ticker'


def number(value):
    x = float(value)
    if not math.isfinite(x):
        raise ValueError('Invalid observation')
    return x


def short_interest(rows, symbols, today):
    known = {}
    for row in rows:
        symbol = row['symbolCode']
        day = datetime.fromisoformat(row['settlementDate']).date()
        if symbol not in symbols or day > today:
            continue
        if symbol in known and known[symbol]['date'] >= day.isoformat():
            continue
        current = int(row['currentShortPositionQuantity'])
        prior = row.get('previousShortPositionQuantity')
        cover = row.get('daysToCoverQuantity')
        split = row.get('stockSplitFlag') in ('Y', True)
        known[symbol] = dict(symbol=symbol, date=day.isoformat(), shares=current,
                             delta=round(change(current,prior),2) if prior and prior > 0 and not split else None,
                             cover=number(cover) if cover is not None and number(cover) < 999 else None,
                             split=split, stale=(today-day).days > 31)
    if not known:
        raise ResearchDataError('No recent FINRA reports returned.')
    latest = max(r['date'] for r in known.values())
    for row in known.values():
        row['stale'] |= row['date'] != latest
    return dict(as_of=latest, items=known, total=len(symbols))


def series(payload, kind):
    if kind == 'spot':
        return {int(c['time'])//1000: number(c['close']) for c in payload['candles']}
    result = payload['result']
    values = result['data']
    if kind == 'funding':
        values = values['relativeRate']
    elif kind == 'future-basis':
        values = values['basis']
    return {int(t)//(1000 if t > 10**12 else 1): number(v[-1] if isinstance(v,list) else v)
            for t,v in zip(result['timestamp'],values,strict=True)}


def crypto_windows(data, now):
    # The final hourly candle is still changing; compare completed, aligned closes.
    hour = int(now.timestamp())//3600*3600
    end = hour-3600
    oi, spot = data.get('open-interest',{}), data.get('spot',{})
    funding = data.get('funding',{})
    basis = data.get('future-basis',{})
    liquidation = data.get('liquidation-volume',{})
    windows = []
    for h in (4,24):
        start = end-h*3600
        times = range(start+3600,end+1,3600)
        def delta(values):
            if values.get(start,0)>0 and values.get(end,0)>0:
                return round(change(values[end],values[start]),3)
        move, interest = delta(spot), delta(oi)
        rate = sum(funding[t] for t in times)*100 if all(t in funding for t in times) else None
        liq = sum(liquidation[t] for t in times) if all(t in liquidation for t in times) else None
        premium = basis.get(end)
        label = 'Incomplete'
        if None not in (move, interest, rate, premium):
            label = 'Mixed'
            if interest < 0:
                label = 'Open interest falling'
            elif interest > 0 and move < 0 and rate < 0 and premium <= 0:
                label = 'Bearish pressure'
            elif interest > 0 and move > 0 and rate > 0 and premium >= 0:
                label = 'Bullish pressure'
        windows.append(dict(hours=h,spot=move,oi=interest,funding=rate,liquidations=liq,
                            basis=premium*100 if premium is not None else None,label=label))
    return windows


class Positioning:
    def __init__(self,http):
        self.http = http
        self.cache = {}
        self.locks = {key: asyncio.Lock() for key in ('stocks','crypto')}

    async def report(self, key):
        async with self.locks[key]:
            until, data = self.cache.get(key,(0,None))
            if monotonic() < until:
                if data is None:
                    raise ResearchDataError('Positioning feed unavailable. Retry shortly.')
                return data
            try:
                result = await (self.stocks() if key == 'stocks' else self.crypto())
            except (httpx.HTTPError, ValueError, KeyError, TypeError, ResearchDataError):
                self.cache[key] = monotonic()+120, None
                raise ResearchDataError('Positioning feed unavailable. Retry shortly.') from None
            result['fetched_at'] = datetime.now(timezone.utc).isoformat()
            self.cache[key] = monotonic()+(3600 if key=='stocks' else 300), result
            return result

    async def stocks(self):
        today = datetime.now(ET).date()
        rows = []
        for offset in range(0,len(SYMBOLS),50):
            payload = dict(limit=1000,domainFilters=[dict(fieldName='symbolCode',values=SYMBOLS[offset:offset+50])],
                           dateRangeFilters=[dict(fieldName='settlementDate',startDate=(today-timedelta(days=45)).isoformat(),
                                                 endDate=today.isoformat())])
            response = await self.http.post(FINRA,json=payload,headers={'Accept':'application/json'},timeout=10)
            response.raise_for_status()
            batch = response.json()
            if not isinstance(batch,list) or len(batch)>=1000:
                raise ValueError('Incomplete short interest response')
            rows.extend(batch)
        return short_interest(rows,SYMBOLS,today)

    async def crypto(self):
        now = datetime.now(timezone.utc)
        async def load(url, params):
            try:
                response = await self.http.get(url,params=params,timeout=8)
                response.raise_for_status()
                return response.json()
            except (httpx.HTTPError,ValueError):
                return {}
        async def asset(coin, symbol):
            kinds = ('open-interest','funding','future-basis','liquidation-volume','spot')
            since = int(now.timestamp())-28*3600
            tasks = [load(f'{KRAKEN}/analytics/{symbol}/{k}',dict(interval=3600,since=since))
                     for k in kinds[:-1]]
            tasks.append(load(f'{KRAKEN}/spot/{symbol}/1h',{'from':since}))
            tasks.append(load(DERIBIT,dict(instrument_name=coin+'-PERPETUAL')))
            responses = await asyncio.gather(*tasks)
            data = {}
            for kind, payload in zip(kinds,responses):
                try:
                    data[kind] = series(payload,kind)
                except (KeyError,ValueError,TypeError,IndexError):
                    continue
            other = None
            try:
                quote = responses[-1]['result']
                stamp = number(quote['timestamp'])/1000
                if -30 <= now.timestamp()-stamp <= 600 and quote['state']=='open' and quote['index_price']>0:
                    other = dict(funding=100*number(quote['funding_8h']),oi=number(quote['open_interest']),
                                 basis=change(number(quote['mark_price']),number(quote['index_price'])),
                                 at=datetime.fromtimestamp(stamp,timezone.utc).isoformat())
            except (KeyError,ValueError,TypeError):
                pass
            return dict(coin=coin,windows=crypto_windows(data,now),deribit=other)
        assets = await asyncio.gather(asset('BTC','PF_XBTUSD'),asset('ETH','PF_ETHUSD'))
        return dict(assets=assets,as_of=now.replace(minute=0,second=0,microsecond=0).isoformat())
