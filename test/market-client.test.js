import test from 'node:test'
import assert from 'node:assert/strict'
import { createMarketClient } from '../server/lib/market-client.js'

function fixture(fetchJson, perMinute = 10) {
  let time = 0
  const calls = []
  const client = createMarketClient({ perMinute, now: () => time, pause: async ms => { time += ms },
    fetchJson: async url => { calls.push({ url, time }); return fetchJson(url) } })
  return { get: (url, ttl = 1000) => client(url, {}, ttl), calls, at(t) { time = t } }
}
function http(status, retryAfter) {
  return Object.assign(new Error(String(status)), { response: { status, headers: new Headers(retryAfter ? { 'Retry-After': retryAfter } : {}) } })
}

test('concurrent duplicates share one request and cache expiration triggers one refresh', async () => {
  const f = fixture(async url => url)
  assert.deepEqual(await Promise.all([f.get('p'), f.get('p')]), ['p', 'p'])
  f.at(999)
  await f.get('p')
  assert.equal(f.calls.length, 1)
  f.at(1000)
  await f.get('p')
  assert.equal(f.calls.length, 2)
})

test('a price receipt records the completed response time for both readers and later cache hits', async () => {
  let time = 10000
  let finish
  let requests = 0
  const read = createMarketClient({ includeReceivedAt: true, now: () => time, fetchJson: () => {
    requests++
    return new Promise(resolve => { finish = resolve })
  } })
  const first = read('price', {}, 1000)
  time = 10400
  const second = read('price', {}, 1000)
  time = 10700
  finish({ price: 2 })
  const expected = { data: { price: 2 }, receivedAt: 10700 }
  assert.deepEqual(await Promise.all([first, second]), [expected, expected])
  time = 11699
  assert.deepEqual(await read('price', {}, 1000), expected)
  assert.equal(requests, 1)
  time = 11700
  const next = read('price', {}, 1000)
  finish({ price: 3 })
  assert.deepEqual(await next, { data: { price: 3 }, receivedAt: 11700 })
  assert.equal(requests, 2)
})

test('the limit follows a rolling minute across routes, including exact expiry', async () => {
  const f = fixture(async () => 1, 2)
  f.at(57000)
  await f.get('wallet')
  f.at(59000)
  await f.get('rates')
  f.at(116999)
  await assert.rejects(f.get('details'), { status: 429 })
  f.at(117000)
  await f.get('details')
  await assert.rejects(f.get('next'), { status: 429 })
  assert.deepEqual(f.calls.map(c => c.time), [57000, 59000, 117000])
})

test('retries consume a slot, stop at the budget, and never retry ordinary client errors', async () => {
  const f = fixture(async () => { throw http(503) }, 2)
  await assert.rejects(f.get('pool'), /503/)
  assert.equal(f.calls.length, 2)
  await assert.rejects(f.get('pool'), { status: 429 })
  assert.equal(f.calls.length, 2)
  const one = fixture(async () => { throw http(503) }, 1)
  await assert.rejects(one.get('info'), { status: 429 })
  assert.equal(one.calls.length, 1)
  const bad = fixture(async () => { throw http(401) })
  await assert.rejects(bad.get('price'), /401/)
  assert.equal(bad.calls.length, 1)
})

test('a temporary network failure can recover and the success is cached', async () => {
  let first = true
  const f = fixture(async () => {
    if (first) { first = false; throw new Error('network') }
    return 23
  })
  assert.equal(await f.get('price'), 23)
  assert.equal(await f.get('price'), 23)
  assert.equal(f.calls.length, 2)
})

test('429 pauses every new route, preserves cache hits, and honors both Retry-After forms', async () => {
  for (const [header, until] of [['120', 120000], [new Date(180000).toUTCString(), 180000], ['bad', 60000]]) {
    const f = fixture(async url => { if (url === 'busy') throw http(429, header); return url })
    await f.get('cached', 300000)
    await assert.rejects(f.get('busy'), /429/)
    f.at(until - 1)
    assert.equal(await f.get('cached'), 'cached')
    await assert.rejects(f.get('other'), { status: 429 })
    assert.equal(f.calls.length, 2)
    f.at(until)
    assert.equal(await f.get('other'), 'other')
  }
})

test('404 is cached briefly and is not retried', async () => {
  const f = fixture(async () => { throw http(404) })
  assert.equal(await f.get('token', 60000), null)
  f.at(29999)
  assert.equal(await f.get('token', 60000), null)
  assert.equal(f.calls.length, 1)
  f.at(30000)
  await f.get('token', 60000)
  assert.equal(f.calls.length, 2)
})

test('parallel wallets cannot exceed two active requests or fill an unbounded queue', async () => {
  let active = 0
  let max = 0
  const f = fixture(async () => {
    max = Math.max(max, ++active)
    await new Promise(resolve => setImmediate(resolve))
    active--
    return true
  }, 100)
  const results = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => f.get(String(i))))
  assert.equal(max, 2)
  assert.equal(f.calls.length, 24)
  assert.equal(results.filter(r => r.status === 'rejected' && r.reason.status === 429).length, 16)
})
