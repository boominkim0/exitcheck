import assert from 'node:assert/strict'
import test from 'node:test'
import { summarize } from '../utils/exitmath.js'

globalThis.defineEventHandler = handler => handler
globalThis.getRouterParam = (event, key) => event[key]
globalThis.createError = options => Object.assign(new Error(options.statusMessage), options)
const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
const owner = '1'.repeat(32)
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

function holding(index) {
  const suffix = 1024 + index
  const mint = '1'.repeat(30) + alphabet[Math.floor(suffix / 58)] + alphabet[suffix % 58]
  return { mint, amount: 10, rawAmount: '1000', decimals: 2 }
}

// Lower-ranked holdings have alphabetically earlier IDs, so sorting before
// choosing a group would spend the first request on the wrong holdings.
const coinId = index => 'coin-' + String(999 - index).padStart(3, '0')
const volumeRow = id => ({ id, total_volume: '160' })
const idsFor = (first, count) => Array.from({ length: count }, (_, i) => coinId(first + i)).sort()

async function fixture(t, count, { respond = ids => ids.map(volumeRow), budget, readPrices = false } = {}) {
  const holdings = Array.from({ length: count }, (_, i) => holding(i))
  const market = new Map(holdings.map(({ mint }, i) => [mint, {
    coingecko_coin_id: coinId(i), price_usd: '1', total_reserve_in_usd: '20',
  }]))
  const calls = []
  const priceCalls = []
  const cg = await import('../server/utils/cg.ts?volumes=' + encodeURIComponent(t.name))
  Object.assign(globalThis, {
    getHoldings: async () => ({ holdings, partial: false }),
    cgTokensMulti: readPrices ? cg.cgTokensMulti : async () => ({ market, failed: new Set() }),
    cgCore: cg.cgCore, cgSource: cg.cgSource,
    useRuntimeConfig: () => ({ coingeckoRequestsPerMinute: budget }),
    $fetch: async input => {
      const url = new URL(input)
      if (readPrices && url.pathname.includes('/tokens/multi/')) {
        const mints = url.pathname.split('/').at(-1).split(',')
        priceCalls.push(mints)
        return { data: mints.filter(mint => market.has(mint)).map(address => ({
          attributes: { address, ...market.get(address) },
        })) }
      }
      assert.ok(url.pathname.endsWith('/coins/markets'))
      assert.equal(url.searchParams.get('vs_currency'), 'usd')
      assert.equal(url.searchParams.get('per_page'), '250')
      const ids = url.searchParams.get('ids').split(',')
      calls.push(ids)
      return respond(ids)
    },
  })
  return { holdings, market, calls, priceCalls, check: () => wallet({ address: owner }) }
}

for (const count of [0, 250, 251, 500, 501, 600]) {
  test(`all ${count} distinct eligible coin IDs fit into groups of up to 250`, async t => {
    const f = await fixture(t, count)
    const result = await f.check()
    const groups = []
    for (let i = 0; i < count; i += 250) groups.push(idsFor(i, Math.min(250, count - i)))
    assert.deepEqual(f.calls, groups)
    assert.deepEqual(result.volumeCoverage, { found: count, eligible: count })
    assert.equal(result.volumePartial, false)
    assert.ok(result.tokens.every(token => token.globalVolume24hUsd === 160))
    const sale = summarize(result.tokens)
    assert.equal(sale.byGrade.exchange.count, count)
    assert.ok(Math.abs(sale.real - 7.976 * count) < 1e-8)
  })
}

test('a busy server uses its volume budget for the largest holdings first, then fills the gaps on refresh', async t => {
  let now = 0
  t.mock.method(Date, 'now', () => now)
  const f = await fixture(t, 600, { budget: 2 })
  // The last holding in RPC order is the most valuable.
  Object.assign(f.holdings[599], { amount: 20, rawAmount: '2000' })
  const firstGroup = [...idsFor(0, 249), coinId(599)].sort()
  const secondGroup = idsFor(249, 250)
  const lastGroup = idsFor(499, 100)
  const first = await f.check()
  assert.deepEqual(f.calls, [firstGroup, secondGroup])
  assert.deepEqual(first.volumeCoverage, { found: 500, eligible: 600 })
  assert.equal(first.volumePartial, true)
  assert.equal(first.tokens[0].cgId, coinId(599))
  assert.equal(first.tokens[0].globalVolume24hUsd, 160)
  const sale = summarize(first.tokens)
  assert.deepEqual(sale.proceedsByMethod.map(row => [row.method, row.count]), [['methodPool', 100], ['methodExchange', 500]])
  now = 59999
  assert.deepEqual((await f.check()).volumeCoverage, first.volumeCoverage)
  assert.equal(f.calls.length, 2)
  now = 60000
  const refreshed = await f.check()
  assert.deepEqual(f.calls, [firstGroup, secondGroup, lastGroup])
  assert.deepEqual(refreshed.volumeCoverage, { found: 600, eligible: 600 })
  assert.equal(refreshed.volumePartial, false)
  assert.equal(summarize(refreshed.tokens).byGrade.exchange.count, 600)
})

test('a broken middle reply does not erase the other groups or accept their stray rows', async t => {
  let broken = true
  const f = await fixture(t, 501, { respond(ids) {
    if (broken && ids.includes(coinId(250))) return { data: [] }
    const rows = ids.map(volumeRow).reverse()
    if (!ids.includes(coinId(250))) rows.push({ id: coinId(250), total_volume: '99999' })
    return rows
  } })
  const first = await f.check()
  const groups = [idsFor(0, 250), idsFor(250, 250), idsFor(500, 1)]
  assert.deepEqual(f.calls, groups)
  assert.deepEqual(first.volumeCoverage, { found: 251, eligible: 501 })
  assert.equal(first.volumePartial, true)
  assert.equal(first.tokens[250].globalVolume24hUsd, null)
  assert.equal(first.tokens[500].globalVolume24hUsd, 160)
  assert.equal(summarize(first.tokens).real.toFixed(2), '3248.23')
  broken = false
  const recovered = await f.check()
  assert.deepEqual(f.calls, [...groups, groups[1]])
  assert.equal(recovered.volumePartial, false)
  assert.ok(recovered.tokens.every(token => token.globalVolume24hUsd === 160))
  assert.equal(summarize(recovered.tokens).real.toFixed(2), '3995.98')
})

test('shared IDs count once per request and once per eligible token in coverage', async t => {
  const f = await fixture(t, 257, { respond: ids => ids.filter(id => id !== coinId(3))
    .map(id => ({ id, total_volume: id === coinId(2) ? 0 : 160 })) })
  const changeMarket = (index, changes) => Object.assign(f.market.get(f.holdings[index].mint), changes)
  changeMarket(251, { coingecko_coin_id: coinId(0) })
  changeMarket(252, { coingecko_coin_id: coinId(3) })
  changeMarket(253, { price_usd: '0.099' })
  changeMarket(254, { coingecko_coin_id: null })
  f.holdings[255].nonTransferable = true
  changeMarket(256, { price_usd: '0.10' })
  const result = await f.check()
  assert.deepEqual(f.calls, [idsFor(0, 250), [coinId(256), coinId(250)]])
  assert.deepEqual(result.volumeCoverage, { found: 252, eligible: 254 })
  assert.equal(result.volumePartial, true)
  const byMint = new Map(result.tokens.map(token => [token.mint, token.globalVolume24hUsd]))
  const volume = index => byMint.get(f.holdings[index].mint)
  assert.deepEqual([0, 2, 3, 250, 251, 252, 253, 254, 255, 256].map(volume),
    [160, 0, null, 160, 160, null, null, null, null, 160])
})

test('prices and global volumes for 600 tokens share the default ten-request budget across refreshes', async t => {
  let now = 0
  t.mock.method(Date, 'now', () => now)
  const f = await fixture(t, 600, { readPrices: true })
  const first = await f.check()
  assert.deepEqual(first.volumeCoverage, { found: 0, eligible: 300 })
  assert.equal(first.tokens.filter(token => token.priceRequestFailed).length, 300)
  assert.deepEqual([f.priceCalls.length, f.calls.length], [10, 0])
  now = 60000
  const second = await f.check()
  assert.deepEqual(second.volumeCoverage, { found: 0, eligible: 600 })
  assert.equal(second.partial, false)
  assert.deepEqual([f.priceCalls.length, f.calls.length], [20, 0])
  now = 120000
  const complete = await f.check()
  assert.deepEqual(complete.volumeCoverage, { found: 600, eligible: 600 })
  assert.equal(complete.volumePartial, false)
  assert.equal(f.priceCalls.length, 21)
  assert.deepEqual(f.calls, [idsFor(0, 250), idsFor(250, 250), idsFor(500, 100)])
  assert.equal(summarize(complete.tokens).real.toFixed(2), '4785.60')
})
