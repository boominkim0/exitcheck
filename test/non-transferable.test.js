import assert from 'node:assert/strict'
import test from 'node:test'
import { collectBalances, USDC_MINT } from '../server/lib/balances.js'
import { getHoldings } from '../server/utils/solana.ts'
import { compareSaleSizes, exitForPortion, splitSaleEstimates } from '../utils/exitmath.js'

const owner = '1'.repeat(32)
const mint = '1'.repeat(31) + '2'
const token2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const blocked = { extension: 'nonTransferableAccount' }

function account(address, amount, extensions) {
  const info = { mint: address, state: 'initialized', tokenAmount: { decimals: 0, amount }, extensions }
  return { account: { owner: token2022, data: { program: 'spl-token-2022', parsed: { type: 'account', info } } } }
}

test('the account marker survives merging balances of the same mint in either order', () => {
  const marked = account(mint, '7', [{ extension: 'immutableOwner' }, blocked])
  const other = account(mint, '5')
  for (const accounts of [[marked, other], [other, marked]]) {
    const { holdings, skipped } = collectBalances(null, accounts)
    assert.equal(skipped, false)
    assert.equal(holdings.length, 1)
    assert.equal(holdings[0].rawAmount, '12')
    assert.equal(holdings[0].nonTransferable, true)
  }
})

test('a different extension or an absent extension list does not block a sale', () => {
  for (const extensions of [undefined, [], [null, { extension: 'immutableOwner' }]]) {
    const { holdings } = collectBalances(null, [account(mint, '4', extensions)])
    assert.ok(!holdings[0].nonTransferable)
    const token = { ...holdings[0], hasMarket: true, priceUsd: 10, paperUsd: 40, reserveUsd: 400 }
    assert.equal(exitForPortion(token).via, 'dex')
  }
})

const priced = { mint, amount: 7, decimals: 0, rawAmount: '7', priceUsd: 10, paperUsd: 70,
  hasMarket: true, reserveUsd: 200, globalVolume24hUsd: 1e6, quote: { receivedUsd: 69 } }

test('even a pool, exchange volume and a quote cannot price a sale of a non-transferable mint', () => {
  const restricted = { ...priced, nonTransferable: true }
  const regular = { ...priced, mint: USDC_MINT }
  for (const [index, sale] of compareSaleSizes([restricted, regular]).entries()) {
    const { portion, included, summary } = sale
    const expected = exitForPortion(regular, portion)
    const excluded = exitForPortion(restricted, portion)
    assert.equal(included, 1)
    assert.equal(summary.byGrade.nomarket.count, 1)
    assert.equal(excluded.via, 'none')
    assert.equal(summary.paper, expected.value)
    assert.equal(summary.real, expected.received)
    assert.equal(summary.onchainReceived, expected.onchainReceived ?? expected.received)
    assert.equal(summary.excludedListedUsd, [10, 30, 50, 70][index])
    assert.equal(summary.excludedPricedCount, 1)
    assert.equal(splitSaleEstimates(restricted, portion), null)
  }
})

test('an unknown price or a share below one unit adds no excluded dollar value', () => {
  const restricted = { ...priced, nonTransferable: true }
  const unpriced = { ...restricted, priceUsd: null, paperUsd: null, hasMarket: false }
  const tiny = { ...restricted, amount: 3, rawAmount: '3', paperUsd: 30 }
  for (const token of [unpriced, tiny]) {
    const sale = compareSaleSizes([token])[0]
    assert.equal(sale.included, 0)
    assert.equal(sale.summary.excludedPricedCount, 0)
    assert.equal(exitForPortion(token, 0.25).excludedListedUsd, null)
  }
})

async function checkWallet(t, accounts) {
  const prices = []
  const quotes = []
  const volumes = []
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network request') })
  Object.assign(globalThis, {
    defineEventHandler: handler => handler,
    getRouterParam: (event, key) => event[key],
    useRuntimeConfig: () => ({ solanaRpcUrl: 'local-rpc' }),
    getHoldings,
    $fetch: async (url, { body }) => {
      assert.equal(url, 'local-rpc')
      if (body.method === 'getAccountInfo') return JSON.stringify({ result: { value: null } })
      assert.equal(body.method, 'getTokenAccountsByOwner')
      const value = body.params[1].programId === token2022 ? accounts : []
      return JSON.stringify({ result: { value } })
    },
    cgTokensMulti: async (_, addresses) => {
      prices.push(...addresses)
      return { market: new Map(addresses.map(address => [address, {
        price_usd: '1', total_reserve_in_usd: '200', coingecko_coin_id: address,
      }])), failed: new Set() }
    },
    cgCore: async path => {
      const ids = new URLSearchParams(path.split('?')[1]).get('ids').split(',')
      volumes.push(...ids)
      return ids.map(id => ({ id, total_volume: 1000 }))
    },
    jupiterSellQuote: async (address, rawAmount) => {
      quotes.push([address, rawAmount])
      return { receivedUsdc: 30, hops: 1 }
    },
    cgSource: () => 'Local fixture',
  })
  const { default: handler } = await import('../server/api/wallet/[address].get.ts')
  return { result: await handler({ address: owner }), prices, quotes, volumes }
}

test('the wallet API keeps listed prices and reserves all eight quote slots for eligible holdings', async t => {
  const eligible = [...'3456789A'].map(c => '1'.repeat(31) + c)
  const { result, prices, quotes, volumes } = await checkWallet(t, [
    account(mint, '900', [blocked]), ...eligible.map(address => account(address, '30')),
  ])
  assert.equal(result.holdingsCount, 9)
  assert.equal(result.balancesPartial, false)
  assert.equal(result.volumePartial, false)
  assert.ok(prices.includes(mint))
  assert.deepEqual(quotes, eligible.map(address => [address, '30']))
  assert.deepEqual(volumes, eligible)
  const restricted = result.tokens.find(token => token.mint === mint)
  assert.equal(restricted.nonTransferable, true)
  assert.equal(restricted.quote, null)
  const full = compareSaleSizes(result.tokens).at(-1)
  assert.equal(full.included, 8)
  assert.equal(full.summary.real, 240)
  assert.equal(full.summary.excludedListedUsd, 900)
})

test('a wallet holding only a non-transferable token needs no exchange volume or quote', async t => {
  const { result, prices, quotes, volumes } = await checkWallet(t, [account(mint, '100', [blocked])])
  assert.deepEqual(prices, [mint])
  assert.deepEqual(quotes, [])
  assert.deepEqual(volumes, [])
  assert.equal(result.volumePartial, false)
  assert.equal(result.partial, false)
  for (const sale of compareSaleSizes(result.tokens)) {
    assert.equal(sale.included, 0)
    assert.equal(sale.summary.excludedListedUsd, 100 * sale.portion)
  }
})
