import assert from 'node:assert/strict'
import test from 'node:test'
import { USDC_MINT } from '../server/lib/balances.js'
import { summarize } from '../utils/exitmath.js'

globalThis.defineEventHandler = handler => handler
globalThis.getRouterParam = (event, key) => event[key]
globalThis.createError = options => Object.assign(new Error(options.statusMessage), options)
const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
const [a, b, c, d, owner1, owner2] = [...'234567'].map(end => '1'.repeat(31) + end)
const start = Date.parse('2026-01-01T10:00:00Z')
const stamp = ms => new Date(start + ms).toISOString()
const reply = (mints, price = 1) => ({ data: mints.map(address => ({
  attributes: { address, price_usd: String(price), total_reserve_in_usd: '200' },
})) })

async function setup(t, { budget = 10, respond = reply } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const cg = await import('../server/utils/cg.ts?overlap=' + encodeURIComponent(t.name))
  const calls = []
  const balances = new Map()
  Object.assign(globalThis, {
    useRuntimeConfig: () => ({ coingeckoRequestsPerMinute: budget }),
    cgTokensMulti: cg.cgTokensMulti, cgSource: cg.cgSource,
    getHoldings: async owner => ({ holdings: balances.get(owner), partial: false }),
    $fetch: async url => {
      const mints = new URL(url).pathname.split('/').at(-1).split(',')
      calls.push(mints)
      return respond(mints)
    },
  })
  return { calls, prices: cg.cgTokensMulti, check(owner, holdings) {
    balances.set(owner, holdings.map(([mint, amount]) => ({ mint, amount, rawAmount: String(amount), decimals: 0 })))
    return wallet({ address: owner })
  } }
}

test('a second wallet keeps the shared price during a rate limit and applies its own balance', async t => {
  const f = await setup(t, { budget: 1 })
  const first = await f.check(owner1, [[a, 1], [b, 2]])
  assert.equal(first.tokens.find(token => token.mint === b).paperUsd, 2)
  t.mock.timers.tick(1000)
  const second = await f.check(owner2, [[b, 10], [c, 5]])
  const shared = second.tokens.find(token => token.mint === b)
  assert.equal(shared.priceReceivedAt, stamp(0))
  assert.equal(shared.paperUsd, 10)
  assert.equal(shared.priceRequestFailed, false)
  assert.equal(second.partial, true)
  assert.equal(second.tokens.find(token => token.mint === c).priceRequestFailed, true)
  assert.equal(summarize(second.tokens).real.toFixed(2), '9.06')
  assert.deepEqual(f.calls, [[a, b, USDC_MINT]])

  t.mock.timers.tick(59000)
  const recovered = await f.check(owner2, [[b, 10], [c, 5]])
  assert.deepEqual(f.calls, [[a, b, USDC_MINT], [c]])
  assert.equal(recovered.partial, false)
  assert.equal(summarize(recovered.tokens).real.toFixed(2), '13.81')
  assert.deepEqual(recovered.tokens.map(token => token.priceReceivedAt), [stamp(0), stamp(60000)])
})

test('both wallets receive the shared price when the first request finishes last', async t => {
  const delayed = Promise.withResolvers()
  const f = await setup(t, { respond: mints => mints.includes(a) ? delayed.promise : reply(mints, 2) })
  const first = f.prices('solana', [a, b])
  const second = f.prices('solana', [b, c])
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(1200)
  delayed.resolve(reply([a, b], 3))
  const [left, right] = await Promise.all([first, second])
  assert.deepEqual(f.calls, [[a, b], [c]])
  assert.deepEqual([...left.market.keys()].sort(), [a, b])
  assert.deepEqual([...right.market.keys()].sort(), [b, c])
  assert.deepEqual(left.market.get(b), right.market.get(b))
  assert.equal(right.market.get(b).priceReceivedAt, stamp(1200))
  assert.equal(right.market.get(c).priceReceivedAt, stamp(0))
})

test('overlapping requests share an unfinished price and keep unrelated failures separate', async t => {
  const firstReply = Promise.withResolvers()
  const f = await setup(t, { respond: mints => mints.includes(a) ? firstReply.promise : reply(mints) })
  const first = f.prices('solana', [a, b])
  const second = f.prices('solana', [b, c, c])
  assert.deepEqual(f.calls, [[a, b], [c]])
  firstReply.resolve({ data: {} })
  const [left, right] = await Promise.all([first, second])
  assert.deepEqual([...left.failed].sort(), [a, b])
  assert.deepEqual([...right.failed], [b])
  assert.deepEqual([...right.market.keys()], [c])
  const retry = await f.prices('solana', [c, b])
  assert.deepEqual(f.calls, [[a, b], [c], [b]])
  assert.equal(retry.failed.size, 0)
})

test('overlap keeps separate expiry times and a cache hit never extends a price', async t => {
  let price = 1
  const f = await setup(t, { respond: mints => reply(mints, price) })
  await f.prices('solana', [a, b])
  t.mock.timers.tick(180000)
  price = 2
  await f.prices('solana', [b, c])
  t.mock.timers.tick(119999)
  const before = await f.prices('solana', [b, c])
  assert.equal(before.market.get(b).price_usd, '1')
  t.mock.timers.tick(1)
  price = 3
  const refreshed = await f.prices('solana', [b, c])
  assert.deepEqual(f.calls, [[a, b], [c], [b]])
  assert.equal(refreshed.market.get(b).priceReceivedAt, stamp(300000))
  assert.equal(refreshed.market.get(b).price_usd, '3')
  assert.equal(refreshed.market.get(c).priceReceivedAt, stamp(180000))
  assert.equal(refreshed.market.get(c).price_usd, '2')
})

test('30 new mints mixed among 60 cached ones need just one more price request', async t => {
  const f = await setup(t, { budget: 3 })
  const digits = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const all = Array.from({ length: 90 }, (_, index) =>
    '1'.repeat(30) + digits[10 + Math.floor(index / 58)] + digits[index % 58])
  const existing = all.filter((_, index) => index % 3 !== 0)
  const added = all.filter((_, index) => index % 3 === 0)
  await f.prices('solana', existing)
  const result = await f.prices('solana', all.toReversed())
  assert.deepEqual(f.calls, [existing.slice(0, 30), existing.slice(30), added])
  assert.deepEqual([...result.market.keys()].sort(), all)
  assert.equal(result.failed.size, 0)
})

test('omissions and zero prices remain distinct and a stray mint never enters the cache', async t => {
  const f = await setup(t, { respond: mints => mints.includes(a) ? reply([b, d], 0) : reply(mints, 2) })
  await f.prices('solana', [a, b])
  const result = await f.prices('solana', [a, b, d])
  assert.deepEqual(f.calls, [[a, b], [d]])
  assert.equal(result.market.has(a), false)
  assert.equal(result.market.get(b).price_usd, '0')
  assert.equal(result.market.get(d).price_usd, '2')
  assert.equal(result.failed.size, 0)
  t.mock.timers.tick(300000)
  await f.prices('solana', [a])
  assert.deepEqual(f.calls.at(-1), [a])
})

test('a price saved or pending on one network cannot price the same address on another', async t => {
  const firstReply = Promise.withResolvers()
  let count = 0
  const f = await setup(t, { respond: mints => ++count === 1 ? firstReply.promise : reply(mints, 2) })
  const first = f.prices('solana', [a])
  const second = await f.prices('other-network', [a])
  firstReply.resolve(reply([a], 1))
  assert.equal((await first).market.get(a).price_usd, '1')
  assert.equal(second.market.get(a).price_usd, '2')
  assert.equal((await f.prices('other-network', [a])).market.get(a).price_usd, '2')
  assert.deepEqual(f.calls, [[a], [a]])
})
