# Witching Hour

Small Solana tokens trade around the clock. Their liquidity does not. The same token at the same price is a different risk at 04:00 than at 20:00: thinner trading, wider candles, deeper wicks.

**Witching Hour** takes any Solana pool, builds its hour-of-the-week picture from CoinGecko's hourly candles, and says honestly which of those patterns are real and which are noise. Nothing here is advice: it describes what happened in past hours and never says what to do.

For whom: someone holding or trading a small Solana token who has to decide when to place an exit, where to put a stop, and whether to hold overnight in their own time zone.

Built for the CoinGecko x Superteam "Long Tail" hackathon, Trading track. The judging question there is "are the numbers right, and is the risk handled?", so the statistics are pure modules with tests, and every figure shows the sample behind it.

Data by CoinGecko API.

## Try it in 90 seconds

```
set -a; . /path/to/your.env; set +a      # a file holding COINGECKO_API_KEY=...
node server.mjs                          # then open http://localhost:8801
```

Click one of the three pools on the first screen, or paste an address. These were found by running the tool (UTC, 32 to 42 full weeks of history, 1,000 shuffles per measure):

| Pool (address) | What it shows |
|---|---|
| SOL / USDC on Orca `Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE` | Clear pattern on all three measures (p = 0.001 each, the smallest the 1,000 shuffles can give). Many single hours stand out for volume, both busy ones around the US open and thin ones after midnight. |
| WIF / SOL `EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx` | Clear pattern (p = 0.001 on all three). Volume and range peak Wednesday to Friday 13:00 to 16:00 UTC. |
| Fartcoin / SOL `Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw` | Clear pattern (p = 0.001, 0.001, 0.002). Widest candles Monday to Friday 13:00 to 16:00 UTC. |
| PENGUIN / SOL `DRAf8QxQY86h7yeHdo9GytXAF6GoTTT8oZjknwXV6dCS` | **No pattern.** p = 0.34, 0.08 and 0.63. Not one hour stands out, so every cell on the dial is hatched. |

Then, in this order:

1. Look at the dial: solid cells stand out from luck, hatched cells could be luck. Press **Table** for the same picture as numbers.
2. Switch the measure (volume, range, wick) and the zone (your own, UTC, any other). The dial and the sentence beside it change.
3. Move through the sections: whether the pattern is real, an exit planner for your waking hours and order size, the stop map, session shares, overnight moves, a calendar file, a share image.
4. Change the pool's zone to UTC, copy the address bar: the link reopens the same view.

## How CoinGecko data drives it

Everything on the page is computed from these CoinGecko on-chain endpoints. The browser never calls CoinGecko; it calls this site's `/api`, and the server holds the key.

| CoinGecko path (under `/onchain`) | Used for |
|---|---|
| `/networks/solana/pools/{pool}/ohlcv/hour?before_timestamp=&limit=1000&currency=usd` | The hourly candles `[t, o, h, l, c, volumeUsd]`. Every statistic comes from these. The server pages back about 6 calls (about 228 days, about 5,500 candles) and returns them in one response (`/api/history`). |
| `/networks/solana/pools/{pool}?include=base_token,quote_token,dex` | Pool name, exchange, creation date, liquidity, 24-hour volume. |
| `/networks/solana/tokens/{token}/pools?sort=h24_volume_usd_desc` | A token address resolves to its busiest pool, and the page says which. |
| `/search/pools?query=&network=solana` | Search by name. |
| `/networks/solana/trending_pools` | The pools on the first screen. |

### The proxy (`api/cg.js`, `api/history.js`)

- Vercel serverless style (`export default async function handler(req, res)`), GET only.
- `api/cg.js` forwards only the four paths above, with a strict allow-list of exact path patterns and query keys. Anything else is a 400. Candles are reachable only through `api/history.js`.
- The key is read from `process.env.COINGECKO_API_KEY` and sent only as the `x-cg-pro-api-key` header. It is never in a URL, a response, an error or a log line (a test checks this).
- In-memory cache (5 minutes for pool data, 15 minutes for candles) plus `Cache-Control: s-maxage`, in-flight de-duplication, a per-IP rate guard (90 requests a minute for `cg`, 20 for `history`), and upstream errors turned into short plain JSON (`not_found`, `rate_limited` with `retryAfter`, `upstream`, `timeout`).
- Each call is held to about 7 seconds. If the history is not complete by then the answer carries a `cursor`, and the page asks again and joins the pieces.

## How Solana is used

The tool is built on Solana's on-chain DEX pools: it validates Solana (base58) addresses, accepts either a pool or a token mint, reads pool candles for pools on Orca, Raydium, Meteora, PumpSwap and others through CoinGecko's `solana` network, and resolves a token mint to its most active pool. It reads market data only: there is no wallet, no transaction, and no program of its own. That is deliberate. The question it answers (when is a small Solana pool thin) needs data, not custody.

## Run it

Requirements: Node 20 or later. No dependencies, no build step.

**With a key** (fast, about 228 days of history):

```
set -a; . /path/to/your.env; set +a
node server.mjs
```

The env file only needs `COINGECKO_API_KEY=...`. `.env*` is in `.gitignore`. Never commit the key.

**Without a key**: `node server.mjs` falls back to the public GeckoTerminal API (`https://api.geckoterminal.com/api/v2`, the same paths without `/onchain`). It is slow (a handful of calls a minute: a pool's history arrives in a few pieces with waits in between, and the page says so) and reaches about 180 days.

Port 8801 (`PORT=8802 node server.mjs` for another). `server.mjs` uses Node built-ins only: it serves `public/` and mounts every `api/*.js` handler, so there is no Vercel account needed.

**Tests**: `npm test` (Node's built-in runner, 80 tests, no network).

**Deploying to Vercel**: import the folder, set `COINGECKO_API_KEY` in the project's environment variables. `vercel.json` sets the output directory, clean URLs, function time limits and security headers.

**Look at a pool from the command line**: with the server running, `node scripts/scan.mjs <pool> [<pool> ...] [--zone=UTC] [--shuffles=1000]` prints the verdict and the standing-out hours for each measure.

## The method in brief

Full definitions and formulas are on the in-app Methods page (`/methods`).

- **Hour of the week.** Each hourly candle goes into one of 168 cells (day by hour) by the wall clock of the chosen zone, with clock changes handled by bucketing on local time. Hours with no trades count as zero volume and are left out of range and wick.
- **Three measures, each a median per cell.** Volume in US dollars; range = high / low - 1; wick = 1 - low / open.
- **Shuffle test.** Inside each week, deal the 168 hourly values out again to random hours of that week (seeded, 1,000 shuffles), rebuild the 7 x 24 table, and measure the gap between the highest and lowest cell. p = (k + 1) / (1,001), where k is the number of shuffles with a gap at least as large. Fewer than 4 full weeks: "not enough weeks to tell", no verdict.
- **168 hours at once.** Each cell gets its own two-sided p-value from the same shuffles, and the hours are marked with the Benjamini-Hochberg rule at a 10% false discovery rate (about one in ten solid hours may still be luck). Solid on the dial means it stands out; a dark outline marks a reliably thin (low) hour; hatched means it could be luck. The numbers table also shows the stricter max-statistic count (Westfall and Young).
- **Exit planner**, **stop map** (hit when a candle's low reaches the level; how far below the stop that candle closed; gaps counted), **sessions** (UTC thirds), **overnight** (price at bed against price at waking) and the **calendar file** (RFC 5545, a daily event in your zone) are defined on the Methods page and covered by tests.

## What it cannot say

- Past hours do not promise future hours.
- A pool's habits change when its holders change.
- Hourly candles hide the order inside the hour, and a candle low can be a single trade.
- About one in ten solid hours may still be luck. The overall verdict is a separate, stricter statement about the whole picture.
- The history is limited to about 228 days; young pools get no verdict below 4 full weeks.

## Layout

```
api/cg.js, api/history.js    the proxy (Vercel serverless style)
lib/upstream.js              key handling, fetch, cache, rate guard
server.mjs                   local dev server, Node built-ins only
public/                      the site: index.html, methods.html, css/, js/, fonts/
public/js/lib/               pure statistics modules (tested)
test/                        node --test
scripts/scan.mjs             command-line scan of pools
```

Fonts (Fraunces, Schibsted Grotesk) come from the `@fontsource-variable` npm packages, Latin subset only, self-hosted in `public/fonts/` under the SIL Open Font License. No analytics, no third-party scripts, no CDN.

Data by CoinGecko API.
