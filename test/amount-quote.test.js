import assert from 'node:assert/strict'
import test from 'node:test'
import { jupiterSellQuote } from '../server/utils/jupiter.ts'
import { estimateTokenAmount } from '../utils/exitmath.js'
import { formatSaleAmount } from '../utils/display.js'
import { USDC_MINT } from '../utils/jupiter-quote.js'

const mint = '1'.repeat(31) + '2'
Object.assign(globalThis, {
  defineEventHandler: handler => handler,
  getRouterParam: (event, key) => event[key],
  getQuery: event => event.query,
  setResponseHeader: (event, name, value) => { event.headers[name] = value },
  createError: options => Object.assign(new Error(options.statusMessage), options),
  jupiterSellQuote,
})
const { default: quote } = await import('../server/api/quote/[mint].get.ts')
const request = (amount, inputMint = mint) => ({ mint: inputMint, query: { amount }, headers: {} })
function reply(query, outAmount) {
  return { inputMint: query.inputMint, outputMint: query.outputMint, inAmount: query.amount, outAmount, routePlan: [{}] }
}

test('ten tokens can get an exact USDC quote with no listed price, pool value or wallet address', async () => {
  const token = { mint, symbol: 'SAMPLE', amount: 100, rawAmount: '100000000', decimals: 6, hasMarket: false }
  const { sale } = estimateTokenAmount(token, '10')
  assert.equal(sale.via, 'none')
  const event = request(sale.rawAmount)
  const calls = []
  globalThis.$fetch = async (url, options) => {
    calls.push({ url, options })
    return reply(options.query, '9750001')
  }
  const result = await quote(event)
  assert.equal(calls.length, 1)
  assert.equal(new URL(calls[0].url).pathname, '/swap/v1/quote')
  assert.deepEqual(calls[0].options.query, {
    inputMint: mint, outputMint: USDC_MINT, amount: '10000000', restrictIntermediateTokens: true,
  })
  assert.equal(calls[0].options.body, undefined)
  assert.equal(calls[0].options.retry, 0)
  assert.equal(calls[0].options.cache, 'no-store')
  assert.equal(event.headers['Cache-Control'], 'no-store')
  assert.equal(new Date(result.receivedAt).toISOString(), result.receivedAt)
  assert.equal(formatSaleAmount({ rawAmount: result.outAmount }, 6), '9.750001')
})

test('one base unit and amounts above the safe integer limit survive both sides of the quote', async () => {
  for (const [amount, output, text] of [
    ['1', '0', '0'], ['9007199254740993', '1', '0.000001'],
    ['18446744073709551615', '18446744073709551615', '18,446,744,073,709.551615'],
  ]) {
    let sent
    globalThis.$fetch = async (_, { query }) => { sent = query.amount; return reply(query, output) }
    const { outAmount } = await quote(request(amount))
    assert.equal(sent, amount)
    assert.equal(outAmount, output)
    assert.equal(formatSaleAmount({ rawAmount: outAmount }, 6), text)
  }
})

test('invalid mints, USDC itself and invalid or repeated amount parameters make no upstream request', async () => {
  let calls = 0
  globalThis.$fetch = async () => { calls++ }
  const invalid = [undefined, null, [], ['1', '2'], 1, '', '0', '01', ' 1', '-1', '+1', '1.5', '1e2',
    '18446744073709551616', '1'.repeat(21)]
  for (const event of [...invalid.map(amount => request(amount)), request('1', 'bad'), request('1', USDC_MINT)]) {
    await assert.rejects(quote(event), { statusCode: 400 })
  }
  assert.equal(calls, 0)
})

test('a quote must match the input mint, exact size and USDC output and have a route', async () => {
  for (const patch of [{ inputMint: USDC_MINT }, { inAmount: '100000000' }, { outputMint: mint }, { routePlan: [] },
    { outAmount: '18446744073709551616' }, { outAmount: 25 }, { outAmount: '-1' }]) {
    globalThis.$fetch = async (_, { query }) => ({ ...reply(query, '9750001'), ...patch })
    await assert.rejects(quote(request('10000000')), { statusCode: 502 })
  }
})

test('checking the same amount again after an unavailable quote obtains a new reading', async () => {
  const outputs = [null, '9750001', '9800000']
  globalThis.$fetch = async (_, { query }) => {
    const next = outputs.shift()
    if (next === null) throw new Error('Fixture unavailable')
    return reply(query, next)
  }
  await assert.rejects(quote(request('10000000')), { statusCode: 502 })
  assert.equal((await quote(request('10000000'))).outAmount, '9750001')
  assert.equal((await quote(request('10000000'))).outAmount, '9800000')
  assert.equal(outputs.length, 0)
})
