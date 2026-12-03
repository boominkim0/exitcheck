import assert from 'node:assert/strict'
import test from 'node:test'
import { WalletLookup } from '../utils/wallet-lookup.js'
import { summarize } from '../utils/exitmath.js'

const addressA = '1'.repeat(31) + '2'
const addressB = '1'.repeat(31) + '3'
const first = {
  address: addressA, fetchedAt: '2026-01-01T08:00:00Z',
  tokens: [{ mint: addressB, hasMarket: true, paperUsd: 100, reserveUsd: 200 }],
}

function setup() {
  const calls = []
  const lookup = new WalletLookup(address => {
    const { promise, resolve, reject } = Promise.withResolvers()
    calls.push({ address, resolve, reject })
    return promise
  })
  return { lookup, calls }
}

async function openFirst({ lookup, calls }) {
  const opened = lookup.check(addressA)
  calls[0].resolve(first)
  await opened
}

test('a failed refresh keeps the last wallet, check time and usable estimate', async () => {
  const state = setup()
  const { lookup, calls } = state
  await openFirst(state)
  const pending = lookup.check(addressA)
  assert.equal(lookup.loading, true)
  assert.equal(lookup.wallet, first)
  await lookup.check(addressA)
  assert.deepEqual(calls.map(call => call.address), [addressA, addressA])
  calls[1].reject(new Error('Offline'))
  await pending
  assert.equal(lookup.loading, false)
  assert.equal(lookup.error, 'walletError')
  assert.equal(lookup.wallet, first)
  assert.equal(summarize(lookup.wallet.tokens, 0.25).real, 19.94)
})

test('a rate limit keeps the result until a partial or empty success replaces it', async () => {
  const state = setup()
  const { lookup, calls } = state
  await openFirst(state)
  const limited = lookup.check(addressA)
  calls[1].reject({ response: { status: 429 } })
  await limited
  assert.equal(lookup.error, 'busyError')
  assert.equal(lookup.wallet, first)

  const partial = { address: addressA, fetchedAt: '2026-01-01T08:10:00Z', balancesPartial: true,
    tokens: [{ mint: addressA, hasMarket: true, paperUsd: 40, reserveUsd: 200 }] }
  const retry = lookup.check(addressA)
  assert.equal(lookup.error, '')
  calls[2].resolve(partial)
  await retry
  assert.equal(lookup.wallet, partial)
  assert.equal(summarize(lookup.wallet.tokens, 0.25).real.toFixed(2), '9.06')
  const empty = lookup.check(addressA)
  calls[3].resolve({ address: addressA, fetchedAt: '2026-01-01T08:20:00Z', tokens: [] })
  await empty
  assert.deepEqual(lookup.wallet.tokens, [])
  assert.equal(lookup.error, '')
  assert.equal(lookup.loading, false)
})

test('checking a different wallet drops the previous result even if the new lookup fails', async () => {
  const state = setup()
  const { lookup, calls } = state
  await openFirst(state)
  const pending = lookup.check(addressB)
  assert.equal(lookup.wallet, null)
  calls[1].reject({ statusCode: 429 })
  await pending
  assert.equal(lookup.wallet, null)
  assert.equal(lookup.error, 'busyError')
  assert.equal(lookup.loading, false)
})

test('an incomplete response or a result for a different address cannot replace a successful check', async () => {
  const state = setup()
  const { lookup, calls } = state
  await openFirst(state)
  const incomplete = [{ address: addressA, tokens: [] }, { address: addressA, fetchedAt: first.fetchedAt }]
  for (const response of [null, ...incomplete, { ...first, fetchedAt: 'unknown' }, { ...first, address: addressB }]) {
    const pending = lookup.check(addressA)
    calls.at(-1).resolve(response)
    await pending
    assert.equal(lookup.wallet, first)
    assert.equal(lookup.error, 'walletError')
    assert.equal(lookup.loading, false)
  }
})

for (const late of ['success', 'failure']) {
  test('a late refresh ' + late + ' cannot change the next lookup after leaving the result', async () => {
    const state = setup()
    const { lookup, calls } = state
    await openFirst(state)
    const old = lookup.check(addressA)
    lookup.reset()
    assert.equal(lookup.wallet, null)
    assert.equal(lookup.loading, false)
    const next = lookup.check(addressB)
    if (late === 'success') calls[1].resolve(first)
    else calls[1].reject(new Error('Offline'))
    await old
    assert.equal(lookup.wallet, null)
    assert.equal(lookup.error, '')
    assert.equal(lookup.loading, true)
    const other = { address: addressB, fetchedAt: '2026-01-01T09:00:00Z', tokens: [] }
    calls[2].resolve(other)
    await next
    assert.equal(lookup.wallet, other)
  })
}
