# Witching Hour

Small Solana tokens trade around the clock. Their liquidity does not. The same token at the same price is a different risk at 04:00 than at 20:00: thinner trading, wider candles, deeper wicks.

**Witching Hour** takes any Solana pool, builds its hour-of-the-week picture from CoinGecko's hourly candles, and says honestly whether that picture is real or luck. Nothing here is advice: it describes what happened in past hours and never says what to do.

<!-- LEAD: fill these two lines before submitting
Live site: (link)
Video, 3 minutes: (link)
-->

![SOL / USDC: thin between 03:00 and 06:00 UTC, a pattern that survives both tests](docs/sol-usdc.png)

| A pool with no pattern, and the page says so | The survey of the 80 busiest pools |
|---|---|
| ![PENGUIN / SOL, every cell hatched](docs/penguin.png) | ![Survey table](docs/survey.png) |

Built for the CoinGecko x Superteam "Long Tail" hackathon, Trading track. The judging question there is "are the numbers right, and is the risk handled?", so the statistics are pure modules with tests, and every figure shows the sample behind it.

Data by CoinGecko API.

## What only this one does

Other entries this week also draw Solana by the clock. What is not found elsewhere:

- **Any pool.** Paste a pool or a token address, or search by name. Not four fixed pairs.
- **A test of real against luck.** Inside each week the hours are dealt out again at random, 1,000 times. A pattern counts only if it is bigger than what the shuffles make. Each single hour is tested too, with false discovery control for looking at 168 hours.
- **A check on weeks the pattern was not found in.** Find the pattern in the first half of the weeks, then see whether it shows up again in the second: *held* or *did not hold*, with the rank correlation behind it. When this and the shuffle test disagree, the page says so and takes the cautious reading.
- **A survey of the busiest pools.** Both tests were run on the 80 busiest Solana pools we could find on 15 Dec. Volume, which is what the first dial shows: **30 keep a weekly clock that survives both tests, 10 do not, and 40 have too little history** (under 8 full weeks, mostly days-old launches). Pools are judged together with the same 10% false discovery control as the hours. The table is on the first screen, sortable, and each row opens the pool. The numbers are in `public/data/survey.json`; `study/survey.mjs` makes them.
- **My week.** Paste a public wallet address and see the hours when most of what the wallet holds is thin, with the same real-or-luck marks for each token.
- **Recency.** A pool whose last 24 hours look nothing like its history gets one plain sentence with both numbers (PENGUIN, below, traded 13 times its usual day).

## Judge path, under a minute

```
set -a; . /path/to/your.env; set +a      # a file holding COINGECKO_API_KEY=...
node server.mjs                          # then open http://localhost:8801
```

1. The first screen already shows a dial: SOL / USDC, saved on 15 Dec. Read the sentence under it. Press **Open SOL / USDC** to load it live (about 5 seconds, with a progress bar).
2. Press **Show the table** under the survey sentence on the home page; sort a column; open a row.
3. Open **PENGUIN / SOL** from the list of three: no pattern the shuffle test can tell from luck, a note that its last day was 13 times a normal one, and a later-weeks check that passes weakly, so the page says the two disagree and reads it as luck.
4. Open **My week**, paste any public wallet address.

## More pools to try

Found by running the tool (UTC, 32 to 42 full weeks of history, 1,000 shuffles per measure):

| Pool (address) | What it shows |
|---|---|
| SOL / USDC on Orca `Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE` | Clear pattern on all three measures (p = 0.001 each, the smallest the 1,000 shuffles can give), and it held in the later weeks (rank correlation 0.86 for volume). Busy around the US open, thin after midnight. |
| WIF / SOL `EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx` | Clear pattern (p = 0.001 on all three). Volume and range peak Wednesday to Friday 13:00 to 16:00 UTC. |
| Fartcoin / SOL `Bzc9NZfMqkXR6fz1DBph7BDf9BroyEf6pnzESP7v5iiw` | Clear pattern (p = 0.001, 0.001, 0.002). Widest candles Monday to Friday 13:00 to 16:00 UTC. |
| PENGUIN / SOL `DRAf8QxQY86h7yeHdo9GytXAF6GoTTT8oZjknwXV6dCS` | **No pattern the shuffle test can tell from luck.** p = 0.34 for volume. The later weeks follow the earlier ones only weakly (0.18), so the two checks disagree and the page reads it as luck. |

## How CoinGecko data drives it

Everything on the page is computed from these CoinGecko on-chain endpoints. The browser never calls CoinGecko; it calls this site's `/api`, and the server holds the key.

| CoinGecko path (under `/onchain`) | Used for |
|---|---|
| `/networks/solana/pools/{pool}/ohlcv/hour?before_timestamp=&limit=1000&currency=usd` | The hourly candles `[t, o, h, l, c, volumeUsd]`. Every statistic comes from these. The server pages back about 6 calls (about 228 days, about 5,500 candles). |
| `/networks/solana/pools/{pool}?include=base_token,quote_token,dex` | Pool name, exchange, creation date, liquidity, 24-hour volume. |
| `/networks/solana/tokens/{token}/pools?sort=h24_volume_usd_desc` | A token address resolves to its busiest pool, and the page says which. Also My week, for each holding's main pool. |
| `/search/pools?query=&network=solana` | Search by name. Pools with absurd liquidity are marked and listed last. |
| `/networks/solana/trending_pools` | The pools on the first screen, and the starting list of the survey. |
| `/networks/solana/tokens/multi/{tokens}` | My week only: prices of up to 30 tokens at a time, to value a wallet. Server side. |

### The proxy (`api/cg.js`, `api/history.js`, `api/wallet.js`)

- Vercel serverless style (`export default async function handler(req, res)`), GET only.
- `api/cg.js` forwards only the four paths it lists, with a strict allow-list of exact path patterns and query keys. Anything else is a 400. Candles are reachable only through `api/history.js`; prices only through `api/wallet.js`.
- The key is read from `process.env.COINGECKO_API_KEY` and sent only as the `x-cg-pro-api-key` header. It is never in a URL, a response, an error or a log line (tests check this).
- In-memory cache, in-flight de-duplication, a per-client rate guard on each endpoint, a per-client share of the hourly upstream budget and a global hourly breaker. Upstream errors become short plain JSON (`not_found`, `rate_limited` with `retryAfter`, `upstream`, `timeout`).
- Each history call is held to about 7 seconds. If the history is not complete by then the answer carries a `cursor`; the page also asks for two pages at a time (`pages=2`) so it can show progress.

## How Solana is used

- **Market data.** Pools on Orca, Raydium, Meteora, PumpSwap and others, through CoinGecko's `solana` network. Addresses are validated as base58, and a token mint resolves to its busiest pool.
- **The chain itself, in My week.** The server reads a wallet from a public Solana RPC node with two calls and no others: `getTokenAccountsByOwner` (both token programs) and `getBalance`. Only a public address is accepted; the page refuses anything that looks like a seed phrase or a private key before it leaves the browser. The address is rate limited, kept in memory for 30 seconds in hashed form, and never logged. Set `SOLANA_RPC_URL` to use another node.
- There is no signing, no transaction and no program of its own: the question (when is what I hold thin) needs a look, not custody.

## Run it

Requirements: Node 20 or later. No dependencies, no build step.

**With a key** (fast, about 228 days of history):

```
set -a; . /path/to/your.env; set +a
node server.mjs
```

The env file only needs `COINGECKO_API_KEY=...`. `.env*` is in `.gitignore`. Never commit the key.

**Without a key**: `node server.mjs` falls back to the public GeckoTerminal API (`https://api.geckoterminal.com/api/v2`, the same paths without `/onchain`). It is slow and reaches about 180 days. My week was built and tried only with the key.

Port 8801 (`PORT=8802 node server.mjs` for another). `server.mjs` uses Node built-ins only: it serves `public/` and mounts every `api/*.js` handler, so there is no Vercel account needed.

**Tests**: `npm test` (Node's built-in runner, 121 tests, no network).

**The survey**: `node study/survey.mjs` (key sourced as above) takes about 5 minutes the first time, writes `public/data/survey.json` and `public/data/home.json`, and caches raw responses in `study/.cache` (git-ignored), so a second run uses no calls and gives the same numbers. `--fresh` starts over.

**Deploying to Vercel**: import the folder, set `COINGECKO_API_KEY` in the project's environment variables. `vercel.json` sets the output directory, clean URLs, function time limits and security headers.

**Look at a pool from the command line**: with the server running, `node scripts/scan.mjs <pool> [<pool> ...] [--zone=UTC] [--shuffles=1000]` prints the verdict and the standing-out hours for each measure.

## The method in brief

Full definitions and formulas are on the in-app Methods page (`/methods`).

- **Hour of the week.** Each hourly candle goes into one of 168 cells (day by hour) by the wall clock of the chosen zone, with clock changes handled by bucketing on local time. Hours with no trades count as zero volume and are left out of range and wick.
- **Three measures, each a median per cell.** Volume in US dollars; range = high / low - 1; wick = 1 - low / open.
- **Shuffle test.** Inside each week, deal the 168 hourly values out again to random hours of that week (seeded, 1,000 shuffles), rebuild the 7 x 24 table, and measure the gap between the highest and lowest cell. p = (k + 1) / (1,001), where k is the number of shuffles with a gap at least as large. Fewer than 4 full weeks: "not enough weeks to tell", no verdict.
- **168 hours at once.** Each cell gets its own two-sided p-value from the same shuffles, and the hours are marked with the Benjamini-Hochberg rule at a 10% false discovery rate (about one in ten solid hours may still be luck). Solid on the dial means it stands out; a dark outline marks a reliably thin (low) hour; hatched means it could be luck. The numbers table also shows the stricter max-statistic count (Westfall and Young).
- **Earlier against later weeks.** Split the weeks at the Monday nearest the middle. The statistic is the Spearman rank correlation between the 168-cell median profiles of the two halves; its threshold comes from shuffling the later half inside each week (1,000 times). It *held* when the correlation is positive and at most 5 in 100 shuffles reached it. Needs 8 full weeks. Pure noise passes about 1 time in 20, which a test checks.
- **Exit planner**, **stop map** (hit when a candle's low reaches the level; how far below the stop that candle closed; gaps counted), **sessions** (UTC thirds), **overnight** (price at bed against price at waking) and the **calendar file** (RFC 5545, a daily event in your zone) are defined on the Methods page and covered by tests.

## What it cannot say

- Past hours do not promise future hours.
- A pool's habits change when its holders change.
- Hourly candles hide the order inside the hour, and a candle low can be a single trade.
- About one in ten solid hours may still be luck. The overall verdict is a separate, stricter statement about the whole picture.
- The history is limited to about 228 days; young pools get no verdict below 4 full weeks, and no later-weeks check below 8.
- The survey is one run on one day, over the busiest pools the three routes found, not every pool on Solana.

## Layout

```
api/cg.js, api/history.js    the proxy (Vercel serverless style)
api/wallet.js                reads a public wallet (Solana RPC) and prices it
lib/upstream.js              key handling, fetch, cache, rate guard
server.mjs                   local dev server, Node built-ins only
public/                      the site: index.html, week.html, methods.html, css/, js/, fonts/, data/
public/js/lib/               pure statistics modules (tested)
test/                        node --test
scripts/scan.mjs             command-line scan of pools
study/survey.mjs             the survey of the busiest pools
```

Fonts (Fraunces, Schibsted Grotesk) come from the `@fontsource-variable` npm packages, Latin subset only, self-hosted in `public/fonts/` under the SIL Open Font License. No analytics, no third-party scripts, no CDN.

Data by CoinGecko API.
