import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { makePracticeWallet } from '../demo/practice-wallet.js'
import { compareTradingVolume, exitForPortion } from '../utils/exitmath.js'

const whole = {
  amount: 3, decimals: 0, rawAmount: '3', priceUsd: 10, paperUsd: 30,
  hasMarket: true, reserveUsd: 60, volume24hUsd: 20, globalVolume24hUsd: 100,
}

function comparison(token, size = 1) {
  return compareTradingVolume(token, exitForPortion(token, size))
}

test('both markets use the listed price of the same rounded sale', () => {
  for (const [size, listed, local, global] of [
    [0.25, null, null, null], [0.5, 10, 0.5, 0.1], [0.75, 20, 1, 0.2], [1, 30, 1.5, 0.3],
  ]) {
    const result = comparison(whole, size)
    assert.deepEqual(result, { listedUsd: listed, markets: [
      { label: 'solanaPools', volumeUsd: 20, share: local },
      { label: 'globalMarkets', volumeUsd: 100, share: global },
    ] })
  }
})

test('quotes, exchange estimates and missing pool depth do not change the comparison amount', () => {
  for (const [token, route] of [
    [whole, 'dex'], [{ ...whole, quote: { receivedUsd: 29 } }, 'dex'],
    [{ ...whole, reserveUsd: 0 }, 'exchange'], [{ ...whole, reserveUsd: null }, 'none'],
  ]) {
    const sale = exitForPortion(token)
    assert.equal(sale.via, route)
    assert.notEqual(sale.received, 30)
    assert.deepEqual(compareTradingVolume(token, sale), comparison(whole))
  }
})

test('zero, missing and unpriced readings keep their own meanings', () => {
  const zero = comparison({ ...whole, volume24hUsd: '0', globalVolume24hUsd: null })
  assert.deepEqual(zero.markets.map(r => [r.volumeUsd, r.share]), [[0, null], [null, null]])
  const unpriced = comparison({ ...whole, paperUsd: null, priceUsd: null, hasMarket: false })
  assert.equal(unpriced.listedUsd, null)
  assert.deepEqual(unpriced.markets.map(r => [r.volumeUsd, r.share]), [[20, null], [100, null]])
  const old = comparison({ amount: 3, paperUsd: 30, reserveUsd: 60, hasMarket: true }, 0.5)
  assert.equal(old.listedUsd, 15)
  assert.deepEqual(old.markets.map(r => [r.volumeUsd, r.share]), [[null, null], [null, null]])
})

test('out-of-range ratios do not turn into zero or infinite activity', () => {
  for (const [paperUsd, volume24hUsd] of [[1e300, 1e-300], [1e-300, 1e300]]) {
    const result = comparison({ paperUsd, volume24hUsd, hasMarket: true, reserveUsd: 1 })
    assert.equal(result.markets[0].volumeUsd, volume24hUsd)
    assert.equal(result.markets[0].share, null)
  }
})

test('the offline example shows both trading volumes at every sale size', () => {
  const sample = JSON.parse(readFileSync(new URL('../demo/wallet.json', import.meta.url), 'utf8'))
  const [token, unpriced] = makePracticeWallet(sample).tokens
  for (const [portion, shares] of [[0.25, [0.5, 0.1]], [0.5, [1, 0.2]], [0.75, [1.5, 0.3]], [1, [2, 0.4]]]) {
    const { listedUsd, markets } = comparison(token, portion)
    assert.equal(listedUsd, portion * 100)
    assert.deepEqual(markets.map(r => r.volumeUsd), [50, 250])
    assert.deepEqual(markets.map(r => r.share), shares)
  }
  assert.deepEqual(comparison(unpriced).markets.map(r => r.volumeUsd), [null, null])
})

test('wallet API matches pool volume by mint and global volume by coin ID, including after a failed global lookup', async t => {
  const address = '1'.repeat(32)
  const mints = ['2', '3'].map(char => '1'.repeat(31) + char)
  const holdings = mints.map(mint => ({ mint, rawAmount: '3', decimals: 0, amount: 3 }))
  const globalRows = [{ id: 'coin-b', total_volume: 0 }, { id: 'coin-a', total_volume: 100 }]
  const poolRows = mints.map((mint, i) => ({ attributes: {
    address: mint, symbol: 'SAME', coingecko_coin_id: i ? 'coin-b' : 'coin-a',
    price_usd: '10', total_reserve_in_usd: '60', volume_usd: { h24: i ? null : '20' },
  } }))
  let now = 0
  t.mock.method(Date, 'now', () => now)
  const requests = []
  Object.assign(globalThis, {
    defineEventHandler: handler => handler,
    getRouterParam: event => event.address,
    useRuntimeConfig: () => ({}),
    createError: options => Object.assign(new Error(options.statusMessage), options),
    getHoldings: async () => ({ holdings, partial: false }),
    $fetch: async input => {
      const url = new URL(input)
      if (url.pathname.includes('/tokens/multi/')) {
        requests.push('onchain')
        return { data: poolRows.toReversed() }
      }
      requests.push(url.pathname)
      assert.ok(url.pathname.endsWith('/coins/markets'))
      assert.equal(url.searchParams.get('ids'), 'coin-a,coin-b')
      assert.equal(url.searchParams.get('vs_currency'), 'usd')
      if (now === 0) throw Object.assign(new Error('Busy'), { response: { status: 429 } })
      return globalRows
    },
  })
  const { cgCore, cgSource, cgTokensMulti } = await import('../server/utils/cg.ts')
  Object.assign(globalThis, { cgCore, cgSource, cgTokensMulti })
  const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
  const first = await wallet({ address })
  assert.equal(first.volumePartial, true)
  const rows = token => comparison(token, 0.5).markets.map(m => [m.volumeUsd, m.share])
  assert.deepEqual(first.tokens.map(rows), [[[20, 0.5], [null, null]], [[null, null], [null, null]]])

  now = 60000
  const recovered = await wallet({ address })
  assert.equal(recovered.volumePartial, false)
  assert.deepEqual(recovered.tokens.map(rows), [[[20, 0.5], [100, 0.1]], [[null, null], [0, null]]])
  assert.equal(requests.filter(path => path === 'onchain').length, 1)
  assert.equal(requests.filter(path => path.endsWith('/coins/markets')).length, 2)
  assert.equal(requests.length, 3)
})
