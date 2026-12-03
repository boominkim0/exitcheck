import test from 'node:test'
import assert from 'node:assert/strict'
import { collectBalances, WSOL_MINT, USDC_MINT } from '../server/lib/balances.js'

function account(mint, amount, decimals, state = 'initialized') {
  return { account: { data: { parsed: { info: { mint, state, tokenAmount: { amount, decimals } } } } } }
}

test('merges native and wrapped SOL without rounding raw quote amounts', () => {
  const { holdings, skipped } = collectBalances('9007199254740993', [account(WSOL_MINT, '1', 9), account(WSOL_MINT, '2', 9)])
  assert.equal(holdings.length, 1)
  assert.equal(holdings[0].rawAmount, '9007199254740996')
  assert.equal(holdings[0].native, true)
  assert.equal(skipped, false)
})

test('small balances retain all decimals and duplicates combine before NFT filtering', () => {
  const { holdings } = collectBalances(null, [account(WSOL_MINT, '1', 9), account(USDC_MINT, '1', 0), account(USDC_MINT, '1', 0)])
  assert.equal(holdings[0].amount, 1e-9)
  assert.equal(holdings[1].amount, 2)
})

test('empty, likely NFT, frozen and unreadable holdings', () => {
  assert.deepEqual(collectBalances('0', []), { holdings: [], skipped: false })
  assert.deepEqual(collectBalances(null, [account(USDC_MINT, '1', 0)]), { holdings: [], skipped: false })
  const result = collectBalances('12', [null, account(USDC_MINT, '50', 6, 'frozen'), account(WSOL_MINT, '1', 6)])
  assert.equal(result.skipped, true)
  assert.equal(result.holdings[0].rawAmount, '12')
})
