"""Research endpoints. This router has no order-placement dependencies."""
from datetime import date, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.config import settings
from app.data.daily_research import DEFAULT_SYMBOLS, ET, DailyResearch, ResearchDataError, symbols_from_text
from app.engine.technical_alerts import AlertConfig, TechnicalAlerts
from app.engine.technicals import SCORE_VERSION
from app.engine.daily_outcomes import DailyOutcomes
from app.engine.radar import MarketRadar
from app.data.positioning import Positioning
from app.data.index_universes import IndexUniverses
from app.db.technical_alerts import AlertStorageError

router = APIRouter(prefix='/api/technicals')
research = DailyResearch()
index_universes = IndexUniverses(research.http)
alerts = TechnicalAlerts(research)
outcomes = DailyOutcomes(research, index_universes)
radar = MarketRadar(research)
positioning = Positioning(research.http)


@router.get('/radar')
async def market_radar():
    try:
        return await radar.report()
    except ResearchDataError as exc:
        raise HTTPException(503, str(exc)) from None


@router.get('/positioning/{kind}')
async def market_positioning(kind: Literal['stocks', 'crypto']):
    try:
        return await positioning.report(kind)
    except ResearchDataError as exc:
        raise HTTPException(503, str(exc)) from None


@router.get('/outcomes')
async def daily_outcomes(horizon: int = 5, direction: Literal['bullish', 'bearish', 'both'] = 'bullish',
                         plan: Literal['all', 'conditional', 'wait', 'unavailable'] = 'all'):
    if horizon not in (5, 20):
        raise HTTPException(422, 'Choose 5 or 20 sessions.')
    try:
        return await outcomes.report(horizon, direction, plan)
    except Exception:
        raise HTTPException(503, 'Daily outcome storage unavailable; results cannot be verified.') from None


class AlertSettingsRequest(AlertConfig):
    revision: int = Field(ge=0)


class ReadAlertsRequest(BaseModel):
    ids: list[str] = Field(max_length=500)


async def alert_result(operation):
    try:
        return await operation
    except AlertStorageError as exc:
        raise HTTPException(503, str(exc)) from None
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from None


@router.get('/alerts')
async def get_alerts():
    return await alert_result(alerts.snapshot())


@router.put('/alerts')
async def configure_alerts(body: AlertSettingsRequest):
    config = AlertConfig.model_validate(body.model_dump(exclude={'revision'}))
    return await alert_result(alerts.configure(config, body.revision))


@router.post('/alerts/check')
async def check_alerts():
    return await alert_result(alerts.check())


@router.post('/alerts/read')
async def read_alerts(body: ReadAlertsRequest):
    return await alert_result(alerts.mark_read(set(body.ids)))


class ScanRequest(BaseModel):
    symbols: str = Field(default=' '.join(DEFAULT_SYMBOLS), min_length=1, max_length=1000)


def ticker(value):
    try:
        values = symbols_from_text(value)
        if len(values) != 1:
            raise ValueError('Choose one ticker.')
        return values[0]
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None


@router.get('/config')
def configuration():
    return dict(default_symbols=DEFAULT_SYMBOLS, default_universe='nasdaq100', feed=settings.alpaca_data_feed,
                history_configured=bool(settings.alpaca_api_key and settings.alpaca_secret_key),
                earnings_configured=bool(settings.finnhub_api_key), score_version=SCORE_VERSION, refresh_seconds=60)


@router.get('/universes/{key}')
async def index_members(key: Literal['nasdaq100', 'sp500']):
    try:
        return await index_universes.get(key)
    except ResearchDataError as exc:
        raise HTTPException(503, str(exc)) from None


@router.post('/scan')
async def scan(body: ScanRequest):
    try:
        symbols = symbols_from_text(body.symbols)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    try:
        return await research.scan(symbols)
    except ResearchDataError as exc:
        raise HTTPException(503, str(exc)) from None


@router.get('/chart/{symbol}')
async def chart(symbol: str, years: Annotated[int, Query(ge=1, le=5)] = 1,
                anchor: Literal['swing_high', 'swing_low', 'earnings', 'ytd', 'custom', 'first_bar'] = 'swing_high',
                anchor_date: date | None = None):
    symbol = ticker(symbol)
    if anchor == 'custom' and anchor_date is None:
        raise HTTPException(422, 'Choose an anchor date.')
    try:
        return await research.chart(symbol, years, anchor, anchor_date.isoformat() if anchor_date else None)
    except ResearchDataError as exc:
        raise HTTPException(503, str(exc)) from None


@router.get('/company/{symbol}')
async def company(symbol: str):
    return await research.company(ticker(symbol))


@router.get('/earnings/{symbol}')
async def earnings(symbol: str, years: Annotated[int, Query(ge=1, le=5)] = 1):
    symbol = ticker(symbol)
    today = datetime.now(ET).date()
    return await research.earnings(symbol, today - timedelta(days=years * 366), today + timedelta(days=90))
