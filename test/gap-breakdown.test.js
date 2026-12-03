import assert from 'node:assert/strict'
import test from 'node:test'
import { compareSaleSizes, summarize } from '../utils/exitmath.js'

function quoted(symbol, listed, proceeds, mint = symbol) {
  return { symbol, mint, hasMarket: true, paperUsd: listed, quote: { receivedUsd: proceeds } }
}

const amounts = summary => summary.gapBreakdown.largest.map(({ token, gapUsd }) => [token.mint, gapUsd])

test('ranks the absolute differences used in the wallet total and groups the rest', () => {
  const tokens = [
    quoted('SMALL', 40, 0), quoted('LARGE', 1000, 900), quoted('TINY', 25, 20),
    quoted('SAME', 50, 30, 'second'), quoted('SAME', 100, 65, 'first'),
    quoted('CAPPED', 10, 11),
    { symbol: 'MISSING', hasMarket: true, paperUsd: 10000 },
    { ...quoted('LOCKED', 2000, 0), nonTransferable: true },
    { symbol: 'UNPRICED', hasMarket: false },
  ]
  const result = summarize(tokens)
  assert.equal(result.paper, 1225)
  assert.equal(result.real, 1025)
  assert.equal(result.excludedListedUsd, 12000)
  assert.equal(result.gap, 200)
  assert.deepEqual(amounts(result), [['LARGE', 100], ['SMALL', 40], ['first', 35]])
  assert.equal(result.gapBreakdown.otherCount, 2)
  assert.equal(result.gapBreakdown.otherUsd, 25)
  assert.equal(result.gapBreakdown.otherUsd / result.gap, 0.125)
})

test('changing size uses whole units, the matching full-balance quote and the counted exchange estimate', () => {
  const whole = { ...quoted('WHOLE', 30, 25), rawAmount: '3', decimals: 0, priceUsd: 10, reserveUsd: 0 }
  const liquid = { ...quoted('LIQUID', 100, 98), rawAmount: '100', decimals: 0, priceUsd: 1,
    reserveUsd: 200, globalVolume24hUsd: 1600 }
  const [quarter, half, threeQuarters, full] = compareSaleSizes([whole, liquid]).map(s => s.summary)
  assert.deepEqual(amounts(quarter).map(([mint]) => mint), ['LIQUID'])
  assert.deepEqual(amounts(half).map(([mint]) => mint), ['WHOLE', 'LIQUID'])
  assert.equal(amounts(half)[0][1], 10)
  assert.equal(amounts(threeQuarters)[0][1], 20)
  assert.equal(half.byGrade.exchange.count, 1)
  const exchangeGap = 50 - (50 * 400 / (50 + 400)) * 0.997
  assert.ok(Math.abs(amounts(half)[1][1] - exchangeGap) < 1e-12)
  assert.deepEqual(amounts(full), [['WHOLE', 5], ['LIQUID', 2]])
  assert.equal(full.gap, 7)
})

test('equal differences preserve wallet order across the cutoff and keep separate mints', () => {
  const tokens = ['b', 'a', 'd', 'c'].map(mint => quoted('SAME', 20, 10, mint))
  const result = summarize(tokens)
  assert.deepEqual(amounts(result), [['b', 10], ['a', 10], ['d', 10]])
  assert.equal(result.gapBreakdown.otherCount, 1)
  assert.equal(result.gapBreakdown.otherUsd, 10)
  assert.equal(result.gap, 40)
})

test('a small difference survives a much larger holding sold at its listed value', () => {
  const result = summarize([quoted('BIG', 1e20, 1e20), quoted('SMALL', 0.01, 0)])
  assert.equal(result.paper, result.real) // The separate wallet totals round to the same float.
  assert.equal(result.gap, 0.01)
  assert.equal(result.gapPct, 0.01 / 1e20)
  assert.deepEqual(amounts(result), [['SMALL', 0.01]])
})

test('a wallet with no positive difference or an unrepresentable total has no ranking', () => {
  for (const tokens of [[], [quoted('FLAT', 10, 10)], [{ hasMarket: true, paperUsd: 50 }]]) {
    assert.equal(summarize(tokens).gapBreakdown, null)
    assert.equal(summarize(tokens).gap, 0)
  }
  const huge = quoted('BIG', Number.MAX_VALUE, 0)
  const overflow = summarize([huge, huge])
  assert.equal(overflow.gap, null)
  assert.equal(overflow.gapBreakdown, null)
})

test('all 600 checked holdings reconcile with the displayed groups at every sale size', () => {
  const tokens = Array.from({ length: 600 }, (_, i) => ({
    symbol: 'SAME', mint: String(i), rawAmount: String(i + 1), decimals: 0,
    priceUsd: 2, paperUsd: 2 * (i + 1), hasMarket: true, reserveUsd: 0,
  }))
  for (const { portion, summary } of compareSaleSizes(tokens)) {
    // With an empty pool the difference is the full listed value of the whole units sold.
    const expected = tokens.map((t, i) => [t.mint, 2 * Math.floor((i + 1) * portion)])
      .filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1])
    assert.deepEqual(amounts(summary), expected.slice(0, 3))
    assert.equal(summary.gapBreakdown.otherCount, expected.length - 3)
    assert.equal(summary.gapBreakdown.otherUsd, expected.slice(3).reduce((sum, row) => sum + row[1], 0))
    assert.equal(summary.gap, expected.reduce((sum, row) => sum + row[1], 0))
  }
})
