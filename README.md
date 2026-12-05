# Depeg Arb Desk

Read-only dashboard for spotting depegs between pegged or wrapped assets and their fair value.
It never touches a wallet or a key. It shows the opportunity and links out to the venue.

**Wrapped BTC markets are live**: fair value from the Hyperliquid BTC perp mid, executable quotes from the
KyberSwap aggregator (best route on each chain, against USDC, gas included). Both are public APIs with no key.
**Solana LSTs and the two NAV examples still run on the mock adapter** and are tagged MOCK on every row.
Set `LIVE_SOURCES=none` to run everything on mock data.

## Run it

```bash
npm install
cp .env.example .env.local   # optional, defaults work
npm run dev                  # http://localhost:3000
```

Needs Node 20 or newer. For always-on use, run `npm run build && npm start` as one long-lived process.

## 1. Design rationale

**Layout.** One persistent header carries the three things that change every number on screen: trade size,
poll interval and the clock (Adelaide time, 12-hour). Under it sits the feed banner, then the page. The board is
a single dense table so the eye runs down one column to compare. On a phone the table becomes cards and the
controls scroll away, but the red feed banner stays pinned.

**Hierarchy.** The board is ranked by the number that decides whether a trade exists: the gap that is left after
pool fee and price impact at your size ("Net @size"). It is the only bold, coloured figure in each row. Spot gap,
fill price, fair value, liquidity and max size sit beside it in plain weight as the supporting evidence. Alert
state and feed state are small badges at the end of the row.

**Colour logic.** Colour is used for meaning and nothing else.

| Colour | Meaning |
| --- | --- |
| Green | Discount to fair value, outside the band (buy) |
| Amber | Premium to fair value, outside the band (sell or mint) |
| Grey | Inside the band, or the gap does not survive costs |
| Red | Feed is stale, blind or failing |

Because colour is reserved, chart series are told apart by line style (solid, dashed, dotted), cell flashes on
update are a neutral highlight, and the MOCK badge is a dashed grey outline.

**No layout shift.** Monospace font with tabular figures, a fixed-layout table with set column widths, and a
flash that only animates background colour.

## 2. Component tree and data types

```
app/layout.tsx
└─ DeskProvider            lib/store.tsx     polling, trade size, alert engine, alert log, toasts
   └─ AppShell             components/AppShell.tsx
      ├─ header            nav, MOCK badge, size presets + custom, poll interval, Adelaide clock
      ├─ FeedBanner        red banner on every page while any feed is not OK
      ├─ toasts            in-app alerts
      └─ page
         ├─ /                 app/page.tsx              Opportunities board
         │  ├─ filters        kind, direction, chain, min liquidity
         │  ├─ table (lg+)    sortable; Flash, Sparkline, PhaseBadge, FeedBadge, venue link
         │  └─ cards (<lg)    same data, stacked
         ├─ /asset/[id]       app/asset/[id]/page.tsx   Asset detail
         │  ├─ fair value card + one card per chain/venue (side by side)
         │  ├─ GapChart       1h / 24h / 7d / 30d, threshold bands shaded
         │  ├─ arb route      plain-English text from config
         │  ├─ DepthChart     net gap vs trade size
         │  └─ events table   start, peak gap, duration, how it resolved
         ├─ /alerts           app/alerts/page.tsx       Alerts manager
         │  ├─ rule table     fire %, re-arm %, reads to confirm, size, direction, in-app, Pushover priority
         │  └─ fired log
         └─ /health           app/health/page.tsx       Feed health
            └─ feed table     status, last OK, latency, error, "Probe all now"
```

Server side:

```
app/api/snapshot    one poll of every market      lib/server/snapshot.ts
app/api/history     gap series for the chart      lib/server/history.ts
app/api/sparklines  24h series for the board
app/api/events      past depeg events             lib/engine/events.ts
app/api/health      active probe of every feed
app/api/notify      Pushover delivery (keys stay on the server)
```

Core types live in `src/lib/types.ts`. The important ones:

- `AssetConfig` one entry per asset: kind, quote unit, `reference` (fair value source), `markets[]`
  (chain, venue, source, params, links), route text, alert defaults.
- `FeedAdapter` (`src/lib/adapters/types.ts`): `getPrice`, `getReference`, `getQuote(size, side)`, `getHealth`.
- `MarketSnapshot` everything the UI shows for one market: spot mid, fair value, spot gap, a `ladder` of quotes
  at nine sizes from $1k to $1M, max size, feed status, last OK time, error.
- `AlertRule`, `AlertState` (`armed`, `fired`, `rearming`), `AlertLogEntry`.
- `FeedHealth` status per source and chain: `ok`, `retrying`, `stale`, `blind`.

All fields ending in `Pct` are percent points (0.42 means 0.42%).

### How the numbers are defined

- **Gap** = (spot mid - fair value) / fair value.
- **Fill @size** = average fill price for that size, pool fee and price impact included.
- **Net @size** = the gap measured from the fill price instead of the mid. Positive means profit is left before
  redemption, bridge, gas and hedge costs. This is the ranking column and the alert trigger.
- **Max size** = largest trade whose average fill still beats fair value (interpolated on the quote ladder).
- Fair value: Hyperliquid BTC perp mid for wrapped BTC, stake-pool exchange rate in SOL for liquid staking
  tokens (never 1 SOL), on-chain NAV for NAV-backed tokens.

### Adding an asset

Add one entry to `ASSETS` in `src/lib/config/assets.ts`. Nothing else changes. The mock adapter invents a
plausible profile for any market id it has not seen, so a new entry shows up immediately.

## 3. What is in the box

All four screens work. Live sources are implemented in `src/lib/adapters/live/index.ts` (`HyperliquidAdapter`,
`KyberswapAdapter`). The mock (`src/lib/adapters/mock.ts`) is a deterministic function of the clock, so its history
is consistent with its live numbers. Set `MOCK_FAILURES=on` to make it simulate a flaky feed and see the red banner.

Notes on the live numbers:

- Spot mid is the midpoint of a $1k buy and a $1k sell quote. "Fill @size" is a real quote for that size with gas.
- On Ethereum, gas can make a $1k trade unprofitable while $10k works. Max size reports the last profitable size.
- USDC is treated as 1 USD.
- Liquidity is not available from an aggregator quote, so that column shows "--" for live rows.
- Live history starts when the server starts and is held in memory, so charts and sparklines fill in over time
  and reset on each redeploy.
- A market whose price is more than 25% from fair value is rejected as a likely wrong address or decimals.

## 4. Wiring up real data

The remaining adapters are stubs in `src/lib/adapters/live/index.ts`, each with a TODO describing the call.
Turn them on one at a time, for example `LIVE_SOURCES=hyperliquid,kyberswap,jupiter`. Anything not listed stays mock.

| Source | What to implement | Needs |
| --- | --- | --- |
| `hyperliquid` | done | nothing (public) |
| `kyberswap` | done | nothing (public). Set `KYBER_CLIENT_ID` to your own app name if you like |
| `dexscreener` | `getPrice` from the pairs endpoint; `getQuote` from an estimate or an aggregator | pool addresses in config |
| `uniswap-v3` | `getPrice` from `slot0()`; `getQuote` from QuoterV2, batched with Multicall3 | `ETH_RPC_URL`, `BASE_RPC_URL`, `ARBITRUM_RPC_URL`, `ARC_RPC_URL`, pool addresses |
| `jupiter` | `getPrice` and `getQuote` from the quote API | `JUPITER_API_KEY` if your plan needs it |
| `solana-stake-pool` | `getReference` = pool lamports / pool token supply | `SOLANA_RPC_URL`, stake pool accounts |
| `nav-contract` | `getReference` from `backingPerToken()` or `convertToAssets()` | RPC URL, contract addresses |

Also needed before trusting it with money:

1. **Addresses.** Fill every `TODO_` in `config/assets.ts` (cirBTC token and pools, Arc venue, tBTC on Arbitrum,
   stake pool accounts, the two example NAV tokens). Verify the token addresses and mints already in the file
   against the issuer's docs. They were written from memory.
2. **Durable history.** Live history is an in-memory buffer (`recordHistory` in `lib/server/snapshot.ts`).
   Swap it for SQLite or Postgres so charts and the events table survive a restart.
3. **Background alerting.** The alert engine (`lib/engine/alerts.ts`) is a pure function that currently runs in
   the browser, so alerts only fire while a tab is open. For phone alerts while you are away, run the same
   function in a small always-on worker that calls `buildSnapshot()` on a timer and posts to Pushover.
4. **Pushover keys.** `PUSHOVER_APP_TOKEN` and `PUSHOVER_USER_KEY`. The Alerts screen has a test button.
5. **Hosting.** Feed health and last-good values live in process memory. Run one long-lived Node process
   (a small VPS or your own machine), not a serverless deployment.
6. **Rate limits.** Each poll asks every market for nine quotes. Batch RPC calls and keep the poll at 30 to 60
   seconds, or shorten `LADDER` in `lib/engine/compute.ts`.
7. **Costs not modelled.** Gas, bridge fees, redemption or unstake fees, hedge funding and settlement delay are
   not in "Net". Add them per asset if you want the ranking to be net of everything.

## Choices made without asking

- Framework versions are whatever is current on npm (Next.js App Router, React, Tailwind v4, Recharts).
- Fonts are the system monospace stack, so the build needs no network.
- Alert rules, the alert log, trade size and poll interval are saved in the browser (localStorage).
- "Inside band" means net gap below the asset's re-arm level. Between re-arm and fire a row is coloured but
  not alerting.
- Alerts never fire from a feed that is not OK.
- Health is tracked per source and chain (for example `uniswap-v3:base`), so one bad RPC only flags its own markets.
- The primary venue link for EVM tokens is the Dexscreener token page. Add defined.fi or any other link as
  another entry in a market's `links` array.
- Route text is example wording. I have not verified cirBTC redemption mechanics. Confirm with the issuer.
- This is a monitoring tool, not financial advice.
