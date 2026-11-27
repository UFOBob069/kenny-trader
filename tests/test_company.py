from unittest.mock import AsyncMock

import pytest

from app.config import settings
from app.data.daily_research import DailyResearch, ResearchDataError


@pytest.mark.asyncio
async def test_company_cache_and_unavailable_do_not_block_charts(monkeypatch):
    monkeypatch.setattr(settings, 'finnhub_api_key', 'test')
    client = DailyResearch()
    try:
        client._get = AsyncMock(return_value={'name': 'Example Corporation'})
        assert (await client.company('EX'))['name'] == 'Example Corporation'
        assert (await client.company('EX'))['name'] == 'Example Corporation'
        client._get.assert_awaited_once()
        client._get = AsyncMock(side_effect=ResearchDataError('unavailable'))
        assert await client.company('MISS') == {'symbol':'MISS', 'name':None}
    finally:
        await client.close()


@pytest.mark.asyncio
async def test_company_does_not_call_provider_without_key(monkeypatch):
    monkeypatch.setattr(settings, 'finnhub_api_key', '')
    client = DailyResearch()
    try:
        client._get = AsyncMock()
        assert (await client.company('EX'))['name'] is None
        client._get.assert_not_awaited()
    finally:
        await client.close()
