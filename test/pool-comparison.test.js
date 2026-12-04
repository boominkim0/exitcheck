import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { makePracticeWallet } from '../demo/practice-wallet.js'
import { comparePoolSales, exitForPortion, summarize } from '../utils/exitmath.js'

const sample = JSON.parse(readFileSync(new URL('../demo/wallet.json', import.meta.url), 'utf8'))
const [sampleToken] = makePracticeWallet(sample).tokens
const samplePools = sample.poolDetails[sampleToken.mint].pools

test('each sample pool prices the entire selected lot and the wallet uses combined depth', () => {
  for (const [portion, first, second, wallet] of [
    [0.25, '18.99', '11.08', '19.94'], [0.5, '30.68', '14.24', '33.23'],
    [0.75, '38.59', '15.74', '42.73'], [1, '44.31', '16.62', '49.85'],
  ]) {
    const sale = exitForPortion(sampleToken, portion)
    const comparison = comparePoolSales(sampleToken, sale, samplePools)
    assert.equal(comparison.listedUsd, 100 * portion)
    assert.deepEqual(comparison.rows.map(row => row.receivedUsd.toFixed(2)), [first, second])
    assert.deepEqual(comparison.rows.map(row => row.address), samplePools.map(pool => pool.address))
    assert.equal(summarize([sampleToken], portion).real.toFixed(2), wallet)
  }
})

test('the single-pool estimate uses rounded units even without a combined reserve', () => {
  const token = { amount: 3, rawAmount: '3', decimals: 0, paperUsd: 30, priceUsd: 10, hasMarket: true }
  for (const [portion, units, listed, result] of [
    [0.25, '0', null, null], [0.5, '1', 10, 4.985], [0.75, '2', 20, 6.64667], [1, '3', 30, 7.4775],
  ]) {
    const sale = exitForPortion(token, portion)
    assert.equal(sale.rawAmount, units)
    assert.equal(sale.via, 'none')
    const comparison = comparePoolSales(token, sale, [{ reserveUsd: 20 }])
    assert.equal(comparison.listedUsd, listed)
    const estimate = comparison.rows[0].receivedUsd
    if (result === null) assert.equal(estimate, null)
    else assert.equal(Number(estimate.toFixed(5)), result)
    assert.equal(summarize([token], portion).real, 0)
  }
})

test('quotes and exchange volume affect wallet totals independently from single-pool estimates', () => {
  // These older wallet rows carry a listed value but no raw token units.
  for (const [token, route, proceeds] of [
    [{ hasMarket: true, paperUsd: 100, amount: 10, quote: { receivedUsd: 95 } }, 'dex', '95.00'],
    [{ hasMarket: true, paperUsd: 100, amount: 10, reserveUsd: 0, globalVolume24hUsd: 400 }, 'exchange', '49.85'],
  ]) {
    const sale = exitForPortion(token)
    assert.equal(sale.via, route)
    assert.equal(sale.received.toFixed(2), proceeds)
    // A reported zero across all pools overrides what a single pool lists.
    const rows = token.reserveUsd === 0 ? ['0.00', '0.00'] : ['44.31', '16.62']
    assert.deepEqual(comparePoolSales(token, sale, samplePools).rows.map(r => r.receivedUsd.toFixed(2)), rows)
  }
})

test('a pool that mostly holds the token itself uses the token-wide reserve', () => {
  // Reported by CoinGecko for one dead pool: $49.9M listed in the pool, $3.82 tradable for the token.
  const token = { amount: 1999999636, rawAmount: '1999999636000000', decimals: 6, priceUsd: 0.000273305609,
    paperUsd: 546611.12, hasMarket: true, reserveUsd: 3.815718579451949 }
  const pools = [{ address: 'one-sided', reserveUsd: 49925405.6966, tokenPriceUsd: 0.000273305609 }]
  const sale = exitForPortion(token)
  const comparison = comparePoolSales(token, sale, pools)
  assert.equal(comparison.oneSided, true)
  assert.equal(comparison.rows[0].usableReserveUsd, token.reserveUsd)
  assert.equal(comparison.rows[0].reserveUsd, 49925405.6966)
  // The single-pool row now agrees with the wallet estimate instead of showing $533K.
  assert.equal(comparison.rows[0].receivedUsd.toFixed(2), sale.received.toFixed(2))
  assert.equal(sale.received.toFixed(2), '1.90')
})

test('pools near the token-wide reserve keep their reported value', () => {
  // dogwifhat: the largest pool lists $3.83M while the token-wide reserve is $2.61M.
  const token = { amount: 100, rawAmount: '100', decimals: 0, priceUsd: 1, paperUsd: 100, hasMarket: true, reserveUsd: 2614953 }
  const pools = [{ address: 'deep', reserveUsd: 3828574 }, { address: 'unknown', reserveUsd: null }]
  const comparison = comparePoolSales(token, exitForPortion(token), pools)
  assert.equal(comparison.oneSided, false)
  assert.deepEqual(comparison.rows.map(row => row.usableReserveUsd), [undefined, undefined])
  // Without a token-wide reserve there is nothing to compare a pool with.
  const { reserveUsd, ...unknown } = token
  assert.equal(comparePoolSales({ ...unknown, quote: { receivedUsd: 90 } }, exitForPortion({ ...unknown, quote: { receivedUsd: 90 } }),
    [{ address: 'only', reserveUsd: 5000 }]).oneSided, false)
})

test('a transfer restriction or a missing price still allows viewing pool facts without sale estimates', () => {
  for (const token of [
    { ...sampleToken, nonTransferable: true },
    { ...sampleToken, hasMarket: false, paperUsd: null, priceUsd: null },
  ]) {
    const comparison = comparePoolSales(token, exitForPortion(token), samplePools)
    assert.equal(comparison.listedUsd, null)
    assert.deepEqual(comparison.rows, samplePools.map(pool => ({ ...pool, receivedUsd: null })))
  }
})

test('the live token handler supplies separate reserves for up to five pools even if token checks fail', async () => {
  const calls = []
  const reserves = ['160', '40', '0', null, 'invalid', '400']
  const pools = reserves.map((reserve, index) => ({ attributes: {
    address: 'pool-' + index, name: 'Pool ' + index, reserve_in_usd: reserve, volume_usd: { h24: '5000' },
  } }))
  Object.assign(globalThis, {
    defineEventHandler: handler => handler,
    getRouterParam: () => sampleToken.mint,
    getQuery: () => ({}),
    cgOnchain: async path => {
      calls.push(path)
      if (path.endsWith('/info')) throw new Error('Unknown token checks')
      return { data: pools }
    },
  })
  const { default: details } = await import('../server/api/token/[mint].get.ts')
  const data = await details({})
  assert.deepEqual(calls, ['/info', '/pools?page=1'].map(path => '/networks/solana/tokens/' + sampleToken.mint + path))
  assert.equal(data.safety, null)
  assert.equal(data.poolsAvailable, true)
  const sale = exitForPortion(sampleToken, 0.25)
  const comparison = comparePoolSales(sampleToken, sale, data.pools)
  assert.deepEqual(comparison.rows.map(r => r.reserveUsd), [160, 40, 0, null, null])
  assert.deepEqual(comparison.rows.map(r => r.receivedUsd?.toFixed(2) ?? null), ['18.99', '11.08', '0.00', null, null])
})
