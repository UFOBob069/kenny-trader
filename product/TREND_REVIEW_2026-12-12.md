# Early trends and holdings risk | 2026-12-12

Goal: in the first 30 seconds, identify which holdings warrant review, which
groups are changing direction, and which two charts explain each change.
This is a product review, not a backtest or a claim about a particular crash.

**Delivery update:** Approved for build on December 12. The first release uses
16 fixed research baskets rather than whole sectors, with separate reported
short interest, BTC/ETH positioning, historical replay and forward capture.
See [release rules and limitations](../docs/DAILY_TECHNICALS.md#market-radar).
The proposal below is retained to distinguish the original hypotheses from
what was actually measured.

## Findings

1. The production Technicals page served the mixed v2 watchlist at review time.
   The previous local version colored tiles but kept one scrolling list. A
   serious holding could sit offscreen, especially under the issues filter.
   The local update separates Owned from Watching and surfaces a filter-proof
   exit banner. Breaches of a personal long-position stop outrank completed
   bearish setups. Neither is an order. See [the precise rules](../docs/DAILY_TECHNICALS.md#pinned-watchlist).
2. The [morning scanner](../app/engine/scanner.py) ranks large gaps with
   relative volume; [daily ranking](../app/web/technicals.js) prioritizes ready
   plans with recent triggers. Both are useful for acting on an existing move.
   Neither measures the share of a group quietly changing direction. The
   [daily engine](../app/engine/technicals.py) picks one winning setup, uses
   63-session strength against SPY, and assigns no setup points without a
   trigger. A falling group may have zero qualifying breakdowns.
3. [Index membership](../app/data/index_universes.py) returns tickers, not a
   maintained industry/theme map. There is no derivatives or stock-loan feed.
   A bearish stock signal cannot establish new short positions. The separate
   alert engine labels bearish setups SELL without checking manual holdings.
   Change that wording to Bearish setup; reserve exit language for holdings.
4. [Snapshot volume](../app/data/daily_research.py) is partial during the day.
   Comparing 10 a.m. volume to a full session will systematically understate
   early activity. The [morning baseline](../app/data/relative_volume.py)
   compares the same elapsed exchange minutes; use that method only where
   intraday history and feed coverage support it.

## Recommended next release: group radar

Use one compact, nonsticky view in the scanner, not another panel above the
chart. Show three strengthening and three weakening groups; prioritize changes
since yesterday, not the strongest established trends. Include a small
"You own 2" link, a five-session sparkline and time of observation. Drill into
the two most representative liquid names plus any owned names, with charts
and existing readiness labels. Never promote a short idea into a holding exit.

Illustrative only, not market observations:

| Group | Change in members above 20-day SMA, 5 sessions | Median vs SPY, 5 sessions | Confirmation | Read |
| --- | --- | --- | --- | --- |
| Semiconductors | 7/20 to 14/20 | +1.8 pp | 6 high-volume advances | Long watch |
| Crypto-linked equities | 8/10 to 3/10 | -3.1 pp | 5 high-volume declines | Short watch |

**Pilot, not optimized rules:**

1. Start with dated sector mappings plus explicit baskets for miners, exchanges,
   semiconductors, regional banks and energy producers. Distinguish crypto
   stocks from BTC/ETH. Include names outside QQQ and IVV where needed.
   Deduplicate within each group. Freeze membership and liquidity eligibility
   at observation time. Use every valid member, not just top-ranked setups.
2. Compare the same members today and five sessions ago. Require at least five
   liquid members and 80% matched coverage; otherwise show counts and
   "limited coverage", not a direction. Exclude stale/misaligned symbols.
   Do not require 220 bars for a 20-day metric. Use split-adjusted closes.
3. For **building**, require a 20 percentage point increase/decrease in share
   above SMA20 plus a matching sign for median five-session excess return over
   SPY. Label a divergence when the group's benchmark is flat or moving the
   other way. Also show absolute returns so losing less is not called a rally.
   Rank within each side by absolute breadth change, then relative move.
4. For **confirmed**, require a second completed observation and at least
   30% of members moving in the same direction on 1.5x prior 20-session
   volume. Show range breaks, failed breakouts and AVWAP losses/reclaims as
   explanations, not extra votes. A squeeze alone is not directional.
   Mark mixed, weakening or reversed evidence explicitly. Start with completed
   bars; keep provisional intraday observations separate, with same-time volume.
5. Compute off the cached universe once per session, not once per chart.
   Never compare partial batches with finished scans. Store coverage, members,
   first-seen time, input timestamps and version; carry a dated prior result
   during refresh. Keep daily-v5 scores unchanged during the pilot.

## Positioning is a separate question

- Equity positions: [FINRA short interest](https://syndication.finra.org/content/short-interest-what-it-what-it-not)
  is a twice-monthly snapshot. Daily short-sale volume is trade flow, not the
  change in outstanding shorts. Display publication and settlement dates.
  Investigate licensed loan balances, utilization and borrow fees only if
  the pilot justifies the cost. Borrow scarcity is not a directional forecast.
- Crypto: compare spot returns with changes in open contracts, perpetual
  funding and the futures/spot premium across venues over 4h and 24h.
  Normalize funding intervals, contract sizes and timestamps. Rising open
  interest with increasingly negative funding and weak spot is consistent
  with bearish pressure, not proof of informed shorting. Falling open
  interest during a selloff is a different regime. Label contradictory
  readings mixed. [CME on open interest](https://www.cmegroup.com/trading/about-volume.html);
  [Coinbase on funding](https://www.coinbase.com/institutional/research-insights/research/market-intelligence/a-primer-on-perpetual-futures).

## How to tell whether it works

Use the [forward study](../app/engine/daily_outcomes.py) as a pattern, not
as evidence: it currently measures triggered Nasdaq-100 names, not groups.
Record first flags, including those followed by nothing. Compare both sides
separately against the existing scanner and unflagged matched groups. Report
median lead time to the first qualifying setup, reversals within two sessions,
1/5/20-session directional excess returns, adverse excursions, missing data and
sample counts. Use the next eligible open after observation. Count one episode
per group and direction until reset, not every refresh. No short P&L claim
without borrow availability, fees, spreads and slippage.

To test "before news", independently timestamp the earliest public report
for a predefined event set and compare against archived first observations,
including false alarms and events without alerts. Without a timestamped
news archive, report lead time to price triggers only. Do not tune on a
single memorable crash or claim advance knowledge.
