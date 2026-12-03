import assert from 'node:assert/strict'
import test from 'node:test'
import { USDC_MINT } from '../server/lib/balances.js'
import { jupiterSellQuote } from '../server/utils/jupiter.ts'
import { exitForPortion, summarize } from '../utils/exitmath.js'

const owner = '1'.repeat(32)
const mint = '1'.repeat(31) + '2'
const holding = { mint, amount: 100, rawAmount: '100000000', decimals: 6 }
const token = { ...holding, hasMarket: true, paperUsd: 100, reserveUsd: 200 }
const reply = {
  inputMint: mint, outputMint: USDC_MINT, inAmount: holding.rawAmount,
  outAmount: '120000001', routePlan: [{}],
}

test('the wallet keeps exact quoted USDC alongside its market value and capped estimate', async () => {
  Object.assign(globalThis, {
    defineEventHandler: handler => handler,
    getRouterParam: (event, key) => event[key],
    getHoldings: async () => ({ holdings: [holding], partial: false }),
    cgSource: () => 'Example',
    cgTokensMulti: async () => ({ failed: new Set(), market: new Map([
      [mint, { price_usd: '1', total_reserve_in_usd: '200' }],
      [USDC_MINT, { price_usd: '0.95' }],
    ]) }),
    jupiterSellQuote,
  })
  const queries = []
  globalThis.$fetch = async (_url, { query }) => { queries.push(query); return reply }
  const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
  const { tokens } = await wallet({ address: owner })
  assert.deepEqual(queries.map(q => [q.inputMint, q.outputMint, q.amount]), [[mint, USDC_MINT, holding.rawAmount]])
  assert.equal(tokens[0].quote.outAmount, '120000001')
  assert.ok(Math.abs(tokens[0].quote.receivedUsd - 114.00000095) < 1e-12)
  assert.equal(exitForPortion(tokens[0]).quotedUsd, tokens[0].quote.receivedUsd)
  assert.equal(summarize(tokens).real, 100)
  assert.equal(summarize(tokens, 0.25).real.toFixed(2), '19.94')
})

test('only a matching USDC quote with a valid output and a route can be shown', async () => {
  for (const change of [
    { inputMint: USDC_MINT }, { outputMint: mint }, { inAmount: '1' },
    { routePlan: [] }, { routePlan: 'wrong' }, { outAmount: '-1' },
    { outAmount: 120000001 }, { outAmount: '18446744073709551616' },
  ]) {
    globalThis.$fetch = async () => ({ ...reply, ...change })
    assert.equal(await jupiterSellQuote(mint, holding.rawAmount), null, JSON.stringify(change))
  }
  for (const outAmount of ['0', '1', '9007199254740993', '18446744073709551615']) {
    globalThis.$fetch = async () => ({ ...reply, outAmount })
    assert.equal((await jupiterSellQuote(mint, holding.rawAmount)).outAmount, outAmount)
  }
})

test('the quote value survives the cap and the exchange comparison, including zero', () => {
  for (const [quoted, volume, route, expectedSolana] of [
    [120, null, 'dex', 100], [100, null, 'dex', 100], [95, null, 'dex', 95],
    [0, null, 'dex', 0], [70, 4000, 'exchange', 70], [0, 4000, 'exchange', 0],
  ]) {
    // Older wallet responses carry only the converted quote.
    const t = { ...token, globalVolume24hUsd: volume, quote: { receivedUsd: quoted } }
    const exit = exitForPortion(t)
    assert.equal(exit.quotedUsd, quoted)
    assert.equal(exit.via, route)
    assert.equal(summarize([t]).onchainReceived, expectedSolana)
    if (route === 'exchange') assert.ok(exit.received > quoted)
    else assert.equal(exit.received, expectedSolana)
  }
})

test('a partial sale, excluded token or unusable quote never claims the full-balance quote', () => {
  const quoted = { ...token, quote: { receivedUsd: 120 } }
  for (const share of [0.25, 0.5, 0.75]) {
    assert.deepEqual(exitForPortion(quoted, share), exitForPortion(token, share))
    assert.equal(exitForPortion(quoted, share).quotedUsd ?? null, null)
    assert.equal(exitForPortion({ ...quoted, reserveUsd: null }, share).via, 'none')
  }
  for (const t of [
    token, { ...quoted, nonTransferable: true }, { ...quoted, hasMarket: false },
    { ...token, quote: { receivedUsd: null } }, { ...token, quote: { receivedUsd: 'unknown' } },
  ]) assert.equal(exitForPortion(t).quotedUsd ?? null, null)
})
