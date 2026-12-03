import assert from 'node:assert/strict'
import test from 'node:test'
import { comparePoolSales, exitForPortion, summarize } from '../utils/exitmath.js'

const mint = '1'.repeat(31) + 'A'
const other = '1'.repeat(31) + 'B'
const token = { mint, amount: 100, rawAmount: '100000000', decimals: 6, priceUsd: 1,
  paperUsd: 100, hasMarket: true, reserveUsd: 600 }
const id = mint => 'solana_' + mint

function pool(name, base, basePrice, quote, quotePrice) {
  return {
    attributes: { address: name, name, reserve_in_usd: '200', base_token_price_usd: basePrice,
      quote_token_price_usd: quotePrice },
    relationships: { base_token: { data: { id: base } }, quote_token: { data: { id: quote } } },
  }
}

async function readPools(data) {
  const calls = []
  Object.assign(globalThis, {
    defineEventHandler: handler => handler,
    getRouterParam: () => mint,
    getQuery: () => ({ part: 'pools' }),
    cgOnchain: async (path, ttl, accept) => {
      calls.push(path)
      const response = { data }
      if (!accept(response)) throw new Error('Invalid pool data')
      return response
    },
  })
  const { default: handler } = await import('../server/api/token/[mint].get.ts')
  const result = await handler({})
  assert.deepEqual(calls, ['/networks/solana/tokens/' + mint + '/pools?page=1'])
  return result
}

test('25 tokens in equal-size pools use the price on the matching side of each pair', async t => {
  const { pools } = await readPools([
    pool('First pool', id(mint), '2', id(other), '99'),
    pool('Second pool', id(other), '77', id(mint), '0.50'),
    pool('Third pool', id(mint), null, id(other), '123'),
  ])
  assert.deepEqual(pools.map(row => row.tokenPriceUsd), [2, 0.5, null])
  const { exits, real } = summarize([token], 0.25)
  const comparison = comparePoolSales(token, exits[0], pools)
  assert.equal(comparison.listedUsd, 25)
  assert.equal(comparison.usesPoolPrices, true)
  const amounts = comparison.rows.map(row => row.receivedUsd.toFixed(2))
  assert.deepEqual(amounts, ['33.23', '11.08', '19.94'])
  assert.deepEqual(comparison.rows.map(row => !!row.usesPoolPrice), [true, true, false])
  assert.equal(real.toFixed(2), '23.01')
  t.diagnostic(`25 tokens, $200 in each pool. Pool estimates: $${amounts[0]} and $${amounts[1]}. Using the wallet price: $${amounts[2]}. Wallet total: $${real.toFixed(2)}.`)
})

test('only pools that could contain the requested mint take one of the five places', async () => {
  const wrong = id(mint.toLowerCase())
  const unrelated = pool('Foreign', id(other), '4', wrong, '5')
  const ambiguous = pool('Both sides', id(mint), '4', id(mint), '5')
  const anotherNetwork = pool('Other network', 'eth_' + mint, '4', id(other), '5')
  assert.equal((await readPools([unrelated, ambiguous, anotherNetwork])).poolsAvailable, false)
  const legacy = pool('Unknown side', undefined, '900', id(other), '990')
  const valid = Array.from({ length: 5 }, (_, i) => pool('Known ' + i, id(other), '8', id(mint), String(i + 1)))
  const { pools } = await readPools([unrelated, ambiguous, anotherNetwork, legacy, ...valid])
  assert.deepEqual(pools.map(row => row.name), ['Unknown side', 'Known 0', 'Known 1', 'Known 2', 'Known 3'])
  assert.deepEqual(pools.map(row => row.tokenPriceUsd), [null, 1, 2, 3, 4])
})

test('an unusable price for this token never takes the paired token’s price', async () => {
  const prices = [null, '0', '-1', 'unknown', true]
  const { pools } = await readPools(prices.map((price, i) => pool('Pool ' + i, id(mint), price, id(other), '1000')))
  const result = comparePoolSales(token, exitForPortion(token, 0.25), pools)
  assert.equal(result.usesPoolPrices, false)
  assert.deepEqual(pools.map(row => row.tokenPriceUsd), prices.map(() => null))
  assert.ok(result.rows.every(row => row.receivedUsd.toFixed(2) === '19.94'))
})

test('a pool price can estimate a rounded sale when the wallet has no listed price', () => {
  const unpriced = { ...token, amount: 3, rawAmount: '3', decimals: 0, priceUsd: null, paperUsd: null, hasMarket: false }
  const pools = [{ reserveUsd: 20, tokenPriceUsd: 10 }, { reserveUsd: 0, tokenPriceUsd: 10 },
    { reserveUsd: null, tokenPriceUsd: 10 }, { reserveUsd: 20 }]
  const summary = summarize([unpriced], 0.50)
  assert.equal(summary.exits[0].rawAmount, '1')
  assert.equal(summary.byGrade.nomarket.count, 1)
  assert.equal(summary.onchainReceived, null)
  const half = comparePoolSales(unpriced, summary.exits[0], pools)
  assert.equal(half.listedUsd, null)
  assert.equal(half.usesPoolPrices, true)
  assert.deepEqual(half.rows.map(row => row.receivedUsd), [4.985, 0, null, null])
  for (const [holding, portion] of [[unpriced, 0.25], [{ ...token, nonTransferable: true }, 1]]) {
    const result = comparePoolSales(holding, exitForPortion(holding, portion), pools)
    assert.equal(result.usesPoolPrices, false)
    assert.ok(result.rows.every(row => row.receivedUsd === null))
  }
})

test('older wallet results can use a known quantity or fall back to their listed sale value', () => {
  const old = { hasMarket: true, paperUsd: 100, reserveUsd: 200 }
  for (const [amount, expected, local] of [[100, '33.23', true], [undefined, '19.94', false]]) {
    const holding = { ...old, amount }
    const result = comparePoolSales(holding, exitForPortion(holding, 0.25), [{ reserveUsd: 200, tokenPriceUsd: 2 }])
    assert.equal(result.rows[0].receivedUsd.toFixed(2), expected)
    assert.equal(result.usesPoolPrices, local)
  }
})

test('a pool value outside the number range cannot silently become zero or use the wallet price', () => {
  for (const [quantity, price] of [[10, Number.MAX_VALUE], [0.25, Number.MIN_VALUE]]) {
    const result = comparePoolSales(token, { value: 25, amount: quantity }, [{ reserveUsd: 200, tokenPriceUsd: price }])
    assert.equal(result.usesPoolPrices, true)
    assert.equal(result.rows[0].receivedUsd, null)
  }
})
