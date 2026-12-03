import assert from 'node:assert/strict'
import test from 'node:test'
import { USDC_MINT } from '../server/lib/balances.js'
import { priceHolding } from '../server/lib/price-holding.js'
import { compareSaleSizes, exitForPortion, summarize } from '../utils/exitmath.js'

function holding(symbol, amount, market, failed = false) {
  return priceHolding({ mint: symbol, amount, decimals: 0, rawAmount: String(amount) },
    market && { symbol, ...market }, failed)
}

const inPool = holding('POOL', 100, { price_usd: '1', total_reserve_in_usd: '200' })
const priceOnly = holding('PRICED', 12, { price_usd: '10' })
const unpriced = holding('UNKNOWN', 8, {})

test('the price of an excluded lot stays visible without changing either comparable total', () => {
  const tokens = [inPool, priceOnly, unpriced, holding('FAILED', 4, null, true)]
  for (const [index, sale] of compareSaleSizes(tokens).entries()) {
    assert.equal(sale.included, 1)
    assert.equal(sale.summary.excludedPricedCount, 1)
    assert.equal(sale.summary.excludedListedUsd, [30, 60, 90, 120][index])
    assert.equal(exitForPortion(priceOnly, sale.portion).excludedListedUsd, sale.summary.excludedListedUsd)
    assert.equal(sale.summary.paper, [25, 50, 75, 100][index])
    assert.equal(sale.summary.real.toFixed(2), ['19.94', '33.23', '42.73', '49.85'][index])
    assert.equal(sale.shareOfListed, sale.summary.real / sale.summary.paper)
  }
})

test('a quote moves the priced holding into both totals only at the quoted size', () => {
  const tokens = [priceOnly, { ...priceOnly, mint: 'QUOTED', quote: { receivedUsd: 105 } }]
  const [quarter, , , full] = compareSaleSizes(tokens)
  assert.equal(quarter.included, 0)
  assert.equal(quarter.summary.excludedPricedCount, 2)
  assert.equal(quarter.summary.excludedListedUsd, 60)
  assert.equal(quarter.shareOfListed, null)
  assert.equal(full.included, 1)
  assert.equal(full.summary.excludedPricedCount, 1)
  assert.equal(full.summary.excludedListedUsd, 120)
  assert.equal(full.summary.paper, 120)
  assert.equal(full.summary.real, 105)
})

test('the excluded value uses whole sale units and supports older wallet data', () => {
  const whole = holding('WHOLE', 3, { price_usd: '10' })
  const sizes = compareSaleSizes([whole])
  assert.deepEqual(sizes.map(s => s.summary.excludedListedUsd), [0, 10, 20, 30])
  assert.deepEqual(sizes.map(s => s.summary.excludedPricedCount), [0, 1, 1, 1])
  assert.equal(exitForPortion(whole, 0.25).excludedListedUsd, null)
  const legacy = { amount: 3, paperUsd: 30, hasMarket: true, reserveUsd: null }
  assert.equal(summarize([legacy], 0.25).excludedListedUsd, 7.5)
})

test('unknown prices and confirmed zero proceeds never become priced exclusions', () => {
  const zeroPool = { ...inPool, reserveUsd: 0 }
  const zeroQuote = { ...priceOnly, quote: { receivedUsd: 0 } }
  const rows = [zeroPool, zeroQuote, unpriced, holding('ZERO', 1, { price_usd: '0' })]
  const summary = summarize(rows)
  assert.equal(summary.excludedPricedCount, 0)
  assert.equal(summary.excludedListedUsd, 0)
  assert.equal(summary.paper, 220)
  assert.equal(summary.real, 0)
  assert.equal(summary.byGrade.nomarket.count, 2)
})

test('an overflowing excluded subtotal keeps its count and leaves the sale estimate usable', () => {
  const huge = { hasMarket: true, paperUsd: Number.MAX_VALUE, reserveUsd: null }
  const summary = summarize([inPool, huge, huge])
  assert.equal(summary.excludedPricedCount, 2)
  assert.equal(summary.excludedListedUsd, null)
  assert.equal(summary.paper, 100)
  assert.equal(summary.real, 49.85)
})

test('wallet refresh moves a priced lot between excluded, quoted and zero-pool results', async t => {
  const mint = '1'.repeat(31) + '3'
  const balance = { mint, amount: 12, decimals: 0, rawAmount: '12' }
  let now = 0
  let poolValue
  let quote = null
  const requests = []
  t.mock.method(Date, 'now', () => now)
  Object.assign(globalThis, {
    defineEventHandler: fn => fn, getRouterParam: (event, key) => event[key],
    useRuntimeConfig: () => ({ coingeckoRequestsPerMinute: 10 }),
    getHoldings: async () => ({ holdings: [balance], partial: false }),
    jupiterSellQuote: async (inputMint, units) => {
      assert.equal(inputMint, mint)
      assert.equal(units, '12')
      return quote
    },
    $fetch: async url => {
      requests.push(new URL(url).pathname)
      return { data: [
        { attributes: { address: mint, price_usd: '10', total_reserve_in_usd: poolValue } },
        { attributes: { address: USDC_MINT, price_usd: '1' } },
      ] }
    },
  })
  const { cgSource, cgTokensMulti } = await import('../server/utils/cg.ts')
  Object.assign(globalThis, { cgSource, cgTokensMulti })
  const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
  const check = async () => compareSaleSizes((await wallet({ address: '1'.repeat(32) })).tokens)

  const initial = await check()
  assert.equal(initial[3].included, 0)
  assert.equal(initial[3].summary.excludedListedUsd, 120)
  quote = { receivedUsdc: 105, hops: 1 }
  const quoted = await check()
  assert.equal(quoted[3].summary.real, 105)
  assert.equal(quoted[3].summary.excludedPricedCount, 0)
  assert.equal(quoted[0].summary.excludedListedUsd, 30)
  assert.equal(requests.length, 1)
  assert.ok(requests[0].endsWith('/tokens/multi/' + mint + ',' + USDC_MINT))

  now += 300000
  poolValue = '0'
  quote = null
  const recovered = await check()
  assert.equal(requests.length, 2)
  for (const sale of recovered) {
    assert.equal(sale.included, 1)
    assert.equal(sale.summary.paper, 120 * sale.portion)
    assert.equal(sale.summary.real, 0)
    assert.equal(sale.summary.excludedPricedCount, 0)
  }
})
