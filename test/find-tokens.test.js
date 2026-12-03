import test from 'node:test'
import assert from 'node:assert/strict'
import { findTokens } from '../utils/find-tokens.js'

const mintA = 'So11111111111111111111111111111111111111112'
const mintB = 'So11111111111111111111111111111111111111113'
const rows = [
  { mint: mintA, name: 'Copper Coin', symbol: 'PAIR', paperUsd: 20 },
  { mint: mintB, name: 'Café Coin', symbol: 'PAIR', paperUsd: null },
]

test('symbol and name searches keep every match in wallet order, including unpriced tokens', () => {
  assert.deepEqual(findTokens(rows, '  pAiR  '), rows)
  assert.deepEqual(findTokens(rows, 'OPPER'), [rows[0]])
  assert.deepEqual(findTokens(rows, 'CAFÉ'.normalize('NFD')), [rows[1]])
  assert.deepEqual(findTokens(rows, '.*'), [])
  assert.deepEqual(findTokens(rows, '   '), rows)
  assert.deepEqual(findTokens([], 'pair'), [])
})

test('a full mint identifies its own row even when a different token uses that address as its name', () => {
  const lookalike = { ...rows[0], name: mintB, symbol: mintB }
  const samePrefix = [lookalike, rows[1]]
  assert.deepEqual(findTokens(samePrefix, '  ' + mintB + ' '), [rows[1]])
  assert.deepEqual(findTokens(rows, mintB.toLowerCase()), [])
  assert.deepEqual(findTokens(rows, mintB.slice(0, 12)), [])
})

test('a search reaches the last small holding in a scan of 600 tokens', () => {
  const tokens = Array.from({ length: 600 }, (_, i) =>
    ({ name: 'Token ' + i, symbol: i === 599 ? 'LAST' : 'COIN', paperUsd: 0.01 }))
  assert.deepEqual(findTokens(tokens, 'last'), [tokens[599]])
  assert.deepEqual(findTokens(tokens, 'token'), tokens)
  assert.equal(tokens.length, 600)
})

test('a holding without text metadata can still be found by its full mint', () => {
  const missing = { mint: mintB, symbol: '?', name: null }
  assert.deepEqual(findTokens([missing, rows[0]], 'Copper'), [rows[0]])
  assert.deepEqual(findTokens([missing, rows[0]], mintB), [missing])
})
