import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateExit, gradeFor, gradeOf, summarize, exitForPortion, isValidSolanaAddress, daysOfVolume } from '../utils/exitmath.js'

test('small sale into a deep pool loses almost nothing', () => {
  const r = estimateExit(100, 10_000_000)
  assert.ok(r.lossPct < 0.01)
  assert.equal(gradeFor(r.lossPct, true), 'cash')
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
    { paperUsd: 1000, reserveUsd: 0, hasMarket: true, stable: true },
    { paperUsd: 5000, reserveUsd: 4000, hasMarket: true },
    { paperUsd: 300, reserveUsd: 0, hasMarket: false },
  ]
  const all = summarize(tokens, 1)
  assert.equal(all.paper, 6300)
  assert.ok(all.real > 1000 && all.real < 3000)
  assert.equal(all.byGrade.cash.count, 1)
  assert.equal(all.byGrade.nomarket.count, 1)
  const half = summarize(tokens, 0.5)
  assert.equal(half.paper, 3150)
  assert.ok(half.gapPct < all.gapPct) // selling less hurts less
})

test('live quote is used at full size and caps the loss for smaller sizes', () => {
  const t = { paperUsd: 1000, reserveUsd: 2000, hasMarket: true, quote: { receivedUsd: 900, lossPct: 0.1 } }
  assert.equal(exitForPortion(t, 1).received, 900)
  assert.ok(exitForPortion(t, 0.5).lossPct <= 0.1)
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
