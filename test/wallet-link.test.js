import assert from 'node:assert/strict'
import test from 'node:test'
import { compareSaleSizes } from '../utils/exitmath.js'
import { linkedSalePortion, walletSearch } from '../utils/wallet-link.js'

const address = '1'.repeat(31) + '2'
const other = '1'.repeat(31) + '3'
const walletOnly = '?w=' + address

test('each sale option reopens at its selected size and estimate', () => {
  const tokens = [{ hasMarket: true, paperUsd: 100, reserveUsd: 200 }]
  const choices = compareSaleSizes(tokens)
  const expected = ['$19.94', '$33.23', '$42.73', '$49.85']
  for (const [index, sale] of choices.entries()) {
    const url = new URL(walletSearch(address, sale.portion), 'https://example.test/check/')
    assert.equal(url.pathname, '/check/')
    assert.equal(url.searchParams.get('w'), address)
    assert.equal(url.searchParams.get('sell'), ['25', '50', '75', null][index])
    const reopened = linkedSalePortion(url.search, address)
    assert.equal(reopened, sale.portion)
    assert.equal('$' + choices.find(c => c.portion === reopened).summary.real.toFixed(2), expected[index])
  }
})

test('legacy wallet links and an explicit full sale both use the original wallet URL', () => {
  for (const query of [walletOnly, walletOnly + '&sell=100']) {
    const portion = linkedSalePortion(query, address)
    assert.equal(portion, 1)
    assert.equal(walletSearch(address, portion), walletOnly)
  }
})

test('unsupported or repeated sizes fall back to the full sale', () => {
  for (const size of ['', '0', '-25', '0.25', '025', '25.0', '25%25', '90', '125', 'abc', '25&sell=50']) {
    assert.equal(linkedSalePortion(walletOnly + '&sell=' + size, address), 1, size)
  }
})

test('a lookup only uses the linked size for the matching wallet', () => {
  const query = walletSearch(address, 0.75)
  assert.equal(linkedSalePortion(query, address), 0.75)
  assert.equal(linkedSalePortion(query, other), 1)
  assert.equal(linkedSalePortion('?sell=75', address), 1)
  assert.equal(linkedSalePortion('', address), 1)
})

test('a linked size stays selected even when new balances give no estimate at that size', () => {
  const reopened = linkedSalePortion(walletSearch(address, 0.25), address)
  const wholeTokens = [{ rawAmount: '3', decimals: 0, amount: 3, priceUsd: 10,
    hasMarket: true, paperUsd: 30, reserveUsd: 200 }]
  const sales = compareSaleSizes(wholeTokens)
  assert.equal(sales.find(sale => sale.portion === reopened).included, 0)
  assert.equal(sales.find(sale => sale.portion === 1).included, 1)
})
