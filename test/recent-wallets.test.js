import test from 'node:test'
import assert from 'node:assert/strict'
import { parseRecent, withRecent, shortAddress } from '../utils/recent-wallets.js'

const wallets = Array.from({ length: 6 }, (_, i) => '1'.repeat(31) + String(i + 2))

test('history round-trips full public addresses, newest first, with a limit of five', () => {
  let list = wallets.reduce(withRecent, [])
  assert.deepEqual(list, wallets.slice(1).reverse())
  list = withRecent(list, wallets[1])
  assert.deepEqual(parseRecent(JSON.stringify(list)), [wallets[1], ...wallets.slice(2).reverse()])
  assert.deepEqual(withRecent(list, 'bad'), list)
  assert.equal(shortAddress(wallets[1]), '1111…1113')
})

test('history ignores corrupt storage, duplicates and invalid addresses', () => {
  for (const stored of [null, '{', 'false', '{}']) assert.deepEqual(parseRecent(stored), [])
  assert.deepEqual(parseRecent(JSON.stringify([0, wallets[0], wallets[0], null, ...wallets.slice(1)])), wallets.slice(0, 5))
})
