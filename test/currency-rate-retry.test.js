import assert from 'node:assert/strict'
import test from 'node:test'
import { CURRENCIES, formatMoney } from '../utils/display.js'

globalThis.defineEventHandler = handler => handler
globalThis.getQuery = event => event
globalThis.createError = options => Object.assign(new Error(options.statusMessage), options)

const { default: readRates } = await import('../server/api/rates.get.ts')
const start = Date.UTC(2026, 0, 1)
const complete = Object.fromEntries(CURRENCIES.map(code => [code, code === 'krw' ? 800 : 0.8]))

async function setup(t, perMinute = 10) {
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const cg = await import('../server/utils/cg.ts?rates=' + encodeURIComponent(t.name))
  const calls = []
  const source = { prices: { usd: 0.8, eur: 0.64 } }
  Object.assign(globalThis, {
    useRuntimeConfig: () => ({ coingeckoRequestsPerMinute: perMinute }),
    cgCore: cg.cgCore, cgSource: cg.cgSource,
    $fetch: async url => {
      const path = new URL(url)
      assert.ok(path.pathname.endsWith('/simple/price'))
      assert.equal(path.searchParams.get('ids'), 'usd-coin')
      assert.deepEqual(path.searchParams.get('vs_currencies').split(','), CURRENCIES)
      calls.push(Date.now())
      return { 'usd-coin': source.prices }
    },
  })
  return { calls, source, read: () => readRates({}), retry: () => readRates({ retry: '1' }) }
}

test('a manual retry replaces a partial currency reply and concurrent retries share one request', async t => {
  const f = await setup(t)
  const partial = await f.read()
  assert.equal(formatMoney(19.94, 'eur', partial.rates), '€15.95')
  assert.equal(partial.rates.krw, undefined)
  f.source.prices = complete
  assert.deepEqual(await f.read(), partial)
  const [a, b] = await Promise.all([f.retry(), f.retry()])
  assert.deepEqual(a, b)
  assert.equal(formatMoney(19.94, 'krw', a.rates), '₩19,940')
  assert.deepEqual(await f.read(), a)
  assert.deepEqual(f.calls, [start, start])
})

test('a missing or zero USD reference cannot turn the other prices into exchange rates', async t => {
  const f = await setup(t)
  for (const usd of [null, 0]) {
    f.source.prices = { ...complete, usd }
    assert.deepEqual((await f.retry()).rates, { usd: 1 })
  }
  f.source.prices = complete
  assert.equal((await f.retry()).rates.krw, 1000)
  assert.equal(f.calls.length, 3)
})

test('a retry reuses a complete reply until its five-minute cache expires', async t => {
  const f = await setup(t)
  f.source.prices = complete
  const first = await f.read()
  f.source.prices = { ...complete, krw: 400 }
  t.mock.timers.tick(299999)
  assert.deepEqual(await f.retry(), first)
  t.mock.timers.tick(1)
  assert.equal((await f.retry()).rates.krw, 500)
  assert.deepEqual(f.calls, [start, start + 300000])
})

test('a retry respects the shared minute limit and keeps a previously usable reply available', async t => {
  const f = await setup(t, 1)
  const partial = await f.read()
  f.source.prices = complete
  t.mock.timers.tick(59999)
  await assert.rejects(f.retry(), { statusCode: 429 })
  assert.deepEqual(await f.read(), partial)
  assert.equal(f.calls.length, 1)
  t.mock.timers.tick(1)
  assert.equal((await f.retry()).rates.krw, 1000)
  assert.deepEqual(f.calls, [start, start + 60000])
})
