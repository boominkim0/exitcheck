import assert from 'node:assert/strict'
import test from 'node:test'
import { USDC_MINT } from '../server/lib/balances.js'
import { summarize } from '../utils/exitmath.js'

// Node runs this file in its own process. Supply the globals Nuxt would set.
globalThis.defineEventHandler = handler => handler
globalThis.getRouterParam = (event, key) => event[key]
globalThis.createError = options => Object.assign(new Error(options.statusMessage), options)
globalThis.useRuntimeConfig = () => ({ coingeckoRequestsPerMinute: 10 })
const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
const owner = '1'.repeat(32)
const mints = Array.from('23456789ABCDEFGHJKLMNPQRSTUVWXY', char => '1'.repeat(31) + char)
const batches = [mints.slice(0, 30), [...mints.slice(30), USDC_MINT]]

function price(address) {
  return { attributes: { address, price_usd: '2', total_reserve_in_usd: '20' } }
}

async function fixture(t, respond) {
  // A fresh server module gives each test its own rate limit and price cache.
  const cg = await import('../server/utils/cg.ts?case=' + encodeURIComponent(t.name))
  const holdings = mints.map(mint => ({ mint, amount: 5, rawAmount: '5000000', native: false }))
  Object.assign(globalThis, {
    cgTokensMulti: cg.cgTokensMulti, cgSource: cg.cgSource,
    getHoldings: async () => ({ holdings: holdings.toReversed(), partial: false, missingBalanceSources: [], skippedAccounts: false }),
  })
  const calls = []
  globalThis.$fetch = async url => {
    const prefix = '/networks/solana/tokens/multi/'
    const path = new URL(url).pathname
    assert.ok(path.includes(prefix))
    const addresses = path.split(prefix)[1].split(',')
    calls.push(addresses)
    return respond(addresses)
  }
  return { check: () => wallet({ address: owner }), calls }
}

function checkTotals(result, included) {
  for (const [portion, listedPerToken, salePerToken] of [[1, 10, 4.985], [0.25, 2.5, 1.994]]) {
    const total = summarize(result.tokens, portion)
    assert.equal(total.byGrade.nomarket.count, mints.length - included)
    assert.equal(total.paper, listedPerToken * included)
    assert.ok(Math.abs(total.real - salePerToken * included) < 1e-8)
  }
}

for (const failedIndex of [0, 1]) {
  test(`wallet keeps the other CoinGecko batch when batch ${failedIndex + 1} is rate limited`, async t => {
    const failed = batches[failedIndex]
    let now = 0
    t.mock.method(Date, 'now', () => now)
    const f = await fixture(t, addresses => {
      if (now >= 60000) return { data: addresses.map(price) }
      if (addresses.includes(failed[0])) throw Object.assign(new Error('Busy'), { response: { status: 429 } })
      // An unrelated row in a successful response must not price a failed mint.
      return { data: [...addresses, failed[0]].map(price).reverse() }
    })
    const result = await f.check()
    assert.deepEqual(f.calls, batches)
    assert.equal(result.partial, true)
    assert.equal(result.holdingsCount, mints.length)
    assert.deepEqual(result.tokens.map(row => row.mint).sort(), mints)
    for (const row of result.tokens) {
      assert.equal(row.priceRequestFailed, failed.includes(row.mint))
      assert.equal(row.priceUsd, failed.includes(row.mint) ? null : 2)
    }
    const included = failedIndex === 0 ? 1 : 30
    checkTotals(result, included)
    now = 59999
    const waiting = await f.check()
    assert.equal(waiting.partial, true)
    checkTotals(waiting, included)
    assert.deepEqual(f.calls, batches)
    now = 60000
    const recovered = await f.check()
    assert.equal(recovered.partial, false)
    assert.deepEqual(f.calls, [...batches, failed])
    checkTotals(recovered, 31)
  })
}

for (const [label, badReply] of [['a missing price list', { data: {} }], ['an empty body', null]]) {
  test(`refresh recovers a batch with ${label} and reuses the successful batch`, async t => {
    let broken = true
    const f = await fixture(t, addresses => {
      if (broken && addresses.includes(USDC_MINT)) return badReply
      return { data: addresses.map(price) }
    })
    const first = await f.check()
    assert.equal(first.partial, true)
    assert.deepEqual(first.tokens.filter(row => row.priceRequestFailed).map(row => row.mint), [mints.at(-1)])
    checkTotals(first, 30)
    broken = false
    const refreshed = await f.check()
    assert.equal(refreshed.partial, false)
    assert.ok(refreshed.tokens.every(row => !row.priceRequestFailed))
    assert.deepEqual(f.calls, [...batches, batches[1]])
    checkTotals(refreshed, 31)
  })
}

test('an omitted mint and an empty price list are valid replies', async t => {
  const f = await fixture(t, addresses => ({
    data: addresses.includes(USDC_MINT) ? [] : addresses.slice(1).map(price),
  }))
  for (let read = 0; read < 2; read++) {
    const result = await f.check()
    assert.equal(result.partial, false)
    assert.ok(result.tokens.every(row => !row.priceRequestFailed))
    assert.deepEqual(result.tokens.filter(row => row.priceUsd === null).map(row => row.mint).sort(), [mints[0], mints.at(-1)])
    checkTotals(result, 29)
  }
  assert.deepEqual(f.calls, batches)
})

test('a missing price endpoint keeps its short 404 cache', async t => {
  let now = 0
  t.mock.method(Date, 'now', () => now)
  const f = await fixture(t, addresses => {
    if (now === 0 && addresses.includes(USDC_MINT)) {
      throw Object.assign(new Error('Not found'), { response: { status: 404 } })
    }
    return { data: addresses.map(price) }
  })
  assert.equal((await f.check()).partial, true)
  now = 29999
  assert.equal((await f.check()).partial, true)
  assert.deepEqual(f.calls, batches)
  now = 30000
  assert.equal((await f.check()).partial, false)
  assert.deepEqual(f.calls, [...batches, batches[1]])
})

test('two failed price requests keep the balances and exclude every holding', async t => {
  const f = await fixture(t, () => { throw Object.assign(new Error('Busy'), { response: { status: 429 } }) })
  const result = await f.check()
  assert.equal(result.partial, true)
  assert.deepEqual(f.calls, batches)
  assert.deepEqual(result.tokens.map(row => row.mint).sort(), mints)
  assert.ok(result.tokens.every(row => row.amount === 5 && row.priceUsd === null && row.priceRequestFailed))
  checkTotals(result, 0)
})

test('wallet refresh keeps the original price time for each batch until that batch expires', async t => {
  const start = Date.parse('2026-01-01T10:00:00Z')
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const at = minutes => new Date(start + minutes * 60000).toISOString()
  let priceUsd = 2
  const f = await fixture(t, addresses => {
    if (priceUsd === 2 && addresses.includes(USDC_MINT)) {
      throw Object.assign(new Error('Busy'), { response: { status: 429 } })
    }
    return { data: addresses.map(address => ({ attributes: {
      ...price(address).attributes, price_usd: String(priceUsd),
    } })) }
  })
  function checkBatch(result, batch, usd, stamp) {
    const rows = result.tokens.filter(row => batch.includes(row.mint))
    assert.equal(rows.length, batch.filter(mint => mint !== USDC_MINT).length)
    for (const row of rows) {
      assert.equal(row.priceUsd, usd)
      assert.equal(row.priceReceivedAt, stamp)
    }
  }
  const first = await f.check()
  assert.equal(first.fetchedAt, at(0))
  checkBatch(first, batches[0], 2, at(0))
  checkBatch(first, batches[1], null, undefined)

  t.mock.timers.tick(180000)
  priceUsd = 3
  const recovered = await f.check()
  assert.equal(recovered.fetchedAt, at(3))
  checkBatch(recovered, batches[0], 2, at(0))
  checkBatch(recovered, batches[1], 3, at(3))
  assert.deepEqual(f.calls, [...batches, batches[1]])

  t.mock.timers.tick(120000)
  priceUsd = 4
  const refreshed = await f.check()
  assert.equal(refreshed.fetchedAt, at(5))
  checkBatch(refreshed, batches[0], 4, at(5))
  checkBatch(refreshed, batches[1], 3, at(3))
  assert.deepEqual(f.calls, [...batches, batches[1], batches[0]])
})

test('a successful batch gives a receipt only to holdings with a reported numeric price', async t => {
  const f = await fixture(t, addresses => ({ data: addresses.slice(1).map(address => ({
    attributes: { address, price_usd: address === mints[1] ? '0' : 'unknown' },
  })) }))
  const result = await f.check()
  const zero = result.tokens.find(row => row.mint === mints[1])
  assert.equal(zero.priceUsd, 0)
  assert.ok(Number.isFinite(Date.parse(zero.priceReceivedAt)))
  assert.ok(result.tokens.filter(row => row !== zero).every(row => row.priceUsd === null && !row.priceReceivedAt))
  assert.equal(result.partial, false)
})
