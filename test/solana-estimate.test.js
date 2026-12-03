import assert from 'node:assert/strict'
import test from 'node:test'
import { compareSaleSizes, summarize } from '../utils/exitmath.js'

const pool = { hasMarket: true, paperUsd: 100, reserveUsd: 200 }
const withExchange = { ...pool, globalVolume24hUsd: 1600 }
const quoteOnly = { ...pool, reserveUsd: null, quote: { receivedUsd: 80 } }
const missing = { ...pool, reserveUsd: null }

test('both totals cover the same holdings and count each Solana sale once', () => {
  const tokens = [pool, quoteOnly, withExchange, missing]
  const full = summarize(tokens)
  assert.equal(full.paper, 300)
  assert.equal(full.byGrade.exchange.count, 1)
  assert.equal(full.byGrade.nomarket.count, 1)
  assert.equal(full.onchainReceived.toFixed(2), '179.70') // 49.85 + 80 + 49.85
  assert.equal(full.real.toFixed(2), '209.61')            // 49.85 + 80 + 79.76

  const quarter = compareSaleSizes(tokens)[0]
  assert.equal(quarter.portion, 0.25)
  assert.equal(quarter.included, 2)
  assert.equal(quarter.summary.paper, 50)
  assert.equal(quarter.summary.onchainReceived.toFixed(2), '39.88')
  assert.equal(quarter.summary.real.toFixed(2), '43.40')
})

test('a full-size quote can supply the Solana amount even with no pool data', () => {
  const quoted = { ...quoteOnly, globalVolume24hUsd: 4000 }
  const full = summarize([quoted])
  assert.equal(full.byGrade.exchange.count, 1)
  assert.equal(full.onchainReceived, 80)
  assert.ok(full.real > 80)
  assert.equal(summarize([quoted], 0.5).onchainReceived, null)
})

test('the exchange model can apply at one sale size and disappear at another', () => {
  const quoted = { ...withExchange, quote: { receivedUsd: 99 } }
  const choices = compareSaleSizes([quoted])
  for (const { summary } of choices.slice(0, 3)) {
    assert.equal(summary.byGrade.exchange.count, 1)
    assert.ok(summary.onchainReceived < summary.real)
  }
  const full = choices[3].summary
  assert.equal(full.byGrade.exchange.count, 0)
  assert.equal(full.real, 99)
  assert.equal(full.onchainReceived, 99)
})

test('zero Solana proceeds are kept even when the exchange estimate is positive', () => {
  for (const token of [
    { ...withExchange, reserveUsd: 0 },
    { ...withExchange, quote: { receivedUsd: 0 } },
  ]) {
    const summary = summarize([token])
    assert.equal(summary.onchainReceived, 0)
    assert.ok(summary.real > 0)
  }
  assert.equal(summarize([]).onchainReceived, null)
  assert.equal(summarize([missing]).onchainReceived, null)
})

test('each total has its own numeric limit', () => {
  const quoted = { ...pool, paperUsd: Number.MAX_VALUE, quote: { receivedUsd: Number.MAX_VALUE } }
  const large = { ...withExchange, paperUsd: Number.MAX_VALUE, globalVolume24hUsd: Number.MAX_VALUE, reserveUsd: 0 }
  const mixed = summarize([quoted, large])
  assert.equal(mixed.real, null)
  assert.equal(mixed.onchainReceived, Number.MAX_VALUE)
  assert.equal(summarize([quoted, quoted]).onchainReceived, null)
})
