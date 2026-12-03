import assert from 'node:assert/strict'
import test from 'node:test'
import { compareWalletChecks, summarize } from '../utils/exitmath.js'
import { WalletLookup } from '../utils/wallet-lookup.js'

const a = '1'.repeat(31) + '2'
const b = '1'.repeat(31) + '3'
const c = '1'.repeat(31) + '4'
function holding(mint, amount, fields = {}) {
  return { mint, symbol: 'SAME', rawAmount: String(amount), amount, decimals: 0,
    hasMarket: true, priceUsd: 1, paperUsd: amount, reserveUsd: 200, ...fields }
}
const cents = value => value.toFixed(2)

test('a missing price can lower the wallet total even as the matched sale estimate rises', () => {
  const previous = [holding(a, 100), holding(b, 100)]
  const latest = [holding(b, 100, { hasMarket: false, priceUsd: null, paperUsd: null, priceRequestFailed: true }), holding(a, 200)]
  const result = compareWalletChecks(previous, latest, 0.25)
  assert.deepEqual([result.matched, result.previousOnly, result.latestOnly], [1, 1, 0])
  assert.deepEqual([result.previousUsd, result.latestUsd, result.changeUsd].map(cents), ['19.94', '33.23', '13.29'])
  assert.deepEqual([previous, latest].map(rows => cents(summarize(rows, 0.25).real)), ['39.88', '33.23'])
  // The same symbol on a different mint must not create a match.
  assert.deepEqual(compareWalletChecks(previous, [holding(c, 100)], 1), {
    matched: 0, previousOnly: 2, latestOnly: 1, previousUsd: null, latestUsd: null, changeUsd: null,
  })
})

test('zero proceeds are comparable, while missing or blocked sales stay outside', () => {
  const tokens = [holding(a, 100), holding(b, 50, { nonTransferable: true })]
  const driedUp = [holding(a, 100, { reserveUsd: 0 }), holding(b, 50)]
  assert.deepEqual(compareWalletChecks(tokens, driedUp, 1), {
    matched: 1, previousOnly: 0, latestOnly: 1, previousUsd: 49.85, latestUsd: 0, changeUsd: -49.85,
  })
  assert.equal(compareWalletChecks(driedUp, driedUp.toReversed(), 1).changeUsd, 0)
  assert.equal(compareWalletChecks(tokens, [], 1).changeUsd, null)
  assert.equal(compareWalletChecks([], [], 1).matched, 0)
})

test('both checks round their own units at the selected size and only full sales use full quotes', () => {
  const first = [holding(a, 3, { quote: { receivedUsd: 2.9 } })]
  const last = [holding(a, 8, { quote: { receivedUsd: 7.8 } })]
  assert.deepEqual(compareWalletChecks(first, last, 0.25), {
    matched: 0, previousOnly: 0, latestOnly: 1, previousUsd: null, latestUsd: null, changeUsd: null,
  })
  for (const [portion, before, after] of [[0.5, '0.99', '3.83'], [0.75, '1.95', '5.64'], [1, '2.90', '7.80']]) {
    const result = compareWalletChecks(first, last, portion)
    assert.deepEqual([result.previousUsd, result.latestUsd].map(cents), [before, after])
  }
})

test('the matched sale keeps the exchange volume share from its own wallet check', () => {
  const market = { cgId: 'shared', reserveUsd: 0, globalVolume24hUsd: 400 }
  const previous = [holding(a, 60, market), holding(b, 40, market)]
  const latest = [holding(a, 60, market)]
  const result = compareWalletChecks(previous, latest, 1)
  assert.deepEqual([result.previousUsd, result.latestUsd, result.changeUsd].map(cents), ['29.91', '37.39', '7.48'])
})

test('older rows without base units compare by mint and keep small changes beside large holdings', () => {
  const huge = { mint: a, hasMarket: true, paperUsd: 1e25, quote: { receivedUsd: 1e25 } }
  const small = { mint: b, hasMarket: true, paperUsd: 10, quote: { receivedUsd: 4 } }
  const result = compareWalletChecks([huge, small], [{ ...small, quote: { receivedUsd: 5 } }, huge], 1)
  assert.equal(result.changeUsd, 1)
  assert.equal(result.matched, 2)
  const overflowing = [a, b].map(mint => ({ ...huge, mint, paperUsd: 1e308, quote: { receivedUsd: 1e308 } }))
  const limited = compareWalletChecks(overflowing, [huge, small], 1)
  assert.equal(limited.previousUsd, null)
  assert.equal(limited.latestUsd, 1e25)
  assert.equal(limited.changeUsd, null)
})

test('opposite large movements leave the small change visible in either direction', () => {
  const rows = payouts => payouts.map((payout, index) => ({
    mint: [a, b, c][index], hasMarket: true, paperUsd: 1e16, quote: { receivedUsd: payout },
  }))
  const previous = rows([0, 0, 1e16])
  for (const latest of [rows([1e16, 1, 0]), rows([1e16, 0, 1])]) {
    assert.equal(compareWalletChecks(previous, latest, 1).changeUsd, 1)
    assert.equal(compareWalletChecks(latest, previous, 1).changeUsd, -1)
  }
})

test('only successful refreshes advance the pair, including after a stop and a late reply', async () => {
  const pending = Promise.withResolvers()
  const snapshot = minute => ({ address: a, fetchedAt: '2026-01-01T10:0' + minute + ':00Z', tokens: [] })
  const [first, second, third] = [1, 2, 3].map(snapshot)
  const replies = [first, second, null, pending.promise, third]
  const lookup = new WalletLookup(async () => replies.shift())
  await lookup.check(a)
  assert.equal(lookup.previousWallet, null)
  await lookup.check(a)
  await lookup.check(a)
  assert.equal(lookup.error, 'walletError')
  assert.equal(lookup.previousWallet, first)
  assert.equal(lookup.wallet, second)
  const stopped = lookup.check(a)
  lookup.reset(lookup.wallet)
  assert.equal(lookup.previousWallet, first)
  await lookup.check(a)
  pending.resolve(first)
  await stopped
  assert.equal(lookup.previousWallet, second)
  assert.equal(lookup.wallet, third)
  await lookup.check(b)
  assert.equal(lookup.previousWallet, null)
  assert.equal(lookup.wallet, null)
})
