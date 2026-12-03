# ExitCheck

**What could you get for your Solana tokens?** A wallet's listed value uses the last price. A large sale can move the price. ExitCheck compares the listed value of the amount you choose with an estimated sale value. It reads public balances and never asks you to sign a transaction.

## Try a wallet estimate offline

With Node and npm installed, open a terminal in the folder that contains this README. Run this command to see a sample estimate.

```sh
npm run demo
```

The terminal shows a made-up wallet. The demo works without installing packages, connecting a wallet or calling an API. It uses the same balance, price and sale calculations as the web app.

The wallet holds 100 SAMPLE tokens at an example price of $1 each. Its two sample pools hold $200 in total. The model treats half that value as money available to buyers and includes a 0.3% pool fee. A second token, UNPRICED, has no sample price and stays outside both totals.

Try a sale of 25% of each holding.

```sh
npm run demo -- 25
```

| Share of each holding | Listed value | Estimated sale | Holdings included |
|---|---|---|---|
| 100% | $100.00 | $49.85 | 1 of 2 |
| 25% | $25.00 | $19.94 | 1 of 2 |

The smaller sale uses less of the money in the pool, so its estimate is closer to the listed value per token. You can also try 50 or 75 in the same command. The example balances and market fields are in [demo/wallet.json](demo/wallet.json).

To try selling exactly **10 SAMPLE**, run this command.

```sh
npm run demo -- --amount SAMPLE 10
```

The 10 tokens have a listed value of **$10.00**. The Solana pool model gives a sale estimate of **$9.06**. Replace 10 with your own amount up to the sample balance of 100.

Look for **Selling 25 SAMPLE in one pool**. The same table appears when you open SAMPLE in the practice wallet at 25%. Follow one row to see what that pool alone might pay for all 25 tokens.

| Pool | Money in pool | Estimated sale value |
|---|---:|---:|
| Sample pool A | $160.00 | $18.99 |
| Sample pool B | $40.00 | $11.08 |

Both sample rows use the wallet’s $1 price because the sample pools have no price of their own. Each row uses the same $25 sale. The wallet estimate of $19.94 uses the combined $200 pool value in this example. Adding the rows would count the 25 tokens twice.

At 25%, look for **Which tokens explain the difference?** The demo shows `SAMPLE | $5.06 | 100%`. Selling 25 SAMPLE accounts for the whole $5.06 difference between the $25.00 listed value and the $19.94 sale estimate. UNPRICED stays outside this calculation.

Under **Where does this sale estimate come from?**, the demo shows `Solana pool model | 1 | $19.94`. One token type accounts for the whole estimate. You can open the same table below the totals in the practice wallet.

Look for **0 native SOL** below the sample totals. At 25%, the sample sale still shows **$19.94**. To pay its own Solana network fee, the wallet needs native SOL.

The demo also shows how big your sale is next to a day of trading. At 25%, you would sell 25 SAMPLE with a listed value of $25. That is **50%** of the $50 traded in Solana pools and **10%** of the $250 traded globally in this example. At 100%, the shares rise to **200%** and **40%**. The two volume figures can include the same trades.

Use Node 22.22 or newer to run the offline tests from the same folder.

```sh
npm test
```

To check a large wallet offline, run `node --test test/global-volume-batches.test.js`. The tests use made-up responses for up to 600 tokens. They also check what happens when one group has no usable reply.

To try the whole-token supply check offline, run `node --test test/single-unit-supply.test.js`. One example wallet holds 1 of 500 units. At a sample price of $10 and a sample pool value of $200, selling that unit gives a $9.06 estimate. At 25%, the wallet has no whole unit to sell.

If Vue, its SFC compiler and jsdom are already available locally, run `node --test test/browser/practice-wallet.cjs` to check the practice buttons and totals on the actual page with local test responses.

## Run the live web app

Use Node 22.22 or newer for the app. On a machine with network access, install the locked dependencies and start Nuxt.

```sh
npm ci
npm run dev
```

Open the local URL printed by Nuxt, normally `http://localhost:3000`. Live wallet checks need Solana and market data. With no CoinGecko key, the server uses the public CoinGecko and GeckoTerminal hosts. Access and coverage depend on the upstream services.

### Server settings

Set these in the server environment. Nuxt dev can also read local settings from an untracked `.env`. Keep credentials out of source files. A production server needs its own runtime environment.

| Setting | What it does |
|---|---|
| `COINGECKO_API_KEY` | Optional server-side key. |
| `COINGECKO_API_PLAN` | Set to `demo` for a Demo key. With a key, the default is `pro`. |
| `COINGECKO_REQUESTS_PER_MINUTE` | Local rolling-minute budget for all market requests in one server process. Positive integer, default 10. Set it at or below your available allowance. |
| `SOLANA_RPC_URL` | Optional Solana mainnet RPC URL. The default is the public mainnet endpoint. |

For a production build on a networked development machine, use `npm run build`. Start the resulting server with `node .output/server/index.mjs`.

## Try a wallet

The page starts in English. Use **Language** to switch to Korean, Spanish, Portuguese or Vietnamese.

**First visit?** Choose **Try a practice wallet**. The balances, prices and trading volumes come from the example bundled with the app. Choose **25%** to see 25 SAMPLE tokens with a listed value of $25.00 and an estimated sale of $19.94. Open SAMPLE to compare your $25 sale with the two trading volumes. Open UNPRICED to see why it stays outside both totals. You can save a PNG labeled **Practice wallet**.

To open the example without any API calls, add `?practice=1` to the running app’s URL. The practice wallet uses US dollars and stays out of your recent wallets. Choose **Check another wallet** to return to live lookups.

**Have a wallet link?** Copy the URL from the wallet’s mainnet account page. ExitCheck accepts `https://explorer.solana.com/address/<address>` and `https://solscan.io/account/<address>`. It reads the public address from the link on your device. If you paste a test network link, the form asks you to switch to mainnet. For a transaction link, open the wallet’s account page first.

**Did you copy a token account address?** Look for **Account check**. The SOL held at that address stays outside the sale estimate and fee balance. If Solana identifies the owner, the page shows the full owner address. Choose **Check owner address** to look up its holdings at the same sale size. Back takes you to the token account. If you copied a token’s mint address or the owner could not be confirmed, choose **Check another wallet** and paste the public address from your wallet.

Try the account check offline with `node --test test/token-account-owner.test.js`. In the example, a token account holds 2 SOL and has no sale estimate. The same 2 SOL in an ordinary wallet gives a full-sale estimate of $66.47 with a sample price of $100 per SOL and $200 in the pool.

1. For live data, paste a public Solana wallet address or its account link and choose **Check wallet**. You can also choose **Wallet A**, **Wallet B**, **Wallet C** or use Phantom.
2. Under **How much of each token would you sell?**, compare the **100%** and **25%** rows. **Estimated sale value** is the total you might get. **Share of listed value** tells you how much of that sale’s listed value you might get back. If the rows cover different tokens, each estimate shows its own token count.
3. Choose **25%**. Each row shows how many tokens you could sell, up to a quarter of that holding. Open a token to see how its sale was estimated, along with available token checks and trading pools.
4. Use **Currency** to change the display. If your currency is dimmed, choose **Retry exchange rates** near the currency menu. You can keep reading the same wallet while the rates load. Once your currency is available, select it to see the converted amounts.
5. Look for **Limited data**. For example, if the Token-2022 check fails, the message names Token-2022. You can still see any SOL and standard tokens the app found. Use **Refresh** to try again. Tokens with a missing price appear under **Outside the estimate**.
6. Open **Why might I get less than my wallet shows?** for a picture. In a token row, **What if I sell in parts?** compares selling the same amount in 1, 2, 5 or 10 sales. Read across a row to see how much the pool would pay in total with no recovery or with full recovery between sales.
7. Use **Save result as PNG** to keep the amounts on screen. The card shows only the first and last four characters of the wallet address. **Copy link with full address** includes the whole address and keeps your sale size. For example, choose **25%**, copy the link and open it again. **25%** will still be selected. Opening the link or choosing **Refresh** checks the wallet again, so the amounts can change. Older links with only a wallet address open at **100%**.
8. Choose **Check another wallet** to revisit a recent address. **Clear recent wallets** removes the app’s list of the last five distinct successful lookups. Your browser manages its own history.

**If exchange rates are missing**, USD still works. Retrying checks only the rates. Your sale size, open token and wallet check time stay the same. If the message gives a time, try again then. A currency that already worked in this tab keeps its last usable rate until a new one arrives. For example, if a 25% sale shows $19.94 and the example rate is 1,000 Korean won per dollar, choosing KRW shows ₩19,940. To try the rate lookup offline with sample replies, run `node --test test/currency-rate-retry.test.js`.

### Check the wallet total in a spreadsheet

In the practice wallet, choose **25%**, search for `UNPRICED` and choose **Save token CSV (USD)**. Open the downloaded file. It has one row for each token the wallet check covered, including tokens hidden by your search. Add up **Sale estimate (USD)** to check the wallet total.

| Symbol | Selected quantity | Sale estimate (USD) | What the row tells you |
|---|---:|---:|---|
| SAMPLE | 25 | 19.94 | The Solana pool model supplies the whole estimate. |
| UNPRICED | 2 | | The example has no price for these tokens. |

You can also open the [sample 25% CSV](docs/practice-25pct-usd.csv) before running the app.

A blank estimate means the token was left out. A zero means the model returned zero. When an excluded token has a known listed value, you can find it under **Listed outside total (USD)**. The file uses English headings and US dollars at every display currency. Amounts keep their precision so you can add them before rounding.

For a live wallet, the rows show the shortened wallet address, the time of the last successful check and any scan notes. Saving uses the result already open on your device. When importing the CSV, set **Token address** and **Selected quantity** to text to keep all digits. To check the example offline, run `node --test test/wallet-csv.test.js`.

**Try Back and Forward.** From the home page, open the practice wallet and choose **25%**. Press your browser’s **Back** button once to return home. Press **Forward** to see **25%** and **$19.94** again. Changing the sale size updates the current visit. When you return to a public wallet this way, ExitCheck uses the saved size and checks the wallet again, so the estimate can change.

**Taking too long?** Choose **Stop checking**. On your first check, the address stays in the box. Edit it, choose **Check wallet** to try again, or open the practice wallet. If you opened a link set to 25%, retrying the address in the box keeps 25%. If you stop a refresh, you can keep reading the last result. The message shows when that result was checked.

**When can I try again?** If a request limit blocks a token price or global trading volume, look under **Limited data**. When the server knows how long to wait, the page shows a date and time in your time zone. Choose **Refresh** at or after that time. For example, if the server used its last request at 10:00:00, its one-minute limit can end at 10:01:00 even if you checked your wallet at 10:00:40. CoinGecko can ask the server to wait longer. Other requests can also use the next slot. Try this offline with `node --test test/market-retry-time.test.js`.

**If a refresh fails**, you can keep exploring the last result for that wallet. The message above the sale sizes tells you when the check last worked. The PNG also shows that time and the failed refresh. Select **Refresh** to try again. A successful check replaces the whole result at your selected sale size, even if the new check finds fewer tokens. Leaving the result or reloading the page clears it.

**What changed after a refresh?** Choose **Refresh**, then look below the wallet totals for **How did the 25% sale estimate change?** (the heading uses your selected percentage). The two dated amounts cover only token addresses that had a sale estimate both times. Changing the percentage recalculates both amounts using each check’s own balances and market data.

Suppose two tokens each had a $19.94 sale estimate at 25%. At the next check, the first token’s balance doubles and the second token’s price is missing.

| At a 25% sale size | Previous check | Latest check |
|---|---:|---:|
| Wallet estimate | $39.88 | $33.23 |
| Token with an estimate both times | $19.94 | $33.23 |

The comparison shows **+$13.29** for the one token it could compare. It counts the second token under the previous check only. If no token has an estimate both times, the page explains why there is no amount to compare. The last two successful checks stay in this tab while the wallet is open. To repeat the example offline, run `node --test test/wallet-check-comparison.test.js`.

**If part of a token’s details is missing**, keep the token open. For example, if you can see its checks but the pools did not load, choose **Retry trading pools**. The checks stay on screen while the app asks for the pools. If only the checks are missing, choose **Retry token checks**. If both requests failed, **Retry token details** checks both again. These buttons keep your selected sale size and wallet estimate. “No pools were listed” means the request worked and returned an empty list.

**When did ExitCheck get these prices?** Open a token and look under **Price per token**. The time shows when ExitCheck received that price from the market data service. The last trade may have happened earlier. At the bottom of the page and on the PNG, you can see when the wallet was checked and when ExitCheck received the oldest listed price among the holdings in your selected estimate. For example, if the app gets a price at 10:00 and checks the wallet again at 10:03, it can still use the 10:00 price. The practice wallet uses made-up prices and has no price times.

**Which tokens explain the difference?** Open this table under the wallet totals to see which holdings account for the most money between the listed value and the sale estimate. Each row uses the amount you selected and the estimate counted in the wallet total, including exchange estimates where used. For example, if one token accounts for $40 of a $200 difference, its share is 20%. The table shows up to three tokens individually and groups the rest of the difference under **Other tokens**. Choose a symbol to find that exact token and open its details. Searching keeps the table based on the whole sale. The table appears when the included holdings have a positive, known difference.

**Where does this sale estimate come from?** The table groups the money in your sale estimate by the method used for each token. For example, a made-up sale of three token types could include $100.00 from a Jupiter quote, $49.85 from the Solana pool model and $79.76 from the exchange volume model. The estimate with exchanges is $229.61. Each holding counts once. If Jupiter quotes $120 for a holding listed at $100, the Jupiter row counts $100. If the exchange model supplies the amount instead, that holding appears only in the exchange row. Change the sale size to see which methods still apply. The saved PNG lists the amounts by method too.

### Find a token in a wallet

Under **Find a token in this wallet**, enter part of a token name or symbol. The search includes small holdings hidden under **Show all** and tokens under **Outside the estimate**. Each match shows its full token address. If two tokens share a symbol, paste the full token address (mint) to find the exact one. Keep the uppercase and lowercase letters as shown.

Try this in the practice wallet. Choose **25%**, search for `unpriced`, then open **UNPRICED** to see why it has no sale estimate. The wallet estimate above the search still shows **$19.94**. **Clear search** brings back the grouped list. Searching uses the tokens already checked. If a scan was incomplete, a token you own may be missing from the results.

## Where the numbers come from

| Source | Request | Use |
|---|---|---|
| Solana RPC | `getAccountInfo`, `getTokenAccountsByOwner` for Token and Token-2022 | Read the SOL balance and the program that owns the address. Combine token accounts with the same mint, including eligible native SOL and wrapped SOL. |
| Solana RPC | `getMultipleAccounts` for up to 100 mints per wallet check | When a wallet holds exactly one unit of a token with no decimal places, read how many units exist in total. |
| CoinGecko onchain | `/networks/solana/tokens/multi/{addresses}` | Request groups of up to 30 mint addresses. Read price, total pool value and trading activity in the last 24 hours. |
| CoinGecko onchain | `/networks/solana/tokens/{mint}/info` and `/pools` | Fetch token checks and up to five pools when a token is opened, even if it has no price. A missing check stays unknown. |
| CoinGecko core | `/coins/markets` | Read global 24-hour trading volume in groups of up to 250 coin IDs. Larger holdings take priority. |
| CoinGecko core | `/simple/price` for `usd-coin` | Divide each USDC currency price by its USD price to convert dollars. |
| Jupiter | `/swap/v1/quote` | The wallet check can request a full-size quote for up to eight eligible holdings worth at least $25. It uses CoinGecko's USDC price to value the output. The amount field can also request one quote in USDC when you choose **Get a USDC quote**. |

In a token's details, **Solana pools** shows CoinGecko's onchain trading volume for that mint over the last 24 hours. **Global markets** shows the global volume for its CoinGecko coin ID. Each percentage divides the listed value of the token units you selected by that row's volume. You can compare a priced sale even when its pool value is missing and there is no sale estimate. A reported zero appears as zero. A missing reading says **Unavailable**. A percentage needs a priced sale and a positive volume. Past trades do not guarantee a buyer today.

### Why can two pools with the same amount of money pay different amounts?

Open a token and look under the pool names. **Pool price** is the price CoinGecko reports for your token in that pool. ExitCheck checks the token address on both sides of the pair before using its price. If a pool has no usable price for your token, the model uses the wallet’s listed value for the selected units when available. [CoinGecko pool data](https://docs.coingecko.com/reference/top-pools-contract-address)

Suppose you select 25 tokens listed at $1 each in the wallet. Each example row models selling those same 25 tokens once, using $200 in that pool and the model’s 0.3% fee.

| Starting price per token | Value of 25 tokens at that price | Estimated sale in that pool |
|---|---:|---:|
| $2.00 from the first pool | $50.00 | $33.23 |
| $0.50 from the second pool | $12.50 | $11.08 |
| $1.00 from the wallet when the pool price is missing | $25.00 | $19.94 |

The wallet uses its $1 listed price and $600 of combined pool value, giving **$23.01** in this example. Opening a pool leaves that total in place. A token missing a wallet price can still show a pool estimate if that pool reports both a price and a pool value. If there is no wallet total or sale-size table, choose a percentage above the pool table. A reported pool value of zero gives a zero estimate for a priced sale. A missing pool value shows **Unavailable**.

To repeat the example offline, run `node --test test/pool-token-price.test.js`.

### How a sale is estimated

The app adds up accounts that hold the same token, then rounds the selected amount down to the smallest unit that token allows. For example, if your three tokens can only move in whole units, choosing 25% leaves all three in your wallet and gives no sale estimate. At 50% the estimate uses one token. At 100% a two-sale comparison uses one token in one sale and two in the other. Five sales are unavailable because there are only three units to sell.

The pool model takes half of the reported pool value as the money available to buyers. For a sale with a listed value of $100 into a pool worth $200, the model gives $50 before its assumed 0.3% fee and $49.85 after it. The general formula is `sale × depth / (sale + depth) × 0.997`. Stablecoins use the same checks as other tokens.

**What if I want to sell exactly 10 tokens?** Open **SAMPLE** in the practice wallet and choose **Try a different sale amount on Solana**. Type `10` to see **$9.06**. If you selected 25% for the wallet, its total still shows **$19.94** for 25 SAMPLE. You can try another amount using the same data.

Enter an amount within the balance shown. For SAMPLE, the smallest unit is 0.000001. If you type a smaller fraction, the field shows the unit you can use. The estimate in your display currency uses the wallet's saved data. It can use a full-balance Jupiter quote for that exact balance. A smaller amount needs a pool value for this calculation.

**How much USDC did Jupiter quote for my amount?** In a live wallet, open a token, expand **Try a different sale amount on Solana**, enter a quantity and choose **Get a USDC quote**. ExitCheck sends the token address and exact quantity. The result shows how much USDC Jupiter quoted and when ExitCheck received it. You can check again if a quote is unavailable or you want a newer one. The wallet total still uses the selected percentage. The practice wallet uses the offline model.

For example, the offline test wallet holds 100 SAMPLE. This token uses six decimal places, so entering `10` sends 10,000,000 base units. The test reply shows **9.750001 USDC for 10 SAMPLE**, even when the wallet has no pool value. To repeat the example with local replies, run `node --test test/amount-quote.test.js`.

**How much could I sell for at least 90% of its listed value?** Open **SAMPLE** in the practice wallet or run `npm run demo -- 25`. Selling 25 SAMPLE gives an estimate of $19.94 on a listed value of $25. For a target of at least 90 cents back per dollar sold, the largest single sale in the same pool model is **10.777777 SAMPLE**. The next possible amount, 10.777778 SAMPLE, falls just below the target. The calculation checks the target before rounding money for display.

This number uses the token’s full balance, price, smallest unit and combined Solana pool value. It stays the same when you change the wallet’s sale percentage. A deep pool can cover the whole holding. A small or empty pool can leave even one token unit below the target. If a required input is missing, the details say what the calculation needs. The estimate includes the model’s pool fee. Network fees can lower the actual payout.

**Try splitting a sale.** In the practice wallet, select **100%** and open **SAMPLE**. Selling all 100 tokens at once gives **$49.85** in both columns. Read the **10 sales** row for ten sales of 10 tokens each.

| What happens between sales? | Estimated total for all 100 SAMPLE |
|---|---:|
| **No pool recovery.** Each sale takes more money from the same pool. Only your sales change its balances. The model takes the same 0.3% from each payout, so splitting gives the same total as selling once. | $49.85 |
| **Full pool recovery.** Before each sale, the pool returns to its starting price and balance. Each group of 10 tokens sells into a fresh pool of the same size. | $90.64 |

Select **25%** and read the same row. Now the ten sales together use 25 tokens, and the totals change to **$19.94** and **$24.32**. Both columns use the pool model and leave out network fees. Each sale needs at least one of the token's smallest units.

At **100%**, open a token to see what Jupiter quoted for its full balance, if a quote was available. The details show the USDC amount and its value in your selected currency. For example, suppose the listed value is $100 and Jupiter quotes 120 USDC worth $114. You see the quote in the details, while the wallet total counts $100. ExitCheck caps each estimate at the listed value to show how much of that value you might get back. At **25%**, the app uses pool data for the Solana estimate. If that data is missing, the details explain why only the full balance has a quote.

If a token’s Solana estimate is at least 10% below its listed value, the app also models a sale using a quarter of global daily trading volume as depth. It uses the exchange model for that token when doing so raises the estimate by more than 5%. Trading volume is a rough guide. It does not confirm a buyer, a listing you can access, or a withdrawal price.

**What if two tokens share one market?** Two Solana token addresses can have the same CoinGecko coin ID in a wallet result. If both sales would use the exchange model on their own, ExitCheck combines their listed values and uses that coin’s trading volume once. It splits the estimated payout in proportion to each sale. If a token’s share is too small to beat its Solana estimate by more than 5%, the wallet uses the Solana amount for that token and leaves its exchange share unused.

For example, take two sales listed at $60 and $40, each with a Solana estimate of $0. Set their shared daily volume to $400. The model uses $100 of depth for the combined sale. The estimated payout is **$49.85**, split into **$29.91** and **$19.94**. Both token details still show the full $400 of reported volume. To check this example offline, run `node --test test/shared-exchange-volume.test.js`.

Rows that use this model say **Estimate with exchanges**. Select one to see two totals for the same tokens and sale size. **Solana-only estimate** uses a pool estimate or a matching Jupiter quote for each token. **Estimate with exchanges** uses the exchange amount for the tokens that qualify and the Solana amount for the rest. The saved PNG shows both totals too.

In this example with made-up balances and prices, the listed value is $100,100.00. Selling on Solana alone gives an estimate of $100,049.85. Including exchanges raises it to $100,079.76. On a narrow screen, read the two estimates from top to bottom.

![Sample wallet totals with the listed value above the two sale estimates](docs/wallet-totals.png)

To repeat the layout check, use a local copy with the app dependencies in place. From this folder, run `python3 -m http.server 8000 --bind 127.0.0.1` and open `http://127.0.0.1:8000/test/browser/wallet-totals.html`. The page checks four layouts with sample amounts, including one with double-size text. It only reads local files.

### Coverage and limits

**What does “Limited data” mean on a saved PNG?** Read the box below the token count to see what the wallet check missed. In the example, the 25% sale estimate is **$19.94** and includes **1 of 3** checked token types. The price check failed for one token. The other token outside the total had no listed price. The box also shows that the check missed Token-2022 balances and found no global trading volume reading for the one eligible token type. [View the sample PNG with made-up wallet data](docs/limited-data-card-example.png).

If the scan reaches its token limit, the box shows how many token types it checked out of the number it found. Searching for one token still saves the whole wallet result. After a successful refresh, saving again uses the new result. Run `node --test test/card-coverage.test.js` to check the card’s coverage notes offline.

**How much native SOL does this wallet have for fees?** When a check finds tokens, look below the totals. A wallet with 1 wrapped SOL and 0 native SOL can have a sale estimate for the wrapped SOL and still need native SOL to pay its own fees. ExitCheck reads the balance and its owner program together in one Solana request. Changing the sale size or currency keeps this balance in SOL. If the native balance check fails, the page and saved PNG say it is unavailable. The estimate sets aside no SOL for fees. The actual fee depends on the transaction.

**Did you enter a stake account address?** The page and saved PNG show how much SOL that account holds. For example, a stake account holding only 2 SOL shows those 2 SOL outside the estimate. ExitCheck leaves the whole balance out, regardless of how much you could withdraw. To check the tokens in your wallet, choose **Check another wallet** and enter the public address from your wallet. Try the example offline with `node --test test/stake-account.test.js`.

- The app combines accounts with the same mint and leaves out frozen accounts. It checks prices for up to the first 600 eligible holdings in RPC order.
- Within those holdings, ExitCheck asks for prices of tokens that can count toward a sale first. Tokens marked **Cannot transfer** come next. If the wallet does not hold USDC, its price is last because it is only used to value a Jupiter quote. For example, with one price request left, all 30 slots can go to 30 holdings. With 29 holdings, the same request can also check USDC. Try both cases offline with `node --test test/wallet-price-priority.test.js`.
- If the wallet holds exactly one unit of a token that moves in whole units, ExitCheck checks its total supply. A supply above one makes the holding eligible for a price check. Open the token to see the exact supply Solana reported. A supply of one stays outside the estimate as a possible collectible. Supply alone cannot identify every collectible.
- ExitCheck checks the first 100 such mints in one group. The page and saved PNG show how many token types were left out because their supply was one, their supply was unknown or the scan reached its 100-mint limit. If a supply was unavailable, **Refresh** checks again. Other holdings can still have estimates.
- A Token-2022 holding marked **Cannot transfer** cannot be sent to a buyer or an exchange. You can still see it under **Outside the estimate**. For example, if you hold 100 such tokens priced at $1 each and select 25%, you see $25 outside both totals. ExitCheck reads the `nonTransferableAccount` marker from the Solana balance response and skips sale quotes for that mint. Other transfer rules may also affect a sale.
- A missing price, or missing pool value with no matching quote, leaves a holding outside both totals. Reported zero pool value is a usable reading.
- **Priced holdings outside both totals** shows the known listed value left out at your selected sale size. For example, say you hold 12 tokens priced at $10 each. At 25% you would sell 3 tokens. If the pool value and a quote for those 3 tokens are missing, the page and PNG show $30 outside both totals. You can see each amount under **Outside the estimate**. This figure covers only holdings with a usable price.
- Two wallets can use the same CoinGecko price for up to five minutes on the same server. For example, if the first wallet holds 2 units and the second holds 10, a shared price of $1 gives listed values of $2 and $10. Each wallet uses its own balance. The price keeps its original receipt time. If both wallets ask for the same token at once, they share that price request.
- If the server hits its request limit while checking a second wallet, tokens with saved prices can still count toward its totals. Open a token under **Outside the estimate** to see whether its request failed or CoinGecko returned no usable price. A successful reply that left out a token can be reused for up to five minutes. To try the two-wallet example offline, run `node --test test/overlapping-wallet-prices.test.js`.
- For global trading volume, ExitCheck checks holdings with a CoinGecko ID and a full listed value of at least $1. It skips tokens marked **Cannot transfer**. For example, 600 eligible holdings with different IDs need three volume requests. If some data is missing, **Limited data** shows how many eligible token types have a reading. A reported zero counts as a reading. Tokens with missing volume can still use a Solana estimate. Use **Refresh** to check again. The server reuses successful groups while they are cached.
- Pool and exchange estimates do not account for every trading rule, concentrated liquidity, network costs, transfer fees or withdrawal fees. Balances staked, lent or held in an exchange account are outside this check.
- Each server process allows up to two CoinGecko requests at once. Same-URL requests share work. One retry for a network/server error consumes another slot in the minute budget. A 429 pauses new calls for at least a minute and honors a longer Retry-After. At the local limit, the page can return partial data promptly.
- Market prices, global volume and currency rates can be cached for five minutes, pool details for one minute and token checks for ten minutes. Refresh can reuse that data. Separate server processes, restarts and other apps using the same key do not share this budget.
