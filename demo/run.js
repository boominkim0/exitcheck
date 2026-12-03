import { readFileSync } from 'node:fs'
import { makePracticeWallet } from './practice-wallet.js'
import { comparePoolSales, compareTradingVolume, estimateTokenAmount, POOL_RETURN_TARGET, summarize, SWAP_FEE } from '../utils/exitmath.js'
import { formatMoney, formatNativeFeeNote, formatPercent, formatPoolSaleLimit, formatSaleAmount } from '../utils/display.js'
import { translate } from '../utils/messages.js'

const money = value => formatMoney(value, 'usd', { usd: 1 })
const usage = 'Run npm run demo to estimate a full sale. To try another size, use npm run demo -- 25. Choose 25, 50, 75 or 100. For a token amount, try npm run demo -- --amount SAMPLE 10.'
function readSample() {
  return JSON.parse(readFileSync(new URL('./wallet.json', import.meta.url), 'utf8'))
}

function printTokenAmount(symbol, input) {
  const { tokens } = makePracticeWallet(readSample())
  const token = tokens.find(item => item.symbol === symbol)
  if (!token) {
    console.error('Choose one of the sample tokens (' + tokens.map(item => item.symbol).join(', ') + ').')
    process.exitCode = 1
    return
  }
  const { error, sale, reason } = estimateTokenAmount(token, input)
  if (!sale) {
    console.error(translate('en', error || 'exactInvalid', { symbol, unit: formatSaleAmount({ rawAmount: '1' }, token.decimals) }))
    console.error('The sample wallet holds ' + formatSaleAmount(token, token.decimals) + ' ' + symbol + '.')
    process.exitCode = 1
    return
  }
  console.log('ExitCheck offline demo · made-up balances and prices in US dollars')
  console.log(`Selling ${formatSaleAmount(sale, token.decimals)} ${symbol} on Solana`)
  if (!reason || sale.excludedListedUsd != null) console.log('Listed value      ' + money(sale.excludedListedUsd ?? sale.value))
  if (reason) {
    console.log(translate('en', 'noEstimate') + ' · ' + translate('en', reason))
    return
  }
  console.log('Solana-only estimate    ' + money(sale.received))
  console.log(translate('en', sale.quotedUsd == null ? 'methodPool' : 'methodJupiter'))
}

function printEstimate(portion) {
  const sample = readSample()
  const { tokens, nativeLamports } = makePracticeWallet(sample)
  const totals = summarize(tokens, portion)

  console.log('ExitCheck offline demo')
  console.log('This sample uses made-up balances and prices. Money amounts are in US dollars.')
  console.log(`\nSelling ${totals.rounded ? 'up to ' : ''}${formatPercent(portion)} of each holding`)
  for (const [index, token] of tokens.entries()) {
    const sale = totals.exits[index]
    console.log(`\n${formatSaleAmount(sale, token.decimals)} ${token.symbol}`)
    if (token.nonTransferable) {
      console.log(translate('en', 'reasonNonTransferable'))
      if (sale.excludedListedUsd != null) console.log(`Listed value outside both totals    ${money(sale.excludedListedUsd)}`)
      continue
    }
    if (sale.belowUnit) {
      console.log('Less than one token unit. Try a larger sale size.')
      continue
    }
    if (sale.via === 'none') {
      console.log(token.hasMarket ? 'Pool data is missing. Outside both totals.' : 'No sample price. Outside both totals.')
    } else {
      console.log(`Price per token   ${money(token.priceUsd)}`)
      console.log(`Pool value        ${money(token.reserveUsd)}`)
      console.log(`Listed value      ${money(sale.value)}`)
      console.log(`Estimated sale    ${money(sale.received)}`)
    }
    if (sale.sharedExchangeCount) console.log(translate('en', 'sharedExchangeVolume', { count: sale.sharedExchangeCount }))
    const { markets } = compareTradingVolume(token, sale)
    if (markets.some(market => market.volumeUsd !== null)) {
      console.log('Example market | Traded in 24 hours | Sale as % of volume')
      for (const market of markets) {
        console.log(`${translate('en', market.label)} | ${money(market.volumeUsd)} | ${formatPercent(market.share)}`)
      }
    }
    const comparison = comparePoolSales(token, sale, sample.poolDetails?.[token.mint]?.pools ?? [])
    if (comparison.rows.length && (comparison.usesPoolPrices || comparison.listedUsd !== null)) {
      console.log(translate('en', 'poolSaleTitle', { amount: formatSaleAmount(sale, token.decimals), symbol: token.symbol }))
      console.log('Pool | Money in pool | Estimated sale value')
      for (const pool of comparison.rows) {
        console.log(`${pool.name} | ${money(pool.reserveUsd)} | ${money(pool.receivedUsd)}`)
        if (pool.usesPoolPrice) console.log(translate('en', 'poolUnitPrice', { price: money(pool.tokenPriceUsd) }))
        else if (comparison.usesPoolPrices && comparison.listedUsd !== null) {
          console.log(translate('en', 'poolWalletBasis', { amount: money(comparison.listedUsd) }))
        }
      }
      console.log(translate('en', comparison.usesPoolPrices ? 'poolPriceNote' : 'poolSaleNote', { fee: formatPercent(SWAP_FEE) }))
    }
  }
  const included = tokens.length - totals.byGrade.nomarket.count
  console.log(`\nWallet totals (${included} of ${tokens.length} holdings included)`)
  if (included) {
    console.log(`Listed value      ${money(totals.paper)}`)
    console.log(`Estimated sale    ${money(totals.real)}`)
    console.log(`Difference        ${money(totals.gap)}`)
    console.log(translate('en', 'methodsTitle'))
    console.log('Method | Token types | Amount counted')
    for (const row of totals.proceedsByMethod) {
      console.log(`${translate('en', row.method)} | ${row.count} | ${money(row.receivedUsd)}`)
    }
    if (totals.gapBreakdown) {
      console.log(translate('en', 'gapTitle'))
      console.log('Token | Below listed value | Share of total difference')
      const { largest, otherCount, otherUsd } = totals.gapBreakdown
      for (const { token, gapUsd } of largest) {
        console.log(`${token.symbol} | ${money(gapUsd)} | ${formatPercent(gapUsd / totals.gap)}`)
      }
      if (otherCount) {
        console.log(`${translate('en', 'gapOthers', { count: otherCount })} | ${money(otherUsd)} | ${formatPercent(otherUsd / totals.gap)}`)
      }
    }
    console.log(`\nThe model treats half the pool as money available to buyers. Selling more moves the price further. The estimate includes a ${formatPercent(SWAP_FEE)} pool fee.`)
  }
  if (tokens.length) console.log(formatNativeFeeNote(nativeLamports))
  const transferable = tokens.filter(token => !token.nonTransferable)
  if (transferable.length) {
    console.log('\n' + translate('en', 'poolLimitTitle', { target: formatPercent(POOL_RETURN_TARGET) }))
    for (const token of transferable) console.log(formatPoolSaleLimit(token))
    console.log(translate('en', 'poolLimitBasis', { fee: formatPercent(SWAP_FEE) }))
  }
}

const [size = '100', ...extra] = process.argv.slice(2)
if (size === '--help' && !extra.length) {
  console.log(usage)
} else if (size === '--amount' && extra.length === 2) {
  printTokenAmount(extra[0], extra[1])
} else if (extra.length || !['25', '50', '75', '100'].includes(size)) {
  console.error(usage)
  process.exitCode = 1
} else {
  printEstimate(Number(size) / 100)
}
