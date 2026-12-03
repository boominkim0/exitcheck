import assert from 'node:assert/strict'
import test from 'node:test'
import { USDC_MINT } from '../server/lib/balances.js'
import { summarize } from '../utils/exitmath.js'

globalThis.defineEventHandler = handler => handler
globalThis.getRouterParam = (event, key) => event[key]
globalThis.createError = options => Object.assign(new Error(options.statusMessage), options)
const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
const owner = '1'.repeat(32)
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

// All ordinary holdings sort after USDC. Restricted holdings sort before it.
function holding(index, restricted = false) {
  const mint = (restricted ? '3' : 'F') + '1'.repeat(41) +
    alphabet[Math.floor(index / 58)] + alphabet[index % 58]
  return { mint, decimals: 0, rawAmount: '10', amount: 10, nonTransferable: restricted }
}
const mintsOf = holdings => holdings.map(h => h.mint).sort()
const priced = result => result.tokens.filter(token => token.priceUsd !== null)
const usd = amount => amount.toFixed(2)

async function setup(t, budget, holdings) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) })
  const cg = await import('../server/utils/cg.ts?priority=' + encodeURIComponent(t.name))
  const calls = []
  const quotes = []
  Object.assign(globalThis, {
    useRuntimeConfig: () => ({ coingeckoRequestsPerMinute: budget }),
    getHoldings: async () => ({ holdings, partial: false }),
    cgTokensMulti: cg.cgTokensMulti, cgSource: cg.cgSource,
    $fetch: async url => {
      const path = new URL(url).pathname
      assert.ok(path.includes('/tokens/multi/'))
      const addresses = path.split('/').at(-1).split(',')
      calls.push(addresses)
      return { data: addresses.map(address => ({ attributes: {
        address, price_usd: address === USDC_MINT ? '0.8' : '1', total_reserve_in_usd: '200',
      } })) }
    },
    jupiterSellQuote: async (mint, rawAmount) => {
      quotes.push([mint, rawAmount])
      return { receivedUsdc: 30, outAmount: '30000000', hops: 1 }
    },
  })
  return { calls, quotes, prices: cg.cgTokensMulti, check: () => wallet({ address: owner }) }
}

test('one price request covers all 30 holdings when USDC is only a quote currency', async t => {
  const holdings = Array.from({ length: 30 }, (_, i) => holding(i))
  const f = await setup(t, 1, holdings.toReversed())
  const result = await f.check()
  assert.deepEqual(f.calls, [mintsOf(holdings)])
  assert.equal(result.partial, false)
  assert.equal(priced(result).length, 30)
  const sale = summarize(result.tokens)
  assert.equal(sale.paper, 300)
  assert.equal(usd(sale.real), '271.91')
  assert.deepEqual(f.quotes, [])
})

test('a spare slot still prices USDC and lets the wallet use a full-size quote', async t => {
  const holdings = Array.from({ length: 29 }, (_, i) => holding(i))
  Object.assign(holdings[0], { amount: 40, rawAmount: '40' })
  const f = await setup(t, 1, holdings)
  const result = await f.check()
  assert.deepEqual(f.calls, [[USDC_MINT, ...mintsOf(holdings)]])
  assert.deepEqual(f.quotes, [[holdings[0].mint, '40']])
  assert.equal(result.tokens[0].quote.receivedUsd, 24)
  assert.equal(result.partial, false)
})

test('conversion can recover on refresh without replacing any holding price', async t => {
  const holdings = Array.from({ length: 30 }, (_, i) => holding(i))
  Object.assign(holdings[0], { amount: 40, rawAmount: '40' })
  const f = await setup(t, 1, holdings)
  const first = await f.check()
  assert.equal(priced(first).length, 30)
  assert.equal(first.tokens[0].quote, null)
  assert.deepEqual(f.quotes, [])
  assert.equal(usd(summarize(first.tokens).exits[0].received), '28.49')
  t.mock.timers.tick(60000)
  const next = await f.check()
  assert.deepEqual(f.calls, [mintsOf(holdings), [USDC_MINT]])
  assert.deepEqual(f.quotes, [[holdings[0].mint, '40']])
  assert.equal(summarize(next.tokens).exits[0].received, 24)
  assert.deepEqual(next.tokens.map(row => row.priceReceivedAt), first.tokens.map(row => row.priceReceivedAt))
})

test('two full requests price transferable holdings before restricted holdings and auxiliary USDC', async t => {
  const restricted = Array.from({ length: 2 }, (_, i) => holding(i, true))
  const transferable = Array.from({ length: 61 }, (_, i) => holding(i))
  const f = await setup(t, 2, [...restricted, ...transferable.toReversed()])
  const first = await f.check()
  assert.deepEqual(f.calls, [mintsOf(transferable.slice(0, 30)), mintsOf(transferable.slice(30, 60))])
  assert.equal(first.partial, true)
  assert.deepEqual(mintsOf(priced(first)), mintsOf(transferable.slice(0, 60)))
  t.mock.timers.tick(60000)
  const next = await f.check()
  assert.deepEqual(f.calls[2], [...mintsOf(restricted), USDC_MINT, transferable[60].mint])
  assert.equal(f.calls.length, 3)
  assert.equal(next.partial, false)
  const sale = summarize(next.tokens)
  assert.equal(sale.proceedsByMethod[0].count, 61)
  assert.equal(sale.excludedListedUsd, 20)
})

test('USDC in the wallet gets a holding slot even with more than 30 eligible mints', async t => {
  const others = Array.from({ length: 30 }, (_, i) => holding(i))
  const usdc = { ...holding(0), mint: USDC_MINT }
  const f = await setup(t, 1, [...others, usdc])
  const result = await f.check()
  assert.deepEqual(f.calls, [[USDC_MINT, ...mintsOf(others.slice(0, 29))]])
  assert.equal(result.tokens.find(token => token.mint === USDC_MINT).paperUsd, 8)
  assert.deepEqual(result.tokens.filter(token => token.priceRequestFailed).map(t => t.mint), [others[29].mint])
})

test('a held restricted token gets the last slot before conversion-only USDC', async t => {
  const holdings = Array.from({ length: 30 }, (_, i) => holding(i))
  holdings[0].nonTransferable = true
  const f = await setup(t, 1, holdings)
  const result = await f.check()
  assert.deepEqual(f.calls, [mintsOf(holdings)])
  assert.equal(result.partial, false)
  const sale = summarize(result.tokens)
  assert.equal(sale.excludedListedUsd, 10)
  assert.equal(sale.paper, 290)
  assert.equal(sale.proceedsByMethod[0].count, 29)
})

test('cached and pending holding prices leave room for fresh holdings in the first paid request', async t => {
  const holdings = Array.from({ length: 33 }, (_, i) => holding(i))
  const f = await setup(t, 2, holdings.toReversed())
  await f.prices('solana', [holdings[0].mint])
  t.mock.timers.tick(60000)
  const inFlight = mintsOf(holdings.slice(1, 3))
  const release = Promise.withResolvers()
  const respond = globalThis.$fetch
  globalThis.$fetch = async url => {
    const result = await respond(url)
    if (url.endsWith('/' + inFlight.join(','))) await release.promise
    return result
  }
  const pending = f.prices('solana', inFlight)
  const checked = f.check()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(f.calls, [[holdings[0].mint], inFlight, mintsOf(holdings.slice(3))])
  release.resolve()
  const [, result] = await Promise.all([pending, checked])
  assert.equal(result.partial, false)
  assert.equal(priced(result).length, 33)
})
