# ExitCheck

**Your wallet shows a number. Could you actually cash it out?**

Wallet apps multiply your tokens by the last traded price. But a price is only real if someone is there to buy. ExitCheck reads a Solana wallet, looks at how much money is actually waiting in each token's market, and tells you in plain words what you would get if you sold today — and which holdings are real money versus numbers on a screen.

Built during the **Long Tail hackathon** (CoinGecko API × Superteam, 1–15 Dec 2026), Consumer Apps track. Everything in this repository was written from 1 Dec onwards.

- Live app: _added at submission_
- Demo video: _added at submission_

## What it does

1. Paste any Solana address or connect Phantom (read-only, nothing is signed).
2. One headline: **what your wallet app shows → what you would really get**, in your own currency (15 fiat currencies).
3. Every token is sorted into six plain-language groups:
   - **Mostly paper value** – a price shows on screen but almost no money is waiting to buy
   - **Hard to sell at this size** – not enough buyers for the amount you hold
   - **Needs an exchange to sell well** – thin on Solana, but busy on centralized exchanges
   - **Sells at a small discount**
   - **Sells like cash**
   - **No market found** – no price, no pool (usually spam airdrops), counted as zero
4. Tap a token for the reason in one sentence, its safety checks (can the creator print more or freeze yours, how concentrated the holders are) and the pools it can be sold into.
5. "How much would you sell?" — 25 / 50 / 75 / 100 %. Selling less moves the price less.

Try it with the sample wallets on the home page. A well-known memecoin wallet shows roughly $17M; about $3M of that cannot be sold.

## Who it is for

People new to crypto who hold airdropped or small tokens and see a big total in their wallet app. The question they have is not "what is the price" but "is this money real". No jargon is needed to read the answer.

## How CoinGecko API is used

CoinGecko data drives every number on the page.

| What the user sees | Endpoint |
|---|---|
| Price, total pool liquidity and 24h volume for every token in the wallet (30 addresses per call) | `GET /onchain/networks/solana/tokens/multi/{addresses}` |
| Safety checks: mint authority, freeze authority, honeypot flag, holder count, top-10 holder share, GT Score | `GET /onchain/networks/solana/tokens/{address}/info` |
| The pools a token can actually be sold into, with liquidity and 24h volume per pool | `GET /onchain/networks/solana/tokens/{address}/pools` |
| Global 24h volume across all exchanges, so a coin that is thin on Solana but busy elsewhere is not called worthless | `GET /coins/markets?ids=…` |
| Conversion of all amounts into the user's fiat currency | `GET /simple/price?ids=usd-coin&vs_currencies=…` |

The "would really get" number is computed in `utils/exitmath.js` from CoinGecko's pool liquidity: each market is treated like a constant-product pool, so selling `V` dollars of a token into `D` dollars of buy-side depth returns `V·D/(D+V)` minus a 0.3% swap fee. The grades (cash / discount / hard / paper) are rules of this app, not CoinGecko fields.

All calls go through server routes (`server/utils/cg.ts`) so the API key never reaches the browser. Responses are cached for 60 seconds.

## How Solana is used

- **Onchain data:** wallet contents come straight from Solana RPC (`getBalance`, `getTokenAccountsByOwner` for both the Token and Token-2022 programs) — see `server/utils/solana.ts`.
- **Wallet:** connect Phantom to check your own wallet in one click (public key only).
- **Live market check:** the eight largest holdings are verified with a real sell quote from Jupiter, Solana's swap aggregator. Rows checked this way are labelled "Live quote"; the rest are labelled "Estimate". Each token links to a pre-filled sell quote on Jupiter.

## Run it

Requires Node 20+.

```bash
npm install
cp .env.example .env      # add your COINGECKO_API_KEY
npm run dev               # http://localhost:3000
```

Production build:

```bash
npm run build
node .output/server/index.mjs
```

Tests for the exit math:

```bash
npm test
```

### Environment

| Variable | Meaning |
|---|---|
| `COINGECKO_API_KEY` | Your CoinGecko API key |
| `COINGECKO_API_PLAN` | `pro` (default; paid and hackathon Analyst keys) or `demo` (free Demo key) |
| `SOLANA_RPC_URL` | Optional. Defaults to the public mainnet RPC, which is rate limited |

Without a key the app still starts and falls back to CoinGecko's keyless public endpoints with low rate limits, which is enough to try it but not to run it for others.

## Limits and honesty

- The cash-out figures are estimates, not offers. Concentrated-liquidity pools and order routing make real fills somewhat better near the current price and worse far from it.
- Tokens on exchanges, staked or lent out are not in the wallet and are not counted.
- NFTs are skipped. Wallets with more than 600 tokens are cut at 600.
- This is not financial advice.

## Stack

Nuxt 3 (Vue 3) with server routes, no UI framework, no database. About 1,000 lines.

## Attribution

Price, liquidity and token safety data provided by [CoinGecko](https://www.coingecko.com/en/api).
