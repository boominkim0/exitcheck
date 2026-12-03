import assert from 'node:assert/strict'
import test from 'node:test'
import { splitSaleEstimates } from '../utils/exitmath.js'

// Independent check: move tokens into a constant-product pool, take dollars out,
// and deduct the model's fee from each payout. Optionally refill between sales.
function sellLots(lots, reserveUsd, priceUsd, refill) {
  const startingDollars = reserveUsd / 2
  const startingTokens = startingDollars / priceUsd
  const product = startingTokens * startingDollars
  let dollars = startingDollars
  let tokens = startingTokens
  let received = 0
  for (const lot of lots) {
    if (refill) {
      dollars = startingDollars
      tokens = startingTokens
    }
    tokens += lot
    const remaining = product / tokens
    received += (dollars - remaining) * 0.997
    dollars = remaining
  }
  return received
}

test('back-to-back sales match a pool that carries its balances into each next sale', () => {
  for (const raw of [3, 7, 17, 403]) {
    for (const decimals of [0, 2]) {
      const unit = 10 ** -decimals
      const priceUsd = 4
      const token = { rawAmount: String(raw), decimals, amount: raw * unit, priceUsd,
        paperUsd: raw * unit * priceUsd, reserveUsd: 200, hasMarket: true }
      for (const portion of [0.25, 0.5, 0.75, 1]) {
        const units = Math.floor(raw * portion)
        for (const row of splitSaleEstimates(token, portion)) {
          if (units < row.count) {
            assert.equal(row.withoutRecovery, null)
            assert.equal(row.received, null)
            assert.equal(row.tooFewUnits, true)
            continue
          }
          const lots = Array.from({ length: row.count }, (_, i) =>
            (Math.floor(units / row.count) + Number(i < units % row.count)) * unit)
          assert.ok(Math.abs(row.withoutRecovery - sellLots(lots, 200, priceUsd, false)) < 1e-10)
          assert.ok(Math.abs(row.received - sellLots(lots, 200, priceUsd, true)) < 1e-10)
        }
      }
    }
  }
})

test('both scenarios use the selected pool sale even when the wallet has a better quote or exchange estimate', () => {
  // Older wallet results may only have a listed value and a decimal balance.
  const token = { amount: 100, paperUsd: 100, hasMarket: true, reserveUsd: 200,
    quote: { receivedUsd: 99 }, globalVolume24hUsd: 40000 }
  for (const [portion, backToBack, refilled] of [[1, '49.85', '90.64'], [0.25, '19.94', '24.32']]) {
    const rows = splitSaleEstimates(token, portion)
    assert.deepEqual(rows.map(row => row.withoutRecovery.toFixed(2)), Array(4).fill(backToBack))
    assert.equal(rows[0].received, rows[0].withoutRecovery)
    assert.equal(rows[3].received.toFixed(2), refilled)
  }
})

test('no recovery distinguishes a zero reserve, an unknown reserve and amounts near numeric limits', () => {
  const token = { paperUsd: 100, reserveUsd: 0, hasMarket: true }
  assert.ok(splitSaleEstimates(token).every(row => row.withoutRecovery === 0))
  assert.equal(splitSaleEstimates({ ...token, reserveUsd: null }), null)
  assert.equal(splitSaleEstimates({ ...token, nonTransferable: true }), null)
  const tiny = { ...token, paperUsd: Number.MIN_VALUE, reserveUsd: 200 }
  assert.equal(splitSaleEstimates(tiny, 0.25)[3].withoutRecovery, null)
  assert.equal(splitSaleEstimates(tiny)[3].withoutRecovery, Number.MIN_VALUE)
  assert.equal(splitSaleEstimates(tiny)[3].received, null)
  const large = { ...token, paperUsd: Number.MAX_VALUE, reserveUsd: Number.MAX_VALUE }
  for (const row of splitSaleEstimates(large)) {
    assert.ok(Number.isFinite(row.withoutRecovery) && row.withoutRecovery > 0)
    assert.ok(row.withoutRecovery <= row.received)
  }
})
