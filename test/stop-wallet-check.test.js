import assert from 'node:assert/strict'
import test from 'node:test'
import { WalletLookup } from '../utils/wallet-lookup.js'

const address = '1'.repeat(32)
const firstResult = { address, fetchedAt: '2026-01-01T10:00:00Z', tokens: [] }
const nextResult = { ...firstResult, fetchedAt: '2026-01-01T10:05:00Z' }

test('stopping a first check aborts the browser request and leaves the form ready to retry', async () => {
  let stopped = 0
  const lookup = new WalletLookup((_, signal) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => {
      stopped++
      reject(signal.reason)
    }, { once: true })
  }))
  const pending = lookup.check(address)
  lookup.reset()
  await pending
  assert.equal(stopped, 1)
  assert.equal(lookup.loading, false)
  assert.equal(lookup.error, '')
  assert.equal(lookup.wallet, null)
})

for (const outcome of ['success', 'error']) {
  test('a stopped refresh with a late ' + outcome + ' cannot finish a retry of the same wallet', async () => {
    const calls = []
    const lookup = new WalletLookup((_, signal) => {
      const request = Promise.withResolvers()
      calls.push({ ...request, signal })
      return request.promise
    })
    const first = lookup.check(address)
    calls[0].resolve(firstResult)
    await first

    const refresh = lookup.check(address)
    lookup.reset(lookup.wallet)
    assert.equal(lookup.wallet, firstResult)
    assert.equal(calls[1].signal.aborted, true)
    const retry = lookup.check(address)
    if (outcome === 'success') calls[1].resolve({ ...firstResult, tokens: [{}] })
    else calls[1].reject({ statusCode: 429 })
    await refresh
    assert.equal(lookup.wallet, firstResult)
    assert.equal(lookup.error, '')
    assert.equal(lookup.loading, true)
    assert.equal(calls[2].signal.aborted, false)

    calls[2].resolve(nextResult)
    await retry
    assert.equal(lookup.wallet, nextResult)
    assert.equal(lookup.loading, false)
  })
}

test('switching wallets aborts only the superseded request', async () => {
  const calls = []
  const lookup = new WalletLookup((_, signal) => {
    const request = Promise.withResolvers()
    calls.push({ ...request, signal })
    return request.promise
  })
  const old = lookup.check(address)
  const other = '1'.repeat(31) + '2'
  const current = lookup.check(other)
  assert.equal(calls[0].signal.aborted, true)
  calls[1].resolve({ ...nextResult, address: other })
  await current
  calls[0].resolve(firstResult)
  await old
  assert.equal(lookup.wallet.address, other)
  lookup.reset()
  assert.equal(calls[1].signal.aborted, false)
})
