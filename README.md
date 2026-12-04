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
npm run dev
```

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

## CoinGecko endpoints

Core paths start at `/api/v3`. Onchain paths start at `/api/v3/onchain`, or GeckoTerminal’s `/api/v2` without a key.

| API | Endpoint | What ExitCheck reads |
|---|---|---|
| Onchain | `/networks/solana/tokens/multi/{addresses}` | Token prices, total pool value and 24-hour volume |
| Onchain | `/networks/solana/tokens/{mint}/info` | Whether token accounts can be frozen |
| Onchain | `/networks/solana/tokens/{mint}/pools` | Token price and value held in each pool |
| Core | `/coins/markets` | Global 24-hour trading volume |
| Core | `/simple/price` | USDC prices for converting USD to the display currency |

## How the estimate works

- **Listed value.** Round the quantity down to the token’s smallest unit, then multiply by its price.
- **Solana estimate.** For a full sale, ExitCheck converts a matching Jupiter USDC quote to dollars and caps it at listed value. Otherwise, the pool model treats half the pool value as money available to buyers and deducts a 0.3% fee.
- **Exchange estimate.** If the Solana estimate is at least 10% below listed value, ExitCheck models a sale using a quarter of global daily volume as available money. It uses that result only if it beats the Solana estimate by more than 5%.

## Limits

The scan covers up to 600 eligible holdings. Tokens without a usable price stay outside both totals. [Sample card showing missing data](docs/limited-data-card-example.png)

Prices can change, and trading volume cannot guarantee a buyer. Network, transfer and withdrawal fees can reduce the actual payout.
