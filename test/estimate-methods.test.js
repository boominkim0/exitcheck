import test from 'node:test'
import assert from 'node:assert/strict'
import { compareSaleSizes, summarize } from '../utils/exitmath.js'

const token = { amount: 100, rawAmount: '100', decimals: 0, priceUsd: 1, paperUsd: 100, hasMarket: true }
const mixed = [
  { ...token, quote: { receivedUsd: 120 } },
  { ...token, reserveUsd: 200 },
  { ...token, reserveUsd: 20, quote: { receivedUsd: 20 }, globalVolume24hUsd: 1600 },
  { ...token, nonTransferable: true, quote: { receivedUsd: 100 } },
  { ...token, hasMarket: false, priceUsd: null, paperUsd: null },
]

test('each included holding contributes only the proceeds counted in the final wallet estimate', () => {
  const sale = summarize(mixed)
  assert.deepEqual(sale.proceedsByMethod, [
    { method: 'methodJupiter', count: 1, receivedUsd: 100 },
    { method: 'methodPool', count: 1, receivedUsd: 49.85 },
    { method: 'methodExchange', count: 1, receivedUsd: 79.76 },
  ])
  assert.equal(sale.real.toFixed(2), '229.61')
  assert.equal(sale.onchainReceived.toFixed(2), '169.85')
  assert.equal(sale.byGrade.nomarket.count, 2)
})

test('each sale size uses its own methods and excludes full-balance quotes from smaller sales', () => {
  for (const { portion, included, summary } of compareSaleSizes(mixed)) {
    const rows = summary.proceedsByMethod
    assert.equal(rows.reduce((sum, row) => sum + row.count, 0), included)
    assert.ok(Math.abs(rows.reduce((sum, row) => sum + row.receivedUsd, 0) - summary.real) < 1e-10)
    if (portion === 1) continue
    assert.deepEqual(rows.map(row => row.method), ['methodPool', 'methodExchange'])
    assert.equal(included, 2)
    if (portion === 0.25) assert.deepEqual(rows.map(row => row.receivedUsd.toFixed(2)), ['19.94', '23.46'])
  }
})

test('zero proceeds still count while a missing estimate or a sale below one unit has no method', () => {
  const zeroQuote = { ...token, quote: { receivedUsd: 0 }, reserveUsd: 100 }
  const zeroPool = { ...token, reserveUsd: 0 }
  const unknown = { ...token, quote: { receivedUsd: 'unknown' } }
  assert.deepEqual(summarize([zeroQuote, zeroPool, zeroPool, unknown]).proceedsByMethod, [
    { method: 'methodJupiter', count: 1, receivedUsd: 0 },
    { method: 'methodPool', count: 2, receivedUsd: 0 },
  ])
  const single = { ...zeroPool, amount: 1, rawAmount: '1', paperUsd: 1 }
  assert.deepEqual(summarize([single, unknown], 0.25).proceedsByMethod, [])
  assert.deepEqual(summarize([]).proceedsByMethod, [])
})

test('a method subtotal beyond the number range stays unknown and preserves other subtotals', () => {
  const large = { ...token, paperUsd: 1e308, quote: { receivedUsd: 1e308 } }
  const result = summarize([large, large, mixed[1]])
  assert.equal(result.real, null)
  assert.deepEqual(result.proceedsByMethod, [
    { method: 'methodJupiter', count: 2, receivedUsd: null },
    { method: 'methodPool', count: 1, receivedUsd: 49.85 },
  ])
})

test('holdings that share a method add up even when a smaller sale changes the method', () => {
  const deepPool = { ...token, reserveUsd: 1000, globalVolume24hUsd: 10000 }
  const smallPool = { ...token, amount: 20, rawAmount: '20', paperUsd: 20, reserveUsd: 40 }
  // The larger holding uses exchange volume for a full sale. Its 25% sale
  // moves the Solana pool price little enough to use the pool instead.
  assert.deepEqual(summarize([smallPool, deepPool]).proceedsByMethod.map(row => row.method),
    ['methodPool', 'methodExchange'])
  const partial = summarize([smallPool, deepPool], 0.25)
  const expected = (5 * 20 / 25 + 25 * 500 / 525) * 0.997
  assert.equal(partial.proceedsByMethod.length, 1)
  const [row] = partial.proceedsByMethod
  assert.equal(row.method, 'methodPool')
  assert.equal(row.count, 2)
  assert.ok(Math.abs(row.receivedUsd - expected) < 1e-12)
  assert.equal(row.receivedUsd, partial.real)
})
