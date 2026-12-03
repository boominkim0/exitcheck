import assert from 'node:assert/strict'
import test from 'node:test'
import { getHoldings } from '../server/utils/solana.ts'
import { USDC_MINT, WSOL_MINT } from '../server/lib/balances.js'
import { compareSaleSizes } from '../utils/exitmath.js'
import { languages, translate } from '../utils/messages.js'
import { walletCoverage } from '../utils/wallet-coverage.js'
import { walletCsv } from '../utils/wallet-csv.js'

const address = '1'.repeat(31) + '2'
const systemProgram = '1'.repeat(32)
const stakeProgram = 'Stake11111111111111111111111111111111111111'
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const token2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const wrapped = { account: { data: { parsed: { info: {
  mint: WSOL_MINT, state: 'initialized', tokenAmount: { decimals: 9, amount: '1000000000' },
} } } } }

globalThis.defineEventHandler = handler => handler
globalThis.getRouterParam = (event, key) => event[key]
globalThis.useRuntimeConfig = () => ({ solanaRpcUrl: 'local-rpc' })
globalThis.getHoldings = getHoldings
globalThis.cgSource = () => 'Local example'
globalThis.cgCore = async () => [{ id: 'solana', total_volume: 0 }]
const { default: wallet } = await import('../server/api/wallet/[address].get.ts')

// Emit the RPC integer as text so tests also exercise values above the JS safe integer limit.
function header(owner, lamports) {
  return '{"result":{"value":{"lamports":' + lamports + ',"data":["","base64"],"owner":"' + owner + '"}}}'
}

async function check(response, { standard = [], newer = [] } = {}) {
  const rpc = [], prices = [], quotes = []
  globalThis.$fetch = async (url, { body }) => {
    assert.equal(url, 'local-rpc')
    rpc.push([body.method, body.params])
    if (body.method === 'getAccountInfo') return response
    assert.equal(body.method, 'getTokenAccountsByOwner')
    const rows = body.params[1].programId === tokenProgram ? standard : newer
    return rows === null ? '{"error":{"code":429}}' : JSON.stringify({ result: { value: rows } })
  }
  globalThis.cgTokensMulti = async (_, mints) => {
    prices.push(...mints)
    const market = new Map(mints.map(mint => [mint, { symbol: 'WSOL',
      price_usd: mint === USDC_MINT ? '1' : '100', total_reserve_in_usd: '200' }]))
    return { market, failed: new Set() }
  }
  globalThis.jupiterSellQuote = async (mint, raw) => { quotes.push([mint, raw]); return null }
  const result = JSON.parse(JSON.stringify(await wallet({ address })))
  return { result, rpc, prices, quotes }
}

test('a stake account holding only 2 SOL has no sale at any size and requests no prices or quotes', async () => {
  const { result, rpc, prices, quotes } = await check(header(stakeProgram, '2000000000'))
  assert.deepEqual(rpc, [
    ['getAccountInfo', [address, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]],
    ...[tokenProgram, token2022].map(programId =>
      ['getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed' }]]),
  ])
  assert.equal(result.stakeAccountLamports, '2000000000')
  assert.equal(result.nativeLamports, null)
  assert.deepEqual(result.tokens, [])
  assert.equal(result.holdingsCount, 0)
  assert.deepEqual(compareSaleSizes(result.tokens).map(s => s.included), [0, 0, 0, 0])
  assert.deepEqual(prices, [])
  assert.deepEqual(quotes, [])
  assert.deepEqual(result.missingBalanceSources, [])
  assert.equal(result.balancesPartial, false)
})

test('only the wrapped SOL enters the sale, quote request and CSV even beside a large stake balance', async () => {
  const { result, prices, quotes } = await check(header(stakeProgram, '9007199254740993'), { standard: [wrapped] })
  assert.equal(result.stakeAccountLamports, '9007199254740993')
  assert.deepEqual(prices, [WSOL_MINT, USDC_MINT])
  assert.deepEqual(quotes, [[WSOL_MINT, '1000000000']])
  assert.equal(result.tokens.length, 1)
  assert.equal(result.tokens[0].native, false)
  assert.equal(result.tokens[0].rawAmount, '1000000000')
  const sales = compareSaleSizes(result.tokens)
  assert.deepEqual(sales.map(s => s.summary.real.toFixed(2)), ['19.94', '33.23', '42.73', '49.85'])
  const csv = walletCsv(result, sales[0])
  assert.equal(csv.trimEnd().split('\r\n').length, 2)
  assert.ok(csv.includes('WSOL,' + WSOL_MINT + ',0.25,Solana pool model,25,19.94,19.94,'))
  assert.ok(csv.includes('9,007,199.254740993 SOL'))
})

test('the same 2 SOL in an ordinary wallet still gives a $66.47 full-sale estimate', async () => {
  const { result } = await check(header(systemProgram, '2000000000'))
  assert.equal(result.stakeAccountLamports, undefined)
  assert.equal(result.nativeLamports, '2000000000')
  assert.equal(result.tokens[0].native, true)
  assert.equal(compareSaleSizes(result.tokens).at(-1).summary.real.toFixed(2), '66.47')
})

test('an absent address, an empty stake account and a failed header read stay distinct', async () => {
  const absent = (await check('{"result":{"value":null}}', { standard: [wrapped] })).result
  assert.equal(absent.nativeLamports, '0')
  assert.equal(absent.stakeAccountLamports, undefined)
  assert.equal(absent.balancesPartial, false)
  const empty = (await check(header(stakeProgram, '0'))).result
  assert.equal(empty.stakeAccountLamports, '0')
  assert.equal(empty.balancesPartial, false)
  const missing = (await check('{"error":{"code":429}}', { standard: [wrapped] })).result
  assert.deepEqual(missing.missingBalanceSources, ['nativeSol'])
  assert.equal(missing.nativeLamports, null)
  assert.equal(missing.stakeAccountLamports, undefined)
  assert.equal(compareSaleSizes(missing.tokens).at(-1).summary.real.toFixed(2), '49.85')
})

test('a missing owner or an invalid lamport count cannot become available wallet SOL', async () => {
  for (const reply of ['{"result":{}}', header('', '2000000000'), header(stakeProgram, '18446744073709551616')]) {
    const { result } = await check(reply, { standard: [wrapped] })
    assert.deepEqual(result.missingBalanceSources, ['nativeSol'])
    assert.equal(result.nativeLamports, null)
    assert.equal(result.stakeAccountLamports, undefined)
    assert.equal(result.tokens[0].rawAmount, '1000000000')
  }
})

test('all five languages keep the known stake balance separate from a failed token lookup on page and card', async () => {
  const { result } = await check(header(stakeProgram, '2000000001'), { newer: null })
  assert.deepEqual(result.missingBalanceSources, ['token2022'])
  for (const [lang, { locale }] of Object.entries(languages)) {
    const amount = new Intl.NumberFormat(locale, { maximumFractionDigits: 9 }).format(2.000000001)
    const note = translate(lang, 'stakeAccountBalance', { amount })
    for (const forCard of [false, true]) {
      const coverage = walletCoverage(result, lang, { forCard })
      assert.equal(coverage.limited, true)
      assert.equal(coverage.notes.length, 2)
      assert.ok(coverage.notes[0].includes(translate(lang, 'token2022')))
      assert.equal(coverage.notes[1], note)
    }
  }
})
