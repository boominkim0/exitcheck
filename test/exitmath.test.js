import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateExit, gradeFor, gradeOf, summarize, exitForPortion, isValidSolanaAddress, daysOfVolume, splitSaleEstimates } from '../utils/exitmath.js'

test('small sale into a deep pool loses almost nothing', () => {
  const r = estimateExit(100, 10_000_000)
  assert.ok(r.lossPct < 0.01)
  assert.equal(gradeFor(r.lossPct, true), 'cash')
})

test('equal sales use the selected total and the same starting pool before every sale', () => {
  const token = { paperUsd: 200, reserveUsd: 200, hasMarket: true, quote: { receivedUsd: 190 }, globalVolume24hUsd: 9000 }
  const splits = splitSaleEstimates(token, 0.5)
  assert.deepEqual(splits.map(row => row.count), [1, 2, 5, 10])
  const expected = [49.85, 66.46666666666667, 83.08333333333333, 90.63636363636364]
  splits.forEach(({ received }, i) => assert.ok(Math.abs(received - expected[i]) < 1e-10))
  for (const { count, received } of splitSaleEstimates(token)) {
    assert.equal(received, estimateExit(200 / count, 200).received * count)
  }
})

test('split comparisons distinguish missing data, reported zero and unrepresentable pieces', () => {
  const token = { paperUsd: 100, reserveUsd: 100, hasMarket: true, quote: { receivedUsd: 75 } }
  for (const reserveUsd of [null, undefined, NaN, Infinity, -1]) {
    assert.equal(splitSaleEstimates({ ...token, reserveUsd }), null)
  }
  for (const paperUsd of [null, 0, undefined, -1, Infinity]) {
    assert.equal(splitSaleEstimates({ ...token, paperUsd }), null)
  }
  assert.equal(splitSaleEstimates({ ...token, hasMarket: false }), null)
  for (const portion of [null, -1, 2]) assert.equal(splitSaleEstimates(token, portion), null)
  assert.ok(splitSaleEstimates({ ...token, reserveUsd: 0 }).every(row => row.received === 0))
  assert.ok(splitSaleEstimates(token, 0).every(row => row.received === 0))
  assert.equal(splitSaleEstimates({ ...token, paperUsd: Number.MIN_VALUE })[3].received, null)
  for (const row of splitSaleEstimates({ ...token, paperUsd: Number.MAX_VALUE, reserveUsd: Number.MAX_VALUE })) {
    assert.ok(Number.isFinite(row.received) && row.received > 0)
  }
})

test('selling as much as the pool depth returns about half', () => {
  const r = estimateExit(50_000, 100_000) // depth = 50k
  assert.ok(Math.abs(r.received - 25_000 * 0.997) < 1e-6)
  assert.equal(gradeFor(r.lossPct, true), 'paper')
})

test('you can never take out more than the other side of the pool', () => {
  const r = estimateExit(10_000_000, 20_000)
  assert.ok(r.received < 10_000)
})

test('no liquidity means nothing to sell into', () => {
  assert.deepEqual(estimateExit(500, 0), { received: 0, lossPct: 1 })
  assert.equal(gradeFor(1, false), 'nomarket')
})

test('summary adds up and respects the portion slider', () => {
  const tokens = [
    { paperUsd: 1000, reserveUsd: 10_000_000, hasMarket: true },
    { paperUsd: 5000, reserveUsd: 4000, hasMarket: true },
    { paperUsd: 300, reserveUsd: 0, hasMarket: false },
  ]
  const all = summarize(tokens, 1)
  assert.equal(all.paper, 6000)
  assert.ok(all.real > 1000 && all.real < 3000)
  assert.equal(all.byGrade.cash.count, 1)
  assert.equal(all.byGrade.nomarket.count, 1)
  const half = summarize(tokens, 0.5)
  assert.equal(half.paper, 3000)
  assert.ok(half.gapPct < all.gapPct) // selling less hurts less
})

test('live quote applies only to the quoted quantity', () => {
  const t = { paperUsd: 1000, reserveUsd: 2000, hasMarket: true, quote: { receivedUsd: 900, lossPct: 0.1 } }
  assert.equal(exitForPortion(t, 1).received, 900)
  assert.equal(exitForPortion(t, 0.5).received, estimateExit(500, 2000).received)
})

test('address validation', () => {
  assert.ok(isValidSolanaAddress('6QJzieMYfp7yr3EdrePaQoG3Ghxs2wM98xSLRu8Xh56U'))
  assert.ok(!isValidSolanaAddress('0x1234'))
  assert.ok(!isValidSolanaAddress('hello world'))
})

test('days of volume', () => {
  assert.equal(daysOfVolume(1000, 500), 2)
  assert.equal(daysOfVolume(1000, 0), Infinity)
})

test('a token thin on Solana but busy on exchanges is graded as an exchange sale', () => {
  const t = { paperUsd: 1_000_000, reserveUsd: 400_000, hasMarket: true, globalVolume24hUsd: 20_000_000 }
  const e = exitForPortion(t, 1)
  assert.equal(e.via, 'exchange')
  assert.equal(gradeOf(t, e), 'exchange')
  assert.ok(e.received > e.onchainReceived)
  // without exchange volume it stays a paper holding
  const u = { ...t, globalVolume24hUsd: 0 }
  assert.equal(gradeOf(u, exitForPortion(u, 1)), 'paper')
})

test('grade boundaries include the full loss and exclude missing prices', () => {
  for (const [loss, grade] of [[0, 'cash'], [0.00999, 'cash'], [0.01, 'haircut'], [0.09999, 'haircut'], [0.1, 'hard'], [0.49999, 'hard'], [0.5, 'paper'], [1, 'paper']]) {
    assert.equal(gradeFor(loss, true), grade)
  }
})

test('the pool model stays finite and bounded across large and small scales', () => {
  for (const reserve of [1e-290, 1, 1e100, Number.MAX_VALUE]) {
    let previous = 0
    for (const value of [1e-300, 1e-8, 1, 1e150, Number.MAX_VALUE]) {
      const { received, lossPct } = estimateExit(value, reserve)
      assert.ok(received > 0 && received <= Math.min(value, reserve / 2))
      assert.ok(received >= previous && lossPct >= 0 && lossPct <= 1)
      previous = received
    }
  }
})

test('bad numeric inputs do not poison calculated amounts', () => {
  for (const value of [NaN, Infinity, -1, null, undefined, '', 'bad', false]) {
    assert.deepEqual(estimateExit(value, 100), { received: 0, lossPct: 0 })
    assert.deepEqual(estimateExit(50, value), { received: 0, lossPct: 1 })
  }
  assert.deepEqual(estimateExit('10', '100'), estimateExit(10, 100))
})

test('portion is clamped and zero size never divides by zero', () => {
  const token = { paperUsd: 80, hasMarket: true, reserveUsd: 120 }
  for (const p of [-0.1, 0, NaN, Infinity, null]) {
    const e = exitForPortion(token, p)
    assert.equal(e.value, 0)
    assert.equal(e.lossPct, 0)
  }
  assert.deepEqual(exitForPortion(token, 5), exitForPortion(token, 1))
})

test('missing reserves, a confirmed zero, and a zero quote mean different things', () => {
  const t = { hasMarket: true, paperUsd: 250, reserveUsd: null }
  assert.equal(exitForPortion(t).via, 'none')
  assert.equal(exitForPortion({ ...t, reserveUsd: 0 }).lossPct, 1)
  assert.equal(exitForPortion({ ...t, quote: { receivedUsd: 0 } }).via, 'dex')
  assert.equal(exitForPortion({ ...t, quote: { receivedUsd: 180 } }, 0.25).via, 'none')
  for (const bad of [Infinity, -10, NaN, null]) {
    assert.deepEqual(exitForPortion({ ...t, quote: { receivedUsd: bad } }), exitForPortion(t))
  }
})

test('a high quote is capped at listed value and a stablecoin still needs buyers', () => {
  const t = { hasMarket: true, paperUsd: 250, reserveUsd: 100, stable: true }
  assert.equal(exitForPortion({ ...t, quote: { receivedUsd: 300 } }).received, 250)
  assert.ok(exitForPortion(t).received < 50)
})

test('empty, excluded and overflowing summaries stay distinguishable', () => {
  const empty = summarize([])
  assert.equal(empty.paper, 0)
  assert.equal(empty.real, 0)
  assert.equal(empty.gapPct, 0)
  const missing = summarize([{ paperUsd: 100, reserveUsd: null, hasMarket: true }])
  assert.equal(missing.paper, 0)
  assert.equal(missing.byGrade.nomarket.count, 1)
  const big = { hasMarket: true, paperUsd: 1e308, reserveUsd: 1e308 }
  const overflow = summarize([big, big])
  assert.equal(overflow.paper, null)
  assert.equal(overflow.gapPct, null)
  assert.ok(Number.isFinite(overflow.real))
})

test('global volume needs a material improvement to replace the Solana estimate', () => {
  const t = { hasMarket: true, paperUsd: 100, reserveUsd: 200 }
  assert.equal(exitForPortion({ ...t, globalVolume24hUsd: 400 }).via, 'dex')
  assert.equal(exitForPortion({ ...t, globalVolume24hUsd: Infinity }).via, 'dex')
})

test('base58 address length means exactly 32 decoded bytes, including leading zeroes', () => {
  for (const good of ['1'.repeat(32), '4gtnFprfzM2CRtRZeh8BuscNFTKvkvF4Cfzb1uneuAJs', 'E9LBfA9FkqXnNF86WqN4fQJmDNUEevJruvGUJ1tPDA8E']) assert.ok(isValidSolanaAddress(good))
  for (const bad of ['z'.repeat(44), '1'.repeat(44), '2'.repeat(32), '0'.repeat(32), null]) assert.equal(isValidSolanaAddress(bad), false)
})

test('unreported volume and no trading have distinct results', () => {
  assert.equal(daysOfVolume(0, 0), 0)
  assert.equal(daysOfVolume(10, null), null)
  assert.equal(daysOfVolume(NaN, 10), null)
})

test('inconsistent price flags and out-of-range loss do not get sale grades', () => {
  for (const paperUsd of [null, 0, -1, NaN, Infinity]) {
    const t = { hasMarket: true, paperUsd, reserveUsd: 100 }
    assert.equal(gradeOf(t, exitForPortion(t)), 'nomarket')
  }
  for (const loss of [null, NaN, Infinity, -1, 1.1]) assert.equal(gradeFor(loss, true), 'nomarket')
})
