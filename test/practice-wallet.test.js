import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { makePracticeWallet } from '../demo/practice-wallet.js'
import { compareSaleSizes, exitForPortion } from '../utils/exitmath.js'
import { linkedPracticePortion, linkedSalePortion, practiceSearch, walletSearch } from '../utils/wallet-link.js'
import { WalletLookup } from '../utils/wallet-lookup.js'

const sample = JSON.parse(readFileSync(new URL('../demo/wallet.json', import.meta.url), 'utf8'))
const address = '1'.repeat(32)

test('the practice wallet has local holdings and no live address, source or check time', () => {
  const wallet = makePracticeWallet(sample)
  assert.deepEqual(Object.keys(wallet).sort(), ['holdingsCount', 'nativeLamports', 'practice', 'tokens'])
  assert.equal(wallet.nativeLamports, '0')
  assert.equal(wallet.practice, true)
  assert.equal(wallet.holdingsCount, 2)
  assert.deepEqual(wallet.tokens.map(t => [t.symbol, t.amount, t.image]), [
    ['SAMPLE', 100, null], ['UNPRICED', 8, null],
  ])
})

test('every practice size prices the selected SAMPLE units and leaves UNPRICED outside both totals', () => {
  const { tokens } = makePracticeWallet(sample)
  const sales = compareSaleSizes(tokens)
  assert.deepEqual(sales.map(s => s.summary.real.toFixed(2)), ['19.94', '33.23', '42.73', '49.85'])
  for (const sale of sales) {
    const priced = exitForPortion(tokens[0], sale.portion)
    const unpriced = exitForPortion(tokens[1], sale.portion)
    assert.equal(sale.included, 1)
    assert.equal(priced.amount, 100 * sale.portion)
    assert.equal(priced.value, sale.summary.paper)
    assert.equal(priced.received, sale.summary.real)
    assert.equal(unpriced.amount, 8 * sale.portion)
    assert.equal(unpriced.via, 'none')
  }
})

test('practice links reopen at the selected size without a wallet address', () => {
  for (const size of [0.25, 0.5, 0.75, 1]) {
    const search = practiceSearch(size)
    assert.equal(new URLSearchParams(search).has('w'), false)
    assert.equal(linkedPracticePortion(search), size)
  }
  assert.equal(practiceSearch(1), '?practice=1')
  for (const query of ['sell=abc', 'sell=10', 'sell=25&sell=50']) {
    assert.equal(linkedPracticePortion('?practice=1&' + query), 1)
  }
})

test('a live wallet link always opens the live lookup, including when it also says practice', () => {
  const live = walletSearch(address, 0.75)
  for (const query of [live, live + '&practice=1']) {
    assert.equal(linkedPracticePortion(query), null)
    assert.equal(linkedSalePortion(query, address), 0.75)
  }
  for (const query of ['', '?sell=25', '?practice=0', '?practice=1&practice=1']) {
    assert.equal(linkedPracticePortion(query), null)
  }
})

test('switching to practice discards a late live response and returning starts a fresh lookup', async () => {
  const calls = []
  const lookup = new WalletLookup(() => {
    const request = Promise.withResolvers()
    calls.push(request)
    return request.promise
  })
  const live = { address, fetchedAt: '2026-01-01T00:00:00Z', tokens: [] }
  for (const fail of [false, true]) {
    const pending = lookup.check(address)
    const practice = makePracticeWallet(sample)
    lookup.reset(practice)
    if (fail) calls.at(-1).reject(new Error('Unavailable'))
    else calls.at(-1).resolve(live)
    await pending
    assert.equal(lookup.wallet, practice)
    assert.equal(lookup.loading, false)
    assert.equal(lookup.error, '')
  }
  lookup.reset()
  assert.equal(lookup.wallet, null)
  const next = lookup.check(address)
  calls.at(-1).resolve(live)
  await next
  assert.equal(lookup.wallet, live)
  assert.equal(calls.length, 3)
})
