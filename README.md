# ExitCheck

A Solana wallet shows the listed value of your tokens.\
Selling can push the price down. ExitCheck estimates what you could receive for the amount you choose.\
Enter a public address. No signature is needed.

**Live demo: https://exitcheck.pages.dev**

![Result screen: wallet value next to the sale estimate](docs/screenshot-result.png)

## Try the web app

Run these commands from this folder with Node 22.22 or newer and npm.

```sh
npm ci
cp .env.example .env   # optional: add a CoinGecko key and your own Solana RPC URL
npm run dev
```

The app runs without a key on CoinGecko’s public endpoints, with tighter rate limits. In `.env`, `COINGECKO_API_KEY` takes a hackathon, paid or Demo key (set `COINGECKO_API_PLAN=demo` for a Demo key), and `SOLANA_RPC_URL` takes your own RPC endpoint. Keys stay on the server and never reach the browser.

Open the local URL and choose **Try a practice wallet**, then **25%**. The 25 SAMPLE tokens are listed at **$25.00** and could sell for **$19.94**, a **$5.06** gap.

For live balances, paste a public Solana address and choose **Check wallet**.

![Practice wallet at 25% with a $5.06 gap between the wallet value and the sale estimate](docs/wallet-totals.png)

## Replay a wallet check offline

Run the sample with and without a sale route. No install or API key is needed.

```sh
npm run replay
```

```sh
npm run replay -- --no-route
```

| Amount sold | Listed value | With sample Jupiter quote | Without a route |
|---|---:|---:|---:|
| 100 SAMPLE | $100.00 | $78.89 | $49.85 |
| 25 SAMPLE | $25.00 | $19.94 | $19.94 |

The quote covers 100 tokens, so both 25-token sales use the pool model. Run `npm test` for offline tests.

## How CoinGecko API is used

Every number on the screen comes from CoinGecko data. Core paths start at `/api/v3`. Onchain paths start at `/api/v3/onchain`, or GeckoTerminal’s `/api/v2` without a key.

| API | Endpoint | What ExitCheck does with it |
|---|---|---|
| Onchain | `/networks/solana/tokens/multi/{addresses}` | Price, pool reserve and 24-hour volume for every token in the wallet, 30 addresses per call. Price times balance is the listed value. The reserve drives the sale estimate. |
| Onchain | `/networks/solana/tokens/{mint}/info` | Mint and freeze authority, holder count, share held by the top 10 wallets and the GeckoTerminal score, shown when you open a token. |
| Onchain | `/networks/solana/tokens/{mint}/pools` | Up to five pools with their reserve, 24-hour volume and pool price. Each row models the same sale in that pool. |
| Core | `/coins/markets` | Global 24-hour volume. A token that is hard to sell on Solana but trades heavily elsewhere is labelled “May sell for more on an exchange”. |
| Core | `/simple/price` | USDC prices in 15 currencies for display. |

A pool’s reserve counts its own balance of the token at the listed price. When a pool reports more than twice the token-wide reserve, ExitCheck shows both figures and uses the smaller one, so a pool that holds little besides the token cannot inflate the estimate.

Market data is credited to CoinGecko next to the results, with the time each price was received. A token without a usable price stays out of both totals.

## How Solana is used

- **Onchain balances.** The server reads the address on Solana mainnet over JSON-RPC: `getAccountInfo` for native SOL and the account type, `getTokenAccountsByOwner` for both the Token and Token-2022 programs (including tokens marked non-transferable), and `getMultipleAccounts` to check the supply of single-unit holdings so one-of-one tokens are set aside. Balances of the same mint are added together.
- **Wallet connection.** Phantom can supply the address with one click. ExitCheck asks for the public key only and never requests a signature.
- **Sale quotes.** For the largest holdings, a Jupiter quote for the full balance replaces the pool model, so the estimate reflects real Solana routes.
- **Matching.** Each holding is matched to CoinGecko by mint address on the `solana` network.

## How the estimate works

- **Listed value.** Round the quantity down to the token’s smallest unit, then multiply by its price.
- **Solana estimate.** For a full sale, ExitCheck converts a matching Jupiter USDC quote to dollars and caps it at listed value. Otherwise, the pool model treats half the pool value as money available to buyers and deducts a 0.3% fee.
- **Exchange estimate.** If the Solana estimate is at least 10% below listed value, ExitCheck models a sale using a quarter of global daily volume as available money. It uses that result only if it beats the Solana estimate by more than 5%.

## Limits

The scan covers up to 600 eligible holdings. Tokens without a usable price stay outside both totals. [Sample card showing missing data](docs/limited-data-card-example.png)

Prices can change, and trading volume cannot guarantee a buyer. Network, transfer and withdrawal fees can reduce the actual payout.

## Built for Long Tail

ExitCheck was built from scratch for the Long Tail hackathon by CoinGecko API and Superteam (Consumer Apps track). The first commit is dated 2 December 2026.
