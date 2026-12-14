# Daily Technicals: Research and Scoring

Research date: October 17, 2026. Updated November 7, 2026.
Model version: `daily-v5-elliott`; chart assessment: `chart-v3-elliott`.
Five points previously allocated to trend alignment now fund Elliott context.
Scores from earlier model versions are not directly comparable. Existing alert
deduplication includes the model version, so a still-held setup can be surfaced anew.

## Technical Alert Watchlist

The scanner and alert watchlist have separate limits. The default scanner uses
the [Nasdaq-100 member list](https://api.nasdaq.com/api/quote/list-type/nasdaq100).
S&P 500 coverage uses [IVV issuer holdings](https://www.ishares.com/us/products/239726/ishares-core-sp-500-etf/latest-holdings.csv),
an ETF equity proxy, not a licensed index file. Multiple share classes are kept;
cash, warrants, other derivatives and unlisted residuals are excluded. A listed
equity with a rounded 0.00% weight is still eligible. The original 62-name
starter and saved custom lists remain available. Membership is checked hourly,
must be dated within seven days, and fails visibly rather than substituting the
starter list. Index scans run in batches of 25 on page load/manual refresh and
approximately every five minutes while visible; selected charts refresh every
minute between scans. Requested, scored (220+ usable bars), insufficient history,
failed batches, eligible held setups and filtered rows are different counts.

### Elliott Wave Overlay

The overlay compares two fixed **candidate** interpretations of up to 260
completed daily bars (minimum 30). Standard: three confirmation bars on either
side, minimum 3% and 1.5 ATR reversal. Short: two bars, 2% and 1 ATR. The latest extreme can
be replaced; pivot dates are not the dates at which the count became knowable.
Hover over the count summary for confirmation dates. The count recognizes
developing 1-2 counts, impulses through waves 3, 4 or 5, and simple A/B/C candidates. It
uses the [standard impulse rules](https://www.elliottwave.com/articles/elevate-your-elliott-wave-analysis/):
wave 2 cannot break the origin, wave 3 cannot be shortest of 1/3/5, and wave 4
must not overlap wave 1. This implementation also requires a non-truncated fifth;
diagonals, nested degrees and complex corrections are not modeled. No recent
match is reported explicitly. This is descriptive and unvalidated, not a price
target or win probability. The plotted count favors a standard established count,
then a short established count, then a developing count. Wave evidence lists
both interpretations, the number of pivots and the reason for neutral evidence.

Directional contribution (heuristic, not a forecast): wave 3 earns 2 points;
after wave 4 the last completed close must recover more than half its pullback
for 3 points, or clear the wave 3 extreme for 5. Bearish rules mirror bullish.
Use the standard scale when it earns points; short-scale-only credit is capped
at 2. Never add the scales. Opposing active 2/3/4 counts, stale data (>5 calendar
days), and no qualifying evidence earn zero. Developing 1-2, wave 5 and A/B/C
are context, not standalone continuation or reversal signals. Only completed
bars count; showing or hiding the overlay does not change scores. These points
can change research ranks/thresholds, not create eligible triggers or orders.

### Alert Setup

Open **Technical alerts** in the scanner sidebar. Paste up to 100 comma-, space-,
semicolon- or newline-separated tickers, set the minimum setup score (50-100;
default 60), direction and timing, then enable monitoring and save. **Use scan
list** copies the current universe into the editable alert list. The two lists
remain independent. The inbox opens each ticker directly in the chart and
records read/unread state on the server.

- BUY means a qualifying bullish research setup; SELL means a bearish setup,
  not a position-aware exit instruction. No orders are submitted.
- Alerts require the existing eligible, held-trigger setup score to meet the
  threshold. A strong ungated chart score or compression alone is insufficient.
- Intraday mode checks during regular hours, requires today's provisional bar,
  a provider fetch within 120 seconds and latest trade within 15 minutes.
  Missing, future-dated or stale timestamps cannot fire an alert.
- Completed-session mode excludes today's snapshot altogether. It evaluates
  prior-day historical bars available from the next calendar day, aligned with
  SPY and no more than five calendar days old. It is not an immediate 4 p.m.
  closing-auction alert service. Provider revisions remain possible.
- The server checks approximately every 60 seconds while running, even with the
  browser closed. Manual checks share a 45-second cooldown and the same lock.
  Delivery is the in-app inbox only; no email, SMS or push subscription exists.
- One alert is recorded per symbol/direction/trigger date/trigger type/phase/score
  version. Repeated polling, threshold oscillations and restarts do not repeat
  the same setup. A first check may surface an already-held recent setup; the
  trigger date and observation time are separate. Completed and provisional
  phases can each produce one snapshot.
- Historical evidence and score stay fixed. Status is rechecked and may become
  below threshold, superseded, paused, removed from monitoring or data unavailable.
  Latest-check timestamps and monitor errors must be consulted before acting.
- Retain 500 snapshots and 90 days of duplicate keys. Read/unread actions only
  affect specified IDs, so concurrently arriving alerts are not marked read.

Storage uses a separate `technicals.alerts.v1` record in the existing Supabase
`settings` table, or a separate `technical_alerts` table at `STATE_DB_PATH` locally.
Railway SQLite requires that path to be on its persistent volume; missing durable
storage returns an error rather than silently losing the watchlist. No paper
journal tables are modified. Configuration revisions prevent stale browser tabs
from overwriting a newer watchlist. Run one application worker/replica: this is a
personal shared-instance watchlist under the app's existing access controls, not
per-user storage or a distributed monitoring service.

## What the evidence supports

There is no defensible universal claim that a particular 20/50/200 crossover is
the strongest predictor for individual stocks. The section ranks charts for
human review, not expected returns, win probabilities, or automatic execution.

- [Fidelity: Simple Moving Average](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/sma)
  describes moving-average slopes, price crosses, and fast/slow crosses as trend
  tools. Longer averages smooth more but lag more. This supports examining the
  cross together with its trend, rather than treating it as a standalone buy/sell rule.
- [Fidelity: Average Volume](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/average-volume)
  describes above-average volume as evidence of a stronger price move. Our use
  of trigger-day volume versus the *preceding* 20 sessions follows that rationale;
  the exact thresholds are engineering choices, not empirically established cutoffs.
- [Hurst, Ooi and Pedersen: A Century of Evidence on Trend-Following Investing](https://www.aqr.com/-/media/AQR/Documents/Insights/Journal-Article/AQR-JPM-Fall-2017.pdf)
  studies diversified time-series momentum across markets. It supports taking
  trend persistence seriously, but does NOT validate this stock screener, these
  SMA lengths, symmetric long/short profitability, or our scoring weights.

Implementation choice: favor a fresh, still-held price break with volume and
trend agreement over an isolated crossover. Display early reversals too; their
trend component may initially be lower than an established trend's component.

## Signals

The 20/50/200 overlays are **simple moving averages of split-adjusted daily closes**.
Both directions are detected for price/200, 20/50, 20/200 and 50/200 crosses.
A cross requires the previous difference to be zero or opposite in sign and
the current difference to be strictly on the new side. Intraday wicks alone do not
count. Today's snapshot close is provisional, not a finalized closing price, so
today's crosses can appear or disappear before the session ends.

Also detect closes beyond the preceding 20-, 55- and 252-session high/low.
The event bar is excluded from those ranges. A held crossover must stay on its
new side on every subsequent close; a held range break must remain beyond its
original trigger level. Failed events remain visible but cannot qualify a chart.

Only events aged 0-9 sessions qualify. Both bullish and bearish scores are
calculated; the higher side is the displayed ranking direction. Rankings require
220 usable daily bars and the latest bar to be no more than five calendar days
old. The default universe is an editable starter list, NOT an all-market scan
or a claim that the listed securities currently have sufficient liquidity.

## Score: 0-100, Then Penalties

| Component | Maximum | Exact rule |
| --- | ---: | --- |
| Recent held trigger | 25 | Best single trigger base weight: price/200 = 30; 252-day range = 28; 50/200 or 55-day range = 25; AVWAP reclaim/loss = 24; 20/200 = 22; 20/50 or 20-day range = 18. Multiply by `(1 - age/10) * 25/30`. Do not add correlated crosses. |
| Trend alignment and slopes | 10 | 2 each for directional price/20, 20/50, 50/200 alignment, and directional 50- and 200-SMA changes over 20 sessions. |
| Elliott wave context | 5 | Matching-direction completed-bar continuation evidence, as specified above; no stacking across scales. |
| Trigger-day volume | 15 | `clamp((volume / prior-20-session-average - 1) * 15, 0, 15)`. Full points at 2x. |
| Relative strength vs SPY | 10 | Difference between stock and SPY 63-session price returns, in percentage points in the signal direction; clamped to 0-10. Dates must match. |
| SPY regime agreement | 10 | 5 each for SPY price/200 and 50/200 alignment in the signal direction. |
| Peak anchored VWAP | 10 | 5 if price is on the signal's side of the confirmed swing-high AVWAP, plus 5 if its five-session slope agrees. Unavailable anchors earn zero. |
| Volatility compression | 5 | 3 when BB width is at/below the preceding 126-bar 20th percentile AND ATR14 is below its value five sessions ago; 2 when squeeze is on. Same points on both sides: neutral watch evidence, never an entry trigger. |
| Donchian breakout confirmation | 5 | Current close beyond the prior 20-bar high/low in this direction, with compression on at least one of the preceding five bars. Compression means squeeze on OR narrow BB width plus declining ATR. |
| Squeeze release confirmation | 5 | Release in the current/prior four bars, squeeze currently off, momentum on this side of zero and strengthening versus the previous bar, and close on this side of SMA20. |
| Overextension penalty | -15 | 5 points per ATR beyond 2 ATR from SMA20 in the signal direction, capped at 15. ATR14 uses the `ta` library's Wilder implementation. |
| Whipsaw penalty | -10 | Three or more price/200 crosses in the last 20 sessions. |
| Thin turnover penalty | -20 | Last-20-session mean of close times volume below $1 million. No minimum stock price. |
| Earnings proximity penalty | -10 | A returned earnings date falls within the next seven calendar days, including today. |

Clamp the final total to 0-100. Without a held recent trigger, the score is zero.
Unavailable benchmark components earn no points and are disclosed, not imputed.
Unknown earnings produce a warning, not a fictitious "no earnings" clearance.
These are transparent initial heuristics, not fitted or backtested parameters.

### Any-Ticker Chart Assessment

`chart-v3-elliott` evaluates every supported ticker opened in the chart, independent of
scan-universe membership. The displayed **Chart score** is the stronger of the
bullish and bearish evidence totals using the same weights and penalties above,
but without the final no-trigger-to-zero override. Both directional totals are
shown; the breakdown belongs to the displayed direction (bullish on an exact tie).
Without a fresh trigger, trigger and trigger-day volume earn zero, so the maximum
chart score cannot exceed 60 before penalties. Missing components are not rescaled or imputed.

The scanner's **setup score** uses the revised weights too; qualification rules
and research trade-plan gates remain unchanged. A chart assessment is not permission to trade, a probability,
or evidence of profitability. A strong ongoing trend may have a nonzero chart
score but no qualifying recent breakout and therefore no trade plan. At least
220 usable daily bars are required; otherwise the chart score is unavailable
with the available bar count, not zero. Intraday scores remain provisional and
stale/as-of/feed warnings apply to this assessment too.

## Volatility Studies

- **Bollinger Bands (20, 2):** SMA20 of closes plus/minus twice population standard
  deviation (`ddof=0`). Width is `(upper-lower)/middle * 100`. The narrow flag uses
  only the preceding 126 valid widths, not future observations or a universal
  fixed threshold. [Fidelity's Bollinger description](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/bollinger-bands)
  supports the band/volatility interpretation, not our score cutoffs.
- **TTM-style Squeeze:** BB fully inside Keltner means on; the first valid off bar
  after on means released. Red dots show on, green off, amber the release bar.
  We explicitly use the modern **EMA20 of close +/- 1.5 x Wilder ATR20** Keltner
  variant supplied by `ta`. It can differ from StockCharts' original-Keltner TTM
  implementation; this is not a promise of vendor-identical signals. Momentum is
  the last fitted value of a rolling 20-bar least-squares regression on
  `close - (current 20-bar Donchian midpoint + SMA20)/2`, following the public
  [StockCharts momentum construction](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/ttm-squeeze).
  Positive/negative and strengthening/weakening momentum use four histogram colors.
- **Donchian (20):** highest high, lowest low and midpoint of the **preceding** 20
  bars. The display is shifted one bar so today's candle cannot move its own
  breakout threshold. This is an explicit offset from the usual rolling channel
  described by [TradingView](https://www.tradingview.com/support/solutions/43000502253-donchian-channels-dc/).
- **ATR (14):** Wilder-smoothed true range, including gaps relative to the previous
  close; also display percentage change versus five sessions ago. It measures
  movement, not direction. [Fidelity's ATR guide](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/atr).

Indicators use the full history before slicing the selected 1-5-year view. Warmup
bars are unavailable, not invented zeroes: BB/Keltner/squeeze need 20 bars,
prior Donchian 21, ATR 14, regression momentum 39. The 126-bar width reference
needs 146 total bars. Current-day values and scores remain provisional. Visual
toggles do not change scores. Pan/zoom and crosshairs are synchronized between
price, squeeze and ATR, including future earnings whitespace.

Compression evidence overlaps other technical indicators; do not interpret the
15-point allocation as independent statistical evidence. It is a bounded initial
heuristic, not fitted or validated performance. Neither compression nor release
alone bypasses the existing fresh held-signal, score, freshness or trade-plan gates.

## Anchored VWAP Recommendation

For evaluating a recovery after a prior peak, default to a significant swing-high
anchor. A price reclaim indicates trading above the volume-weighted average since
that peak; a rising AVWAP adds trend agreement. This is our interpretation for the
requested review workflow, not a validated prediction of future returns.
[StockCharts' AVWAP explanation](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-overlays/anchored-vwap)
describes significant highs/lows and events as possible anchors, with average-price
support/resistance context. [TradingView's definition](https://www.tradingview.com/support/solutions/43000669764-anchored-vwap-drawing-tool/)
also starts the volume-weighted average at a chosen date.

The indicator does **not** identify current shareholders or their cost bases.
The same shares can trade repeatedly, buyers can exit, and some buyers bought
above the average. Thus, "above AVWAP" does not mean all buyers are no longer
underwater. It is a traded-price proxy for the selected period and feed.

- Default: highest confirmed swing high in the trailing 126 sessions. It must
  exceed all five preceding highs and be at least as high as the five following
  highs. Ties between valid pivots favor the latest. It is only known after the
  fifth later session; no AVWAP crossover event is emitted before or on that
  confirmation date. A loss/reclaim must remain held to qualify.
- Alternate swing low uses the mirrored rule and the lowest confirmed trough.
- Earnings uses the most recent usable calendar event in the last year with known
  timing: before-open anchors that session; after-close anchors the next returned
  trading session. Unknown/during-market times are not guessed. An older usable
  event can be selected if the latest event lacks timing; the exact anchor date
  is always shown and partial calendar coverage is flagged.
  This remains a daily-session approximation, not a timestamp-isolated
  post-announcement VWAP; a daily bar may include trades before the release.
- YTD uses the first returned session in the latest candle's calendar year.
  Custom dates use the first returned session on or after that date; dates
  outside the fetched history are unavailable, not silently substituted.
- Compute `sum(daily_vwap * volume) / sum(volume)` when all positive-volume days
  have valid provider daily VWAP values. Otherwise use HLC3 for the entire anchor
  segment and explicitly label it **Daily HLC3 estimate**. Never mix price methods
  silently, count zero-volume bars as trades, or reset an anchor on display zoom.
- Scores always use the default swing-high anchor for comparability. Changing
  the displayed anchor does not rescore a chart. An anchor can change after a
  new pivot confirms or an old one exits the window. This is current-snapshot
  analysis, not a historical walk-forward signal or trading backtest.

## Price Discovery and Daily Review

A close beyond the prior 252-session intraday high is labeled above the
**52-week high**. A close above every earlier high in the returned data is labeled
above the **fetched-history high**, with at least 252 prior bars required. Neither
is asserted to be an all-time high: the provider fetch covers about six years.
The current candle is excluded from both reference levels. These labels describe
price entering a higher range, not guaranteed follow-through.
[Schwab's breakout guidance](https://www.schwab.com/learn/story/find-breakout-stocks-with-unusual-volume)
also considers volume when examining breakout candidates; it does not validate
our weights or the selection of a particular anchor.

The initial minimum displayed score is 50, adjustable in the scanner. Daily review
takes the highest-ranked 10 or 20 eligible positive-score charts from the current
filters and scan, not stale saved snapshots. Ten charts at roughly 30 seconds each
is a five-minute review; twenty is ten minutes. This is a workflow target, not a
promised completion time or a requirement to fill the queue with weak charts.

Use next/previous buttons or Left/Right arrows. During review, D marks reviewed,
S saves and advances, X passes and advances. Input fields and dialogs keep their
normal keys. Scores, AVWAP state, price-range context, earnings and data warnings
remain visible in the compact review view. The next two charts preload, using a
bounded 30-second browser cache. Review decisions persist by scan session date;
saved picks persist separately and can be revisited with their snapshot dates.
The visible page refreshes rankings and the selected chart every 60 seconds and
on returning to the tab. Manual refresh also updates the selected chart. Zoom,
selection and the active review queue/decisions are preserved. This is page
polling, not a scheduled task or trade automation. No order is created.

## Data and Earnings

- [Alpaca historical bars](https://docs.alpaca.markets/us/reference/stockbars):
  `1Day`, `adjustment=split`, explicit configured IEX or SIP feed, every pagination
  token consumed. Six calendar years are requested so a 5-year display has SMA200
  warmup. Stocks with shorter histories show only available data.
- Keep prior history cached for 15 minutes and merge today's
  [Alpaca snapshot dailyBar](https://docs.alpaca.markets/us/reference/stocksnapshots-1)
  from the same configured feed, cached for 30 seconds. Only a valid bar dated
  today in New York is appended. Never synthesize a candle from a latest trade,
  reuse a previous-session snapshot as today, or append a future-dated bar.
  Charts, SMA/AVWAP, rankings and research plans use the same merged bars.
- Label today's candle, score and plan provisional, including after close until
  the historical path supplies it the following date. Current-day volume is
  partial, compared with full prior sessions, not extrapolated/time-normalized.
  Snapshot check time and latest feed-trade timestamp are distinct; the latter
  is available on the as-of label's tooltip. Polling is not streaming tick data.
- Missing snapshots show explicit prior-history/unavailable status. During
  regular/post-market hours, no current bar means no ranked signal or trade plan;
  provider failures exclude rankings even outside those hours. Pre-open without
  a current bar may display prior-session rankings but no plan. Closed periods
  can show prior-session context. Weekday/time checks are not an exchange holiday
  calendar; holiday/early-close expected-session handling remains KT-006 work.
- Split adjustments avoid split-induced crosses. Cash dividends remain in price
  changes: this is a price-chart model, not total-return performance analysis.
- IEX volume covers one exchange. It is NOT consolidated liquidity and can
  materially change volume scores. Use SIP entitlement for broader coverage;
  there is no silent fallback to a different feed.
- [Finnhub earnings calendar](https://finnhub.io/docs/api/earnings-calendar), also
  documented in its [official client](https://github.com/Finnhub-Stock-API/finnhub-python/blob/master/finnhub/client.py):
  use the event `date` and `hour`, never the fiscal `year`/`quarter` or EPS-history
  period as a report date. Labels distinguish before-open and after-close times.
- Rankings use a cached next-30-day calendar. Chart annotations fetch the selected
  1-5-year period plus 90 days ahead, in bounded windows. Calendar failures are
  marked unavailable/partial. Returned dates may change and historical coverage
  depends on the provider plan; an empty calendar is not proof there are no events.
- Upcoming events occupy whitespace on the time axis, never invented candles.
  Calendar markers are placed on the reported date; an after-close event is not
  shifted onto the following day's price candle.

## Scope and Validation

The new read-only `/api/technicals` router does not call order-placement services
or alter the morning VWAP strategy. Server caches are bounded, bars refresh after
15 minutes, and successful earnings responses after one hour. Each scan accepts
at most 100 symbols; the browser persists the chosen list, ticker, and range.

Before using rankings as a trading model, test point-in-time constituents including
delistings, publication-time earnings calendars, out-of-sample periods, spreads,
fees, dividends, short availability and borrow costs. Test bullish and bearish
results separately. Current constituents, subsequently adjusted data and today's
earnings calendar cannot produce an unbiased historical trading simulation.

## Verification

Run `python -m pytest -q` and
`node --test tests/test_dashboard.cjs tests/test_technicals.cjs`.
The optional `node tests/browser_technicals.cjs` requires Playwright and a running
offline preview at `http://127.0.0.1:8012` (override with `PREVIEW_URL`). Set
`BROWSER_CHANNEL=msedge` to use installed Edge instead of a Playwright browser.
It checks the real unconfigured state before intercepting market-data routes with
explicit synthetic fixtures. It exercises chart pixels, future earnings placement,
filters, fast selection races, 5-year visible history after mobile resizing,
AVWAP anchors, review shortcuts/progress, saved picks, errors and persisted preferences;
screenshots go to the system temp
directory or `SCREENSHOT_DIR`. This is not a live-provider acceptance test.
## Readiness queue and forward score study

Rankings and guided review put conditional research plans first, then Wait plans
with their blockers, then unavailable plans. Within each group, higher held-setup
scores come first. An intraday candle remains provisional. These labels are not
orders and do not change technical-alert or morning paper-trading rules.

**Score outcomes** compares the first observed completed-session score for each
Nasdaq-100 held trigger (symbol, side, kind, trigger date). The study runs on the
server without a browser. It captures the latest completed bar after the date
rolls over, before the next market open, including weekends. Missed cohorts are
not backfilled. Custom and S&P lists use the same readiness queue but are not
pooled into this fixed study. Score version and feed have separate journals.

Each cohort and its 5- and 20-session measurements are written once, in the
existing Supabase settings table or local SQLite (on Railway, a mounted volume
is required for SQLite). Keep the API service running for collection. The report
shows the most recent 120 calendar days; captured Wait and lower-score controls
remain in the denominator. Missing endpoints are not counted as zero returns.
Dates use observed SPY sessions; the stock and benchmark must both have the
matching next-session open and horizon close. Use split-adjusted prices. Excess
return is stock minus SPY for bullish signals and SPY minus stock for bearish.
These are research labels, not fills, stop/target simulations, or net returns.
Small samples and overlapping market exposures do not establish predictive skill.
## Market Radar

Open Market Radar in Daily Technicals or use /technicals#radar. Research only.
The radar and the technical alert inbox cannot place orders. The inbox now
labels bullish/bearish setups separately from watchlist exit reviews.

- Groups: 16 fixed, versioned, overlapping eight-name baskets (125 unique
  tickers), independent of chart filters or index choices. Use completed
  daily Alpaca history aligned to SPY through the prior session, not today's
  partial volume. Require 25 matched bars and at least $1M mean prior
  20-session dollar volume per stock, >=5 names and >=80% coverage per group.
  IEX-only activity is not consolidated volume.
- Breadth = percent above SMA20. Rank long and short separately by magnitude
  of five-session change, then median excess return vs SPY. Building requires
  >=20 percentage points of change and same-direction relative performance.
  Confirmed requires persistence on the preceding session plus at least 30%
  of members moving in that direction on >=1.5x normal volume. Member detail
  includes daily range breaks, failed breaks and recent held peak-AVWAP
  crosses. These contextual signals do not change the ranking or daily score.
- Short interest: FINRA consolidated short interest, most recent reported
  settlement in a 45-day window versus prior reported quantity. Display
  settlement, not presumed publication dates. Changes across flagged splits
  are suppressed; days-to-cover sentinels are not observations. The data can
  lag and never enter replay. Reports are cached for an hour.
- Crypto: Kraken linear perpetual analytics for PF_XBTUSD and PF_ETHUSD,
  using aligned completed hourly closes. Compare spot and open interest
  over 4h/24h, sum hourly relative funding and unsigned liquidation volume,
  and check ending basis. Deribit inverse perpetuals show a separate, current
  8h funding, USD open interest and mark/index premium snapshot. Do not add
  quantities across venues. Missing values are not zero. Cache: five minutes.
- Validation: replay up to 126 sessions with today's membership (selection
  bias); separately capture observed flags using the durable outcomes store
  at 06:00-08:59 ET polling every 30 minutes, or on pre-open/weekend reads.
  No retrospective insertion for missed days. The first capture establishes
  the initial state. Frozen member lists and separate side flags prevent
  counting every refresh. Results are recalculated from currently available
  split-adjusted history. Storage failures are reported separately from replay.
- Measure the equal-weight group's excess return vs SPY from next open to
  the 1st, 5th and 20th closes, negated for short signals. A miss is flat or
  adverse; worst close uses the least favorable daily excess (capped at zero).
  Comparison is the same-date set of mixed-basket stocks excluding members
  of the flagged basket. Require complete member prices. Outcomes overlap and
  are not independent. Lead is sessions to the first subsequent member close
  outside its prior 20-session range on that side, excluding flags already
  breaking. Not a comparison to archived news, a prediction or executable P&L.
  Borrow costs, slippage and availability are not modeled.

## Pinned watchlist

The top watchlist is independent of the scan universe, saved review picks, and
alert monitoring. Paste up to 100 tickers in display order, or pin the current
chart. Removing a ticker from the editor removes its pin; an empty list clears
all pins. It persists in browser local storage, not across devices.

Each ticker opens its chart and refreshes its assessment once a minute while
the page is visible. Review entry requires an eligible bullish conditional
plan scoring at least 50. Wait distinguishes a loaded but under-threshold or
blocked entry from Loading, Data error, Refresh needed and More history.
Short-history tickers show their available bar count against the 220-bar minimum.
A Setup score is shown for eligible triggers;
otherwise Chart identifies the broader directional score. Provisional bars
remain labeled. These are research labels, do not check holdings, do not place
orders, and do not call an LLM.

Owned and Watching scroll separately. Personal-stop breaches sort first in
Owned, then completed technical exit reviews, preserving input order within
each tier. Watching stays in input order. The red banner and counts cover all
pins, even when filtered or collapsed. Select the banner to expand and isolate
all current exits. Checks run only on visible page refreshes, not in the background.

Whole-tile traffic colors and counts summarize the list without notifications:
- Red: exit review for an Owned long position. Its latest daily bar close is at
  or below a personal stop, OR an eligible bearish setup scores at least 50 with
  a held trigger and an explicitly completed (non-provisional) daily bar.
- Green: a bullish conditional entry plan scores at least 50, or an Owned stock
  has bullish chart context scoring at least 50 without an eligible entry setup.
  Holding firm describes technical evidence, not a guarantee of safety.
- Amber: caution/wait, including weak or provisional bearish evidence, blocked
  entries, and bearish setups on stocks not labeled Owned. A low score alone
  never makes a tile red.
- Gray: unknown, loading, failed, stale, or insufficient data/history.

Mark tickers as Owned in the editor and optionally enter a personal stop price.
This is a manual long-position label, not a broker connection or stop order.
Stop checks use the latest daily-bar close returned by the feed, not intrabar lows
or a continuous live quote. A breach remains red only while that price is at or
below the stop; it is not a persistent execution/event log. Missing/stale data
suppresses action colors, including stop checks. Require a snapshot fetched
within 120 seconds and, during regular hours, a current-day bar with a trade
within 15 minutes. Prior closes require premarket or closed status and a bar
matching the latest SPY session within five calendar days. A valid current price can
trigger a stop review even if a new listing lacks history for its full score.
No orders, messages, or push notifications are sent by this watchlist.
Needs review filters entry and exit prompts; Data / scoring issues isolates
failed, stale, missing and incomplete assessments (including unscored stop breaches).
The v2 local record atomically preserves ticker order, ownership, and optional
`stops` keyed by ticker. Removing a ticker or its Owned label removes its stop.
Existing v1 ticker lists are read without loss and upgraded on the next save.
## First-session VWAP and score interpretation

Select "First trading day available (IPO)" to accumulate VWAP from the earliest
bar returned by the feed, rather than a confirmed peak. This works with a single
bar and is independent of the chart's 1-5 year visible range. For new listings
this may be the first trading session; the app does not verify the listing date.
For older stocks the six-year retrieval window can exclude earlier trading.
Custom date remains available for a specific session. Anchor mode/date are saved
per ticker in this browser. Scanner scores retain their fixed peak-VWAP anchor;
changing a visual anchor does not rewrite rankings or tracked score outcomes.

The chart explanation separates positive evidence points, deductions, strongest
contributors, partial/missing confirmation, and entry-plan readiness. A score of
67 means 67 net checklist points on the selected side, not 67% odds, a school
grade, or a calibrated quality tier. The weights and thresholds are unchanged.
Short-history listings still require 220 bars for the full score, even though
their available candles and VWAP can be shown immediately.
## Chart workspace

Evidence and study controls start collapsed. The score summary exposes plan
readiness and the gap to 90; expand it for earned, missing and deducted points.
The ledger accounts for all components, including any rounding/floor adjustment.
Missing points are not a prediction that those conditions will occur together,
and the original score model is unchanged.

Daily / Weekly changes the candle display, not the research timeframe. Weekly
OHLCV combines the available sessions in each Monday-start week; studies and
AVWAP are sampled at the last available daily point in that week. SMA 20 still
means 20 daily sessions, not 20 weeks. Scores, plans and alerts remain daily.
The first/last displayed weeks can be partial. Actual earnings dates remain in
the calendar and weekly crosshair; markers are placed in their corresponding week.

Auto price scales the visible candles, excluding distant overlays from the
vertical range. Switch it off for manual price-axis scaling. Company names load
separately from the existing Finnhub profile source and are cached; unavailable
names do not prevent a chart from loading.

Auto range draws full-width dashed support and resistance for the longest qualifying
60, 40 or 20 session base. It excludes the latest candle, then compares that
candle's close with the fixed extremes. A forming bar is marked provisional.
Both boundaries need two tests within 15% of the width, separated by at least
a quarter of the window. The width cannot exceed six median true ranges;
the two half-window average closes cannot drift by more than 30% of the width.
This is a display heuristic, not a score, alert, or guarantee. Weekly mode
uses the same daily levels. Zoom to range restores automatic price scaling;
Fit chart restores the chosen history.

Range history scans the selected daily history backward, skipping each matched
base to avoid a new overlapping pair of lines every day. Recent ranges shows up
to three, with the latest pair brighter. All ranges includes every matched base;
Current only requires a match on the latest candle. Hover over a line for its
dates, or select a dated range to isolate it and use Zoom to range. Identical
prices share one line. Historical levels extend across the chart for comparison;
they were not known before the base formed. The mode and visibility persist
locally, but a dated selection applies only to that chart.

Draw line arms a click on the chart. Enter a date (default today) and note,
then save. Saved lines also permits numeric entry, editing and deletion.
Select either range price to prefill a separate editable line. Solid gold
lines are stored per ticker in this browser with their own date and original
creation and modification timestamps. Older lines default to their creation day.
They survive interval/range changes and reloads but do not sync across devices.
They are annotations only, never orders or alerts. Full screen expands the chart
workspace including company name and controls.
