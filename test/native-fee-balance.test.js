import assert from 'node:assert/strict'
import test from 'node:test'
import { WSOL_MINT, USDC_MINT } from '../server/lib/balances.js'
import { getHoldings } from '../server/utils/solana.ts'
import { formatNativeFeeNote } from '../utils/display.js'
import { summarize } from '../utils/exitmath.js'
import { languages, translate } from '../utils/messages.js'

const owner = '1'.repeat(32)
const wrapped = { account: { data: { parsed: { info: {
  state: 'initialized', mint: WSOL_MINT, tokenAmount: { amount: '1000000000', decimals: 9 },
} } } } }

// Pass raw RPC text through the real reader so a rounded JavaScript number
// cannot make an exact balance test pass by accident.
async function checkWallet(nativeLamports, standardAccounts = [wrapped]) {
  const calls = []
  Object.assign(globalThis, {
    defineEventHandler: handler => handler,
    getRouterParam: (event, key) => event[key],
    useRuntimeConfig: () => ({ solanaRpcUrl: 'local-rpc' }),
    getHoldings,
    cgSource: () => 'Example',
    cgTokensMulti: async () => ({ failed: new Set(), market: new Map([
      [WSOL_MINT, { price_usd: '100', total_reserve_in_usd: '200', symbol: 'WSOL' }],
      [USDC_MINT, { price_usd: '1' }],
    ]) }),
    jupiterSellQuote: async () => null,
    cgCore: async () => [],
    $fetch: async (url, { body }) => {
      assert.equal(url, 'local-rpc')
      calls.push(body.method)
      if (body.method === 'getAccountInfo') {
        if (nativeLamports === null) return '{"error":{"code":429}}'
        return '{"result":{"value":{"owner":"' + owner + '","lamports":' + nativeLamports + '}}}'
      }
      const isStandard = body.params[1].programId === 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
      return JSON.stringify({ result: { value: isStandard ? standardAccounts : [] } })
    },
  })
  const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
  const result = await wallet({ address: owner })
  assert.deepEqual(calls, ['getAccountInfo', 'getTokenAccountsByOwner', 'getTokenAccountsByOwner'])
  assert.equal(result.tokens.length, 1)
  return result
}

test('wrapped SOL has a sale estimate even when the wallet has zero or unknown native SOL', async () => {
  for (const raw of ['0', null]) {
    const result = await checkWallet(raw)
    assert.equal(result.nativeLamports, raw)
    assert.deepEqual(result.missingBalanceSources, raw === null ? ['nativeSol'] : [])
    assert.equal(result.tokens[0].rawAmount, '1000000000')
    assert.equal(summarize(result.tokens).real.toFixed(2), '49.85')
    assert.equal(summarize(result.tokens, 0.25).real.toFixed(2), '19.94')
  }
})

test('the API keeps the exact native balance alongside the combined SOL sale amount', async () => {
  for (const raw of ['1', '9007199254740993']) {
    const result = await checkWallet(raw)
    assert.equal(result.nativeLamports, raw)
    assert.equal(result.tokens[0].rawAmount, String(BigInt(raw) + 1000000000n))
  }
})

test('one native SOL and one wrapped SOL give equal sale totals and different fee balances', async () => {
  const nativeOnly = await checkWallet('1000000000', [])
  const wrappedOnly = await checkWallet('0')
  assert.equal(nativeOnly.nativeLamports, '1000000000')
  assert.equal(wrappedOnly.nativeLamports, '0')
  assert.equal(nativeOnly.tokens[0].rawAmount, wrappedOnly.tokens[0].rawAmount)
  for (const [portion, expected] of [[0.25, '19.94'], [0.5, '33.23'], [0.75, '42.73'], [1, '49.85']]) {
    assert.equal(summarize(nativeOnly.tokens, portion).real.toFixed(2), expected)
    assert.equal(summarize(wrappedOnly.tokens, portion).real.toFixed(2), expected)
  }
})

test('fee notes show every lamport in the chosen language and never turn a missing balance into zero', () => {
  for (const [code, { locale }] of Object.entries(languages)) {
    for (const [raw, whole, fraction] of [['1', 0, '000000001'], ['9007199254740993', 9007199, '254740993']]) {
      const numbers = new Intl.NumberFormat(locale)
      const point = numbers.formatToParts(0.1).find(part => part.type === 'decimal').value
      const amount = numbers.format(whole) + point + fraction
      assert.equal(formatNativeFeeNote(raw, code), translate(code, 'nativeFeesPositive', { amount }))
    }
    assert.equal(formatNativeFeeNote('0', code), translate(code, 'nativeFeesZero'))
    for (const missing of [null, undefined, '', 'NaN', '-1', 0]) {
      assert.equal(formatNativeFeeNote(missing, code), translate(code, 'nativeFeesUnknown'))
    }
  }
})
