import assert from 'node:assert/strict'
import test from 'node:test'
import { collectBalances } from '../server/lib/balances.js'
import { priceHolding } from '../server/lib/price-holding.js'
import { formatSaleAmount } from '../utils/display.js'
import { compareSaleSizes, estimateExit, exitForPortion, splitSaleEstimates } from '../utils/exitmath.js'
import { drawResultCard } from '../utils/result-card.js'

const mint = '1'.repeat(31) + '2'
function balances(amounts, decimals) {
  const accounts = amounts.map(amount => ({ account: { data: { parsed: {
    info: { mint, state: 'initialized', tokenAmount: { amount, decimals } },
  } } } }))
  return collectBalances('0', accounts).holdings
}

function holding(rawAmount, decimals = 0) {
  return priceHolding(balances([rawAmount], decimals)[0], { price_usd: '10', total_reserve_in_usd: '200' }, false)
}

test('three whole tokens can sell in lots of zero, one, two or three at the four sizes', () => {
  const token = holding('3')
  const sales = compareSaleSizes([token])
  assert.deepEqual(sales.map(s => s.included), [0, 1, 1, 1])
  assert.deepEqual(sales.map(s => s.summary.paper), [0, 10, 20, 30])
  assert.deepEqual(sales.map(s => s.summary.rounded), [true, true, true, false])
  for (const [index, sale] of sales.entries()) {
    const row = exitForPortion(token, sale.portion)
    assert.equal(row.amount, index)
    assert.equal(row.belowUnit, index === 0)
    assert.equal(row.received, estimateExit(index * 10, 200).received)
    assert.equal(sale.summary.real, row.received)
  }
  assert.equal(sales[0].shareOfListed, null)
})

test('the wallet API keeps exact units after merging accounts and through JSON', async () => {
  const holdings = balances(['1', '2'], 1)
  Object.assign(globalThis, {
    defineEventHandler: fn => fn, getRouterParam: (event, key) => event[key],
    getHoldings: async () => ({ holdings }), cgSource: () => 'Local test data',
    cgTokensMulti: async () => ({
      market: new Map([[mint, { price_usd: '10', total_reserve_in_usd: '200' }]]), failed: new Set(),
    }),
  })
  const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
  const [token] = JSON.parse(JSON.stringify(await wallet({ address: mint }))).tokens
  assert.equal(token.rawAmount, '3')
  assert.equal(token.decimals, 1)
  assert.equal(exitForPortion(token, 0.75).amount, 0.2)
  assert.equal(exitForPortion(token, 0.75).value, 2)
})

test('amounts above the safe integer limit are rounded in base units before conversion', () => {
  const token = holding('9007199254740995')
  const sale = exitForPortion(token, 0.25)
  assert.equal(sale.amount, 2251799813685248)
  assert.equal(sale.rounded, true)
  assert.equal(sale.value, 2251799813685248 * 10)
})

test('decimal shares round down once, including shares written in scientific notation', () => {
  const token = holding('10000009', 2)
  for (const [share, units] of [[0.1, '1000000'], [1e-7, '1'], [1e-8, '0']]) {
    const sale = exitForPortion(token, share)
    assert.equal(sale.rawAmount, units)
    assert.equal(sale.rounded, true)
  }
})

test('token quantities keep every digit, including the final unit in a large or tiny balance', () => {
  const large = holding('9007199254740995', 4)
  assert.equal(formatSaleAmount(exitForPortion(large), 4), '900,719,925,474.0995')
  assert.equal(formatSaleAmount(exitForPortion(large, 0.5), 4, 'pt'), '450.359.962.737,0497')
  const tiny = holding('3', 20)
  assert.equal(formatSaleAmount(exitForPortion(tiny, 0.5), 20), '0.00000000000000000001')
  assert.equal(formatSaleAmount(exitForPortion(tiny, 0.25), 20), '0')
  const older = { amount: 12.5, paperUsd: 25, reserveUsd: 200, hasMarket: true }
  assert.equal(formatSaleAmount(exitForPortion(older, 0.5)), '6.25')
})

test('a result card describes a rounded share and keeps the matching total', () => {
  const token = holding('3')
  const half = compareSaleSizes([token])[1]
  const lines = []
  const canvas = { getContext: () => ({
    fillRect() {}, measureText: text => ({ width: text.length * 8 }), fillText: text => lines.push(text),
  }) }
  drawResultCard(canvas, { address: mint, language: 'en', currency: 'usd', share: '50%',
    rounded: half.summary.rounded, listed: '$' + half.summary.paper.toFixed(2),
    estimated: '$' + half.summary.real.toFixed(2), coverage: '1 of 1', time: '12:00' })
  assert.ok(lines.includes('Up to 50% of each token · USD'))
  assert.ok(lines.includes('$10.00') && lines.includes('$9.06'))
})

test('a tiny divisible holding still works and a zero pool stays distinct from a sale below one unit', () => {
  const tokens = [{ ...holding('4', 9), reserveUsd: 0 }, holding('3')]
  const sale = compareSaleSizes(tokens)[0]
  assert.equal(sale.included, 1)
  assert.equal(sale.summary.paper, 1e-8)
  assert.equal(sale.summary.real, 0)
  assert.equal(sale.shareOfListed, 0)
  const tiny = exitForPortion(tokens[0], 0.25)
  assert.equal(tiny.amount, 1e-9)
  assert.equal(tiny.rounded, false)
})

test('the exchange estimate uses the same rounded lot and a quote still requires the full holding', () => {
  const token = { ...holding('3'), reserveUsd: 0, globalVolume24hUsd: 200, quote: { receivedUsd: 29 } }
  const half = exitForPortion(token, 0.5)
  assert.equal(half.onchainReceived, 0)
  assert.equal(half.received, estimateExit(10, 100).received)
  assert.equal(exitForPortion(token, 1).received, 29)
})

test('splits keep every unit and require at least one unit in every sale', () => {
  const token = holding('7')
  const [once, twice, five, ten] = splitSaleEstimates(token)
  const sale = units => estimateExit(units * 10, 200).received
  assert.equal(once.received, sale(7))
  assert.equal(twice.received, sale(3) + sale(4))
  assert.equal(five.received, 3 * sale(1) + 2 * sale(2))
  assert.equal(ten.received, null)
  assert.equal(ten.tooFewUnits, true)
  // Half of seven whole tokens gives three units, divided into one and two.
  assert.equal(splitSaleEstimates(token, 0.5)[1].received, sale(1) + sale(2))
})

test('small whole-token balances agree with counting units one sale at a time', () => {
  for (let balance = 2; balance <= 40; balance++) {
    const token = holding(String(balance))
    for (const share of [0.25, 0.5, 0.75, 1]) {
      const units = Math.floor(balance * share)
      const lot = exitForPortion(token, share)
      assert.equal(lot.amount, units)
      for (const split of splitSaleEstimates(token, share)) {
        if (units < split.count) {
          assert.equal(split.received, null)
          continue
        }
        const parts = Array(split.count).fill(0)
        for (let i = 0; i < units; i++) parts[i % split.count]++
        const total = parts.reduce((sum, amount) => sum + estimateExit(amount * 10, 200).received, 0)
        assert.ok(Math.abs(split.received - total) < 1e-10)
      }
    }
  }
})
