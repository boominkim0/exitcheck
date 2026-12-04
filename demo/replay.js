import { readFileSync } from 'node:fs'
import { formatMoney, formatPercent, formatSaleAmount } from '../utils/display.js'
import { exclusionReason, saleMethod, summarize } from '../utils/exitmath.js'
import { translate } from '../utils/messages.js'
import { makeReplies, owner, rpcUrl, sampleMint } from './replay-replies.js'

const money = value => formatMoney(value, 'usd', { usd: 1 })
const usage = 'Run npm run replay or npm run replay -- --no-route.'

async function replay(noRoute) {
  const sample = JSON.parse(readFileSync(new URL('./wallet.json', import.meta.url), 'utf8'))
  const replies = makeReplies(sample, noRoute)
  // This CLI process always uses the public endpoint shapes and local replies.
  delete process.env.COINGECKO_API_KEY
  const { getHoldings } = await import('../server/utils/solana.ts')
  const { cgSource, cgTokensMulti, cgCore } = await import('../server/utils/cg.ts')
  const { jupiterSellQuote } = await import('../server/utils/jupiter.ts')
  Object.assign(globalThis, {
    defineEventHandler: fn => fn, getRouterParam: (event, key) => event[key],
    createError: options => Object.assign(new Error(options.statusMessage), options),
    useRuntimeConfig: () => ({ solanaRpcUrl: rpcUrl, coingeckoRequestsPerMinute: 10 }),
    getHoldings, cgSource, cgTokensMulti, cgCore, jupiterSellQuote, $fetch: replies.fetch,
  })
  const { default: checkWallet } = await import('../server/api/wallet/[address].get.ts')
  const { tokens } = await checkWallet({ address: owner })
  const steps = replies.finish()
  const index = tokens.findIndex(token => token.mint === sampleMint)
  const token = tokens[index]
  console.log('Offline wallet check with made-up replies')
  for (const step of steps) console.log(step)
  console.log(`\n${token.symbol} | ${money(token.priceUsd)} per token | ${money(token.reserveUsd)} in pools | ${money(token.globalVolume24hUsd)} traded globally in 24 hours`)
  if (token.quote) {
    const usdc = formatSaleAmount({ rawAmount: token.quote.outAmount }, 6)
    console.log(`Jupiter offered ${usdc} USDC for the full balance, worth ${money(token.quote.receivedUsd)}.`)
  } else {
    console.log('Jupiter returned no route for the full balance.')
  }
  console.log('\nSale size | Quantity | Listed value | Estimated sale | Source')
  const full = summarize(tokens)
  for (const [portion, summary] of [[1, full], [0.25, summarize(tokens, 0.25)]]) {
    const sale = summary.exits[index]
    const units = formatSaleAmount(sale, token.decimals)
    console.log([formatPercent(portion), units + ' ' + token.symbol, money(summary.paper),
      money(summary.real), translate('en', saleMethod(sale))].join(' | '))
  }
  for (const [i, holding] of tokens.entries()) {
    const reason = exclusionReason(holding, full.exits[i], 1, false)
    if (reason) console.log(`${holding.symbol} stays outside the total. ${translate('en', reason)}`)
  }
}

const args = process.argv.slice(2)
if (args.length && !(args.length === 1 && args[0] === '--no-route')) {
  console.error(usage)
  process.exitCode = 1
} else if (!process.features.typescript) {
  console.error('Use Node 22.22 or newer with TypeScript support to replay the wallet check.')
  process.exitCode = 1
} else {
  try {
    await replay(args[0] === '--no-route')
  } catch (error) {
    console.error('Wallet replay stopped. ' + error.message)
    process.exitCode = 1
  }
}
