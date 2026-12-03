import assert from 'node:assert/strict'
import test from 'node:test'
import { createMarketClient } from '../server/lib/market-client.js'
import { USDC_MINT } from '../server/lib/balances.js'
import { summarize } from '../utils/exitmath.js'
import { walletCoverage } from '../utils/wallet-coverage.js'
import { languages, translate } from '../utils/messages.js'

globalThis.defineEventHandler = handler => handler
globalThis.getRouterParam = (event, key) => event[key]
globalThis.createError = options => Object.assign(new Error(options.statusMessage), options)
const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
const start = Date.parse('2026-01-01T10:00:00Z')
const stamp = ms => new Date(start + ms).toISOString()
const owner = '1'.repeat(32)
const [a, b] = ['2', '3'].map(end => '1'.repeat(31) + end)
const holding = mint => ({ mint, amount: 100, rawAmount: '100', decimals: 0 })
const estimate = result => summarize(result.tokens, 0.25).real.toFixed(2)

function limited(header) {
  return Object.assign(new Error('429'), { response: {
    status: 429, headers: new Headers(header ? { 'Retry-After': header } : {}),
  } })
}

async function setup(t, budget, { price, volume, beforePrices } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const cg = await import('../server/utils/cg.ts?retry=' + encodeURIComponent(t.name))
  const holdings = [holding(a)]
  const requests = []
  Object.assign(globalThis, {
    useRuntimeConfig: () => ({ coingeckoRequestsPerMinute: budget }),
    getHoldings: async () => ({ holdings, partial: false }),
    cgTokensMulti: cg.cgTokensMulti, cgCore: cg.cgCore, cgSource: cg.cgSource,
    $fetch: async url => {
      const path = new URL(url).pathname
      if (path.endsWith('/coins/markets')) {
        requests.push('volume')
        return volume()
      }
      assert.ok(path.includes('/tokens/multi/'))
      requests.push('price')
      const addresses = path.split('/').at(-1).split(',')
      if (beforePrices) await beforePrices(addresses)
      return { data: addresses.filter(mint => holdings.some(h => h.mint === mint)).map(address => ({
        attributes: { address, price_usd: '1', total_reserve_in_usd: '200', ...price?.(address) },
      })) }
    },
  })
  return { holdings, requests, check: () => wallet({ address: owner }) }
}

test('a wallet reports the actual rolling-window boundary and keeps its cached sale until then', async t => {
  const f = await setup(t, 1)
  assert.equal((await f.check()).marketRetryAt, undefined)
  t.mock.timers.tick(40000)
  f.holdings.push(holding(b))
  const partial = await f.check()
  assert.equal(partial.marketRetryAt, stamp(60000))
  assert.equal(partial.partial, true)
  assert.equal(estimate(partial), '19.94')
  t.mock.timers.tick(19999)
  assert.equal((await f.check()).marketRetryAt, stamp(60000))
  assert.deepEqual(f.requests, ['price'])
  t.mock.timers.tick(1)
  const recovered = await f.check()
  assert.equal(recovered.marketRetryAt, undefined)
  assert.equal(recovered.partial, false)
  assert.equal(estimate(recovered), '39.88')
  assert.deepEqual(f.requests, ['price', 'price'])
})

for (const [label, header, wait] of [
  ['seconds', '120', 120000], ['HTTP date', new Date(start + 180000).toUTCString(), 180000],
  ['missing header', null, 60000], ['unreadable header', 'unknown', 60000],
]) {
  test('missing global volume carries the retry time for ' + label, async t => {
    const f = await setup(t, 10, {
      price: () => ({ coingecko_coin_id: 'sample' }),
      volume: () => {
        if (Date.now() === start) throw limited(header)
        return [{ id: 'sample', total_volume: '4000' }]
      },
    })
    const first = await f.check()
    assert.equal(first.partial, false)
    assert.equal(first.volumePartial, true)
    assert.equal(first.marketRetryAt, stamp(wait))
    assert.equal(estimate(first), '19.94')
    t.mock.timers.tick(wait - 1)
    assert.equal((await f.check()).marketRetryAt, stamp(wait))
    assert.deepEqual(f.requests, ['price', 'volume'])
    t.mock.timers.tick(1)
    const recovered = await f.check()
    assert.equal(recovered.volumePartial, false)
    assert.equal(recovered.marketRetryAt, undefined)
    assert.equal(recovered.tokens[0].globalVolume24hUsd, 4000)
    assert.deepEqual(f.requests, ['price', 'volume', 'volume'])
  })
}

for (const blockHoldings of [true, false]) {
  test('a later conversion-only limit ' + (blockHoldings ? 'extends the wait on holding prices' : 'keeps a complete wallet clear'), async t => {
    const f = await setup(t, 10, {
      async beforePrices(addresses) {
        if (addresses.includes(USDC_MINT)) {
          assert.deepEqual(addresses, [USDC_MINT])
          await new Promise(resolve => setImmediate(resolve))
          throw limited('180')
        }
        if (blockHoldings) throw limited('60')
      },
    })
    f.holdings.splice(0, 1, ...[...'123456789ABCDEFGHJKLMNPQRSTUVW'].map(end => holding('F' + '1'.repeat(42) + end)))
    const checked = await f.check()
    assert.equal(checked.tokens.length, 30)
    assert.equal(checked.partial, blockHoldings)
    assert.equal(checked.marketRetryAt, blockHoldings ? stamp(180000) : undefined)
    assert.deepEqual(f.requests, ['price', 'price'])
  })
}

test('unlisted volume and a failed price without a timed limit give no retry time', async t => {
  const f = await setup(t, 10, {
    price: address => {
      if (address === b) throw Object.assign(new Error('unavailable'), { response: { status: 403 } })
      return { coingecko_coin_id: 'sample' }
    }, volume: () => [],
  })
  const unlisted = await f.check()
  assert.equal(unlisted.volumePartial, true)
  assert.equal(unlisted.marketRetryAt, undefined)
  f.holdings.push(holding(b))
  const failed = await f.check()
  assert.equal(failed.partial, true)
  assert.equal(failed.marketRetryAt, undefined)
})

test('a wait beyond the date range still blocks new requests and leaves the wallet readable', async t => {
  const f = await setup(t, 10, { beforePrices() { throw limited('10000000000000') } })
  for (let i = 0; i < 2; i++) {
    const result = await f.check()
    assert.equal(result.partial, true)
    assert.equal(result.tokens[0].amount, 100)
    assert.equal(result.marketRetryAt, undefined)
    t.mock.timers.tick(60000)
  }
  assert.deepEqual(f.requests, ['price'])
})

test('both readers of a shared price request receive the same retry time', async t => {
  const gate = Promise.withResolvers()
  const f = await setup(t, 10, {
    async beforePrices() {
      await gate.promise
      throw limited('120')
    },
  })
  const readers = [f.check(), f.check()]
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(500)
  gate.resolve()
  for (const result of await Promise.all(readers)) {
    assert.equal(result.partial, true)
    assert.equal(result.marketRetryAt, stamp(120500))
  }
  assert.deepEqual(f.requests, ['price'])
})

test('a full queue has no known retry time', async () => {
  const gate = Promise.withResolvers()
  const read = createMarketClient({ fetchJson: () => gate.promise, perMinute: 30 })
  const pending = Array.from({ length: 24 }, (_, i) => read(String(i), {}, 60000))
  try {
    await assert.rejects(read('overflow', {}, 60000), e => e.status === 429 && e.retryAt === undefined)
  } finally {
    gate.resolve({})
    await Promise.all(pending)
  }
})

test('the page shows the local retry time in each language, rounding up to a whole second', () => {
  const partial = { volumePartial: true }
  for (const [lang, { locale }] of Object.entries(languages)) {
    const oldNotes = walletCoverage(partial, lang).notes
    const time = new Date(start + 61000).toLocaleString(locale, { timeZoneName: 'shortOffset' })
    const note = translate(lang, 'marketRetry', { time, refresh: translate(lang, 'refresh') })
    assert.deepEqual(walletCoverage({ ...partial, marketRetryAt: stamp(60001) }, lang).notes, [...oldNotes, note])
    for (const missing of [null, 'invalid']) {
      assert.deepEqual(walletCoverage({ ...partial, marketRetryAt: missing }, lang).notes, oldNotes)
    }
    assert.deepEqual(walletCoverage({ marketRetryAt: stamp(60000) }, lang).notes, [])
  }
})
