from datetime import date, datetime, timedelta, timezone

import httpx
import pytest

from app.data.daily_research import ResearchDataError
from app.data.positioning import Positioning, crypto_windows, series, short_interest
from app.engine.radar import MEMBERS, SYMBOLS, context, features, pressure, first_flags, replay, study, MarketRadar


def test_basket_membership_has_no_within_group_duplicates():
    assert len(SYMBOLS) == 125
    assert len(MEMBERS) == 16
    assert all(len(names) == len(set(names)) == 8 for names in MEMBERS.values())


def bars(count=90, drift=0):
    return [dict(time=(date(2026,1,1)+timedelta(days=i)).isoformat(),open=100,close=100+drift*i,
                 high=101+drift*i,low=99+drift*i,volume=100000) for i in range(count)]


def basket(side=1):
    return {s:dict(above=[side<0]*5+[side>0],volume=2,day=side,excess=2*side,ret=side,
                   breakout=0) for s in 'ABCDEF'}


@pytest.mark.parametrize('side',[1,-1])
def test_pressure_requires_participation_performance_and_confirmation(side):
    data = basket(side)
    group = pressure('Test',list(data),data,None)
    assert group['side'] == side and group['stage']=='Building'
    assert pressure('Test',list(data),data,side)['stage']=='Confirmed'
    assert not first_flags([group], {'Test':side})
    assert first_flags([group], {'Test':0})[0]['side']==side
    for item in data.values():
        item['volume']=1
    assert pressure('Test',list(data),data,side)['stage']=='Building'
    for item in data.values():
        item['excess']=-side
    assert pressure('Test',list(data),data,side)['side']==0
    assert pressure('Test',list('ABCDEFGH'),data,side)['stage']=='Limited coverage'


def test_fixed_window_excludes_thin_and_misaligned_and_does_not_see_future():
    stock, spy = bars(),bars()
    stock[24]['close']=110
    stock[24]['volume']=200000
    item=features(stock,spy,24)
    assert item['volume']==2 and item['breakout']==1 and item['above']==[False]*5+[True]
    stock[25]['close']=1
    assert item==features(stock,spy,24)
    stock[12]=None
    assert features(stock,spy,24) is None
    thin=[dict(b,volume=100) for b in spy]
    assert features(thin,spy,24) is None


def test_member_detail_flags_failed_range_break_only_after_return():
    history=bars()
    history[-2].update(high=120,close=119)
    assert 'Failed breakout (5D)' in context(history)
    assert 'Failed breakout (5D)' not in context(history[:-1])


def test_study_uses_next_open_tracks_misses_and_pending_without_dropping_missing():
    spy=bars()
    stock=bars()
    stock[31].update(open=105,close=110)
    stock[35]['close']=95
    event=dict(side=1,symbols=['A'],control=['B'],broken=False,start=31)
    events=[event,dict(event,side=-1),dict(event,start=90)]
    rows=study(events,{'A':stock,'B':bars()},spy)
    assert rows[0]['median']==4.76 and rows[0]['wins']==1 and rows[0]['pending']==1
    assert rows[1]['median']==-9.52 and rows[1]['misses']==1 and rows[1]['lead']==1
    assert rows[1]['control']==0 and rows[1]['reversals']==1
    assert rows[3]['median']==-4.76
    stock[32]=None
    assert study(events,{'A':stock,'B':bars()},spy)[1]['missing']==1


def test_replay_is_not_recorded_history_and_gap_suppresses_coverage():
    histories={s:bars() for s in ['SPY',*'ABCDE']}
    for s in 'ABCDE':
        histories[s][65]['close']=109
    today=date(2026,4,1)
    groups={'Test':list('ABCDE')}
    report=replay(histories,today,{},groups)
    assert report['replay'][0]['n'] and not report['forward'][0]['n']
    histories['A'].pop(-2)
    assert replay(histories,today,{},groups)['groups'][0]['stage']=='Limited coverage'
    with pytest.raises(ResearchDataError):
        replay(histories,date(2026,5,1),{},groups)


def test_finra_settlement_not_daily_volume():
    a=dict(symbolCode='ABC',settlementDate='2026-11-30',previousShortPositionQuantity=100,
           currentShortPositionQuantity=125,daysToCoverQuantity=2)
    rows=[a,dict(a,settlementDate='2026-11-13'),dict(a,symbolCode='XYZ',stockSplitFlag='Y')]
    result=short_interest(rows,['ABC','XYZ'],date(2026,12,12))
    assert result['items']['ABC']['delta']==25
    assert result['items']['XYZ']['delta'] is None
    assert short_interest(rows,['ABC'],date(2026,11,29))['items']['ABC']['date']=='2026-11-13'


def test_hourly_crypto_requires_matched_history_excludes_current_hour():
    now=datetime(2026,12,12,10,10,tzinfo=timezone.utc)
    end=int(now.timestamp())-600-3600
    times=list(range(end-86400,end+1,3600))
    data={'spot':dict.fromkeys(times,100),'open-interest':dict.fromkeys(times,100),
          'funding':dict.fromkeys(times,-.0001),'liquidation-volume':dict.fromkeys(times,.25),
          'future-basis':series({'result':{'timestamp':[end],'data':{'basis':['-0.0002']}}},'future-basis')}
    data['spot'].update({end:95,end+3600:150})
    data['open-interest'][end]=110
    short,long=crypto_windows(data,now)
    assert short['label']=='Bearish pressure' and short['funding']==pytest.approx(-.04)
    assert long['liquidations']==6 and long['spot']==-5 and long['oi']==10
    del data['funding'][end]
    assert crypto_windows(data,now)[0]['label']=='Incomplete'
    payload={'result':{'timestamp':[end*1000],'data':{'relativeRate':[[1,2,3,4]]}}}
    assert series(payload,'funding')=={end:4}


@pytest.mark.asyncio
async def test_positioning_cache_and_provider_errors():
    calls=[]
    def handler(req):
        calls.append(req.url)
        return httpx.Response(503)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        p=Positioning(http)
        for _ in range(2):
            with pytest.raises(ResearchDataError):
                await p.report('stocks')
        assert len(calls)==1
        data=await p.report('crypto')
        assert all(w['label']=='Incomplete' for a in data['assets'] for w in a['windows'])
        assert await p.report('crypto')==data


@pytest.mark.asyncio
async def test_daily_capture_immutable_before_open_and_no_backfill(monkeypatch,tmp_path):
    import app.engine.radar as radar
    from app.config import settings
    monkeypatch.setattr(settings,'supabase_url','')
    monkeypatch.setattr(settings,'state_db_path',str(tmp_path/'radar.db'))
    monkeypatch.delenv('RAILWAY_ENVIRONMENT_ID',raising=False)
    class Clock(datetime):
        hour_now=10
        @classmethod
        def now(cls,tz=None):
            return cls(2026,4,1,cls.hour_now,tzinfo=tz)
    monkeypatch.setattr(radar,'datetime',Clock)
    class Research:
        async def histories(self,symbols,today):
            return {s:bars() for s in symbols}
    assert (await MarketRadar(Research()).report())['captured']==0
    Clock.hour_now=8
    for _ in range(2):
        report=await MarketRadar(Research()).report()
        assert report['captured']==1 and report['storage']
