import assert from 'node:assert/strict'
import test from 'node:test'
import { applyGlobalVolumes } from '../server/lib/price-holding.js'
import { compareSaleSizes, compareTradingVolume, summarize } from '../utils/exitmath.js'

function holding(mint, amount, changes = {}) {
  return { mint, symbol: 'SAME', cgId: 'one-coin', amount, rawAmount: String(amount), decimals: 0,
    priceUsd: 1, paperUsd: amount, hasMarket: true, reserveUsd: 0, ...changes }
}

function pricedPair() {
  const tokens = [holding('first', 60), holding('second', 40)]
  applyGlobalVolumes(tokens, [{ id: 'one-coin', total_volume: '400' }])
  return tokens
}

const cents = value => value.toFixed(2)
const close = (actual, expected) => assert.ok(Math.abs(actual / expected - 1) < 1e-12, `${actual} vs ${expected}`)

test('two mints that use one CoinGecko volume share the proceeds of one modeled sale', () => {
  const tokens = pricedPair()
  const summary = summarize(tokens)
  assert.equal(cents(summary.real), '49.85')
  assert.equal(summary.onchainReceived, 0)
  assert.deepEqual(summary.exits.map(exit => cents(exit.received)), ['29.91', '19.94'])
  assert.deepEqual(summary.proceedsByMethod.map(r => [r.method, r.count, cents(r.receivedUsd)]),
    [['methodExchange', 2, '49.85']])
  assert.equal(cents(summary.gap), '50.15')
  // The market table still reports the full observed volume for each mint.
  assert.deepEqual(tokens.map((token, i) => compareTradingVolume(token, summary.exits[i]).markets[1].volumeUsd), [400, 400])
})

test('every size splits the shared payout by the listed value of the units actually sold', () => {
  const tokens = [holding('first', 3, { priceUsd: 10, paperUsd: 30 }), holding('second', 8)]
  applyGlobalVolumes(tokens, [{ id: 'one-coin', total_volume: 400 }])
  for (const { portion, summary } of compareSaleSizes(tokens)) {
    const amounts = [Math.floor(3 * portion) * 10, Math.floor(8 * portion)]
    const total = amounts[0] + amounts[1]
    const expected = total * 100 / (total + 100) * 0.997
    close(summary.real, expected)
    for (const [i, exit] of summary.exits.entries()) {
      assert.equal(exit.value, amounts[i])
      if (amounts[i]) close(exit.received, expected * amounts[i] / total)
      else assert.equal(exit.via, 'none')
      assert.equal(exit.sharedExchangeCount, amounts[0] ? 2 : undefined)
    }
    const reversed = summarize(tokens.toReversed(), portion)
    close(reversed.real, expected)
    assert.deepEqual(reversed.exits.toReversed(), summary.exits)
  }
})

test('different IDs and old rows without IDs do not share a market just because symbols match', () => {
  for (const ids of [['coin-a', 'coin-b'], [undefined, undefined]]) {
    const tokens = pricedPair().map((token, i) => ({ ...token, cgId: ids[i] }))
    const sale = summarize(tokens)
    assert.equal(cents(sale.real), '65.87')
    assert.ok(sale.exits.every(exit => exit.sharedExchangeCount === undefined))
  }
})

test('unavailable, restricted and already competitive Solana sales do not take a share', () => {
  const tokens = pricedPair()
  for (const changes of [{ nonTransferable: true }, { reserveUsd: null }, { globalVolume24hUsd: 0 },
    { globalVolume24hUsd: null }, { quote: { receivedUsd: 39 } }]) {
    const [first, second] = summarize([tokens[0], { ...tokens[1], ...changes }]).exits
    assert.equal(cents(first.received), '37.39')
    assert.equal(first.sharedExchangeCount, undefined)
    assert.notEqual(second.via, 'exchange')
  }
})

test('a shared offer must still beat the full-size quote by more than five percent', () => {
  const tokens = pricedPair()
  // The second token's share is $19.94. Even $19.50 from Solana is close enough to keep.
  for (const quoted of [19.50, 21]) {
    tokens[1].quote = { receivedUsd: quoted }
    const sale = summarize(tokens)
    assert.deepEqual(sale.exits.map(exit => [exit.via, cents(exit.received), exit.sharedExchangeCount]),
      [['exchange', '29.91', 2], ['dex', cents(quoted), 2]])
    assert.equal(sale.exits[1].quotedUsd, quoted)
    assert.equal(sale.onchainReceived, quoted)
    assert.deepEqual(sale.proceedsByMethod.map(row => [row.method, cents(row.receivedUsd)]),
      [['methodJupiter', cents(quoted)], ['methodExchange', '29.91']])
    assert.equal(cents(sale.real), cents(29.91 + quoted))
  }
  assert.equal(cents(summarize(tokens, 0.25).real), '19.94')
})

test('600 mints split two independent markets even with the same symbol and interleaved rows', () => {
  const tokens = Array.from({ length: 600 }, (_, i) =>
    holding(String(i), i % 2 ? 8 : 12, { cgId: i % 2 ? 'coin-b' : 'coin-a' }))
  applyGlobalVolumes(tokens, [{ id: 'coin-a', total_volume: 1200 }, { id: 'coin-b', total_volume: 4800 }])
  for (const { portion, summary } of compareSaleSizes(tokens)) {
    const listedA = 300 * 12 * portion
    const listedB = 300 * 8 * portion
    const payoutA = listedA * 300 / (listedA + 300) * 0.997
    const payoutB = listedB * 1200 / (listedB + 1200) * 0.997
    for (const [i, exit] of summary.exits.entries()) {
      assert.equal(exit.sharedExchangeCount, 300)
      close(exit.received, (i % 2 ? payoutB : payoutA) / 300)
    }
    close(summary.real, payoutA + payoutB)
  }
})

test('a shared market keeps finite proceeds even when the combined listed value overflows', () => {
  const tokens = [1e308, 1e308, 1e-100].map(paperUsd => ({
    cgId: 'one-coin', paperUsd, hasMarket: true, reserveUsd: 0, globalVolume24hUsd: 1e308,
  }))
  const sale = summarize(tokens)
  assert.equal(sale.paper, null)
  for (const [i, exit] of sale.exits.entries()) close(exit.received, tokens[i].paperUsd * (0.25 / 2.25) * 0.997)
  close(sale.real, (2 / 9) * 1e308 * 0.997)
})
