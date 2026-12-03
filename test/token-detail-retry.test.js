import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTokenDetails } from '../utils/token-details.js'

const mint = '1'.repeat(31) + '2'
const base = '/networks/solana/tokens/' + mint
globalThis.defineEventHandler = handler => handler
globalThis.getRouterParam = () => mint
globalThis.getQuery = event => event.query ?? {}
globalThis.createError = options => Object.assign(new Error(options.statusMessage), options)
globalThis.useRuntimeConfig = () => ({ coingeckoRequestsPerMinute: 10 })
const { default: tokenDetails } = await import('../server/api/token/[mint].get.ts')

const checks = { data: { attributes: { mint_authority: 'no' } } }
const pool = { data: [{ attributes: { address: mint, name: 'Example pool', reserve_in_usd: '160' } }] }
for (const part of ['checks', 'pools']) {
  test('a request for ' + part + ' alone uses one market endpoint', async () => {
    const calls = []
    globalThis.cgOnchain = async path => {
      calls.push(path)
      return path.endsWith('/info') ? checks : pool
    }
    const result = await tokenDetails({ query: { part } })
    assert.deepEqual(calls, [base + (part === 'checks' ? '/info' : '/pools?page=1')])
    if (part === 'checks') assert.equal(result.safety.mintAuthority, 'no')
    else assert.equal(result.pools[0].reserveUsd, 160)
  })

  test('malformed ' + part + ' can be recovered before the normal cache expires', async t => {
    const cg = await import('../server/utils/cg.ts?case=' + part)
    globalThis.cgOnchain = cg.cgOnchain
    // Even after the pool cache expires, a checks-only retry leaves it alone.
    let now = 1000
    t.mock.method(Date, 'now', () => now)
    const calls = []
    let broken = true
    globalThis.$fetch = async url => {
      const endpoint = url.endsWith('/info') ? 'checks' : 'pools'
      calls.push(endpoint)
      if (broken && endpoint === part) return { data: { attributes: [] } }
      return endpoint === 'checks' ? checks : pool
    }
    const first = await tokenDetails({})
    assert.equal(first.safety !== null, part !== 'checks')
    assert.equal(first.poolsAvailable, part !== 'pools')
    now += part === 'checks' ? 61_000 : 1000
    broken = false
    const recovered = await tokenDetails({ query: { part } })
    assert.deepEqual(calls, ['checks', 'pools', part])
    if (part === 'checks') assert.equal(recovered.safety.mintAuthority, 'no')
    else assert.equal(recovered.pools[0].reserveUsd, 160)
  })
}

test('an unknown or repeated part is rejected before any market request', async () => {
  const calls = []
  globalThis.cgOnchain = async path => { calls.push(path) }
  for (const part of ['other', ['checks', 'pools']]) {
    await assert.rejects(tokenDetails({ query: { part } }), { statusCode: 400 })
  }
  assert.deepEqual(calls, [])
})

test('unreadable pool rows are retryable while an empty listing and real pool rows are usable', async t => {
  const cg = await import('../server/utils/cg.ts?case=pool-rows')
  globalThis.cgOnchain = cg.cgOnchain
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const unreadable = [null, { attributes: { address: ' ' } }]
  const replies = [unreadable, [], [...unreadable, ...pool.data]]
  globalThis.$fetch = async () => ({ data: replies.shift() })
  const read = () => tokenDetails({ query: { part: 'pools' } })
  assert.equal((await read()).poolsAvailable, false)
  const empty = await read()
  assert.equal(empty.poolsAvailable, true)
  assert.deepEqual(empty.pools, [])
  assert.deepEqual(await read(), empty)
  now += 60_000
  assert.deepEqual((await read()).pools.map(row => row.name), ['Example pool'])
  assert.equal(replies.length, 0)
})

test('a failed lookup can recover checks first and keep them through a failed pool retry', async () => {
  const entries = {}
  const path = '/api/token/' + mint
  const calls = []
  const replies = [
    null,
    { safety: checks.data.attributes, poolsAvailable: false, pools: [] },
    null,
    { safety: null, poolsAvailable: true, pools: [] },
  ]
  const fetchDetails = async (url, options) => {
    assert.equal(options.retry, 0)
    calls.push(url)
    const reply = replies.shift()
    if (!reply) throw new Error('Offline fixture failure')
    return reply
  }
  const load = () => loadTokenDetails(entries, mint, fetchDetails)
  await load()
  assert.equal(entries[mint].retryPart, 'both')
  await load()
  assert.equal(entries[mint].retryPart, 'pools')
  assert.equal(entries[mint].pools, null)
  await load()
  assert.equal(entries[mint].safety, checks.data.attributes)
  assert.equal(entries[mint].retryPart, 'pools')
  await load()
  assert.deepEqual(entries[mint].pools, [])
  assert.equal(entries[mint].safety, checks.data.attributes)
  assert.equal(entries[mint].retryPart, null)
  await load()
  assert.deepEqual(calls, [path, path, path + '?part=pools', path + '?part=pools'])
})

test('a reported empty pool list survives a pending retry and an older full-format reply', async () => {
  const entries = {}
  await loadTokenDetails(entries, mint, async () => ({ safety: null, poolsAvailable: true, pools: [] }))
  const calls = []
  const pending = Promise.withResolvers()
  const fetchDetails = url => { calls.push(url); return pending.promise }
  const read = loadTokenDetails(entries, mint, fetchDetails)
  await loadTokenDetails(entries, mint, fetchDetails)
  assert.deepEqual(calls, ['/api/token/' + mint + '?part=checks'])
  assert.equal(entries[mint].loading, true)
  assert.deepEqual(entries[mint].pools, [])
  pending.resolve({ safety: {}, poolsAvailable: false, pools: [] })
  await read
  assert.equal(entries[mint].retryPart, null)
  assert.deepEqual(entries[mint].pools, [])
  assert.deepEqual(entries[mint].safety, {})
})
