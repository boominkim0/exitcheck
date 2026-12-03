import assert from 'node:assert/strict'
import test from 'node:test'
import { readWalletBalances, USDC_MINT } from '../server/lib/balances.js'
import { priceHolding } from '../server/lib/price-holding.js'
import { getHoldings } from '../server/utils/solana.ts'
import { compareSaleSizes } from '../utils/exitmath.js'

const standard = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const token2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const owner = '1'.repeat(32)
function mint(i) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  return '1'.repeat(30) + alphabet[6 + Math.floor(i / 58)] + alphabet[i % 58]
}

function account(mint, amount = '1', decimals = 0, extra = {}) {
  return { account: { data: { parsed: { info: {
    mint, tokenAmount: { amount, decimals }, state: 'initialized', ...extra,
  } } } } }
}

function mintAccount(supply, program = standard, info = {}) {
  return { owner: program, data: { parsed: {
    type: 'mint', info: { supply, decimals: 0, isInitialized: true, ...info },
  } } }
}

function rpcFixture({ accounts = [], newerAccounts = [], mintRows = () => [] }) {
  const groups = []
  async function rpc(method, params) {
    if (method === 'getAccountInfo') return null
    if (method === 'getTokenAccountsByOwner') return params[1].programId === standard ? accounts : newerAccounts
    assert.equal(method, 'getMultipleAccounts')
    assert.deepEqual(params[1], { encoding: 'jsonParsed' })
    groups.push(params[0])
    return mintRows(params[0])
  }
  return { rpc, groups }
}

test('both token programs keep a single whole unit when its mint reports more than one', async () => {
  const largeSupply = '18446744073709551615'
  const { rpc, groups } = rpcFixture({
    accounts: [account(mint(0)), account(mint(1)), account(mint(2), '3')],
    newerAccounts: [account(mint(3), '1', 0, { extensions: [{ extension: 'nonTransferableAccount' }] })],
    mintRows: () => [mintAccount('2'), mintAccount('1'), mintAccount(largeSupply, token2022)],
  })
  const result = await readWalletBalances(owner, rpc)
  assert.deepEqual(groups, [[mint(0), mint(1), mint(3)]])
  assert.deepEqual(result.holdings.map(h => [h.mint, h.rawAmount, h.mintSupply]), [
    [mint(0), '1', '2'], [mint(2), '3', undefined], [mint(3), '1', largeSupply],
  ])
  assert.equal(result.holdings[2].nonTransferable, true)
  assert.equal(result.partial, false)
  assert.deepEqual(result.singleUnitOmissions, { supplyOne: 1, unavailable: 0, overLimit: 0 })
})

test('merging and frozen-account checks happen before the mint request', async () => {
  const { rpc, groups } = rpcFixture({ accounts: [
    account(mint(0)), account(mint(0)), account(mint(1), '1', 3),
    account(mint(2), '1', 0, { state: 'frozen' }), account(mint(3), '0'),
  ] })
  const result = await readWalletBalances(owner, rpc)
  assert.deepEqual(groups, [])
  assert.deepEqual(result.holdings.map(h => h.rawAmount), ['2', '1'])
  assert.equal(result.skippedAccounts, true)
  assert.equal(result.singleUnitOmissions, undefined)
})

test('unusable mint rows affect only their own positions', async () => {
  const invalid = [
    null, mintAccount('20', owner), { ...mintAccount('20'), data: ['binary', 'base64'] },
    { ...mintAccount('20'), data: { parsed: { type: 'account', info: { supply: '20', decimals: 0, isInitialized: true } } } },
    mintAccount('20', standard, { decimals: 1 }), mintAccount('20', standard, { isInitialized: false }),
    ...['0', '-2', '1.5', 2, null, '18446744073709551616'].map(supply => mintAccount(supply)),
  ]
  const rows = [mintAccount('1'), ...invalid, mintAccount('9007199254740993')]
  const { rpc } = rpcFixture({ accounts: rows.map((_, i) => account(mint(i))), mintRows: () => rows })
  const result = await readWalletBalances(owner, rpc)
  assert.deepEqual(result.singleUnitOmissions, { supplyOne: 1, unavailable: invalid.length, overLimit: 0 })
  assert.deepEqual(result.holdings.map(h => [h.mint, h.mintSupply]), [[mint(rows.length - 1), '9007199254740993']])
})

test('a failed or misaligned reply preserves ordinary holdings without assigning a supply to the wrong mint', async () => {
  for (const reply of [null, [], [mintAccount('5')], Array(3).fill(mintAccount('5')), new Error('Unavailable')]) {
    const { rpc } = rpcFixture({
      accounts: [account(mint(0)), account(mint(1)), account(mint(2), '5')],
      mintRows: () => { if (reply instanceof Error) throw reply; return reply },
    })
    const result = await readWalletBalances(owner, rpc)
    assert.deepEqual(result.holdings.map(h => h.mint), [mint(2)])
    assert.deepEqual(result.singleUnitOmissions, { supplyOne: 0, unavailable: 2, overLimit: 0 })
    assert.deepEqual(result.missingBalanceSources, [])
  }
})

test('one supply request covers the first 100 distinct candidates and reports the remainder', async () => {
  const mints = Array.from({ length: 103 }, (_, i) => mint(i))
  const { rpc, groups } = rpcFixture({
    accounts: mints.map(address => account(address)),
    mintRows: addresses => addresses.map(() => mintAccount('100')),
  })
  const result = await readWalletBalances(owner, rpc)
  assert.deepEqual(groups, [mints.slice(0, 100)])
  assert.deepEqual(result.holdings.map(h => h.mint), mints.slice(0, 100))
  assert.deepEqual(result.singleUnitOmissions, { supplyOne: 0, unavailable: 0, overLimit: 3 })
})

test('confirming more than one unit does not supply a price or make a restricted token transferable', async () => {
  const { rpc } = rpcFixture({
    accounts: [account(mint(0))],
    newerAccounts: [account(mint(1), '1', 0, { extensions: [{ extension: 'nonTransferableAccount' }] })],
    mintRows: () => [mintAccount('10'), mintAccount('10', token2022)],
  })
  const { holdings, singleUnitOmissions } = await readWalletBalances(owner, rpc)
  assert.equal(singleUnitOmissions, undefined)
  const tokens = [priceHolding(holdings[0], null, false),
    priceHolding(holdings[1], { price_usd: '10', total_reserve_in_usd: '200' }, false)]
  assert.deepEqual(tokens.map(t => t.mintSupply), ['10', '10'])
  const full = compareSaleSizes(tokens).at(-1)
  assert.equal(full.included, 0)
  assert.equal(full.summary.real, 0)
  assert.equal(full.summary.excludedListedUsd, 10)
})

test('the wallet route prices only eligible mints and uses one whole unit at full size', async () => {
  const prices = []
  const { rpc, groups } = rpcFixture({
    accounts: [account(mint(0)), account(mint(1)), account(mint(2))],
    mintRows: () => [mintAccount('500'), mintAccount('1'), null],
  })
  Object.assign(globalThis, {
    defineEventHandler: fn => fn, getRouterParam: (event, key) => event[key],
    useRuntimeConfig: () => ({ solanaRpcUrl: 'fixture-rpc' }), getHoldings,
    $fetch: async (url, { body }) => {
      assert.equal(url, 'fixture-rpc')
      return JSON.stringify({ result: { value: await rpc(body.method, body.params) } })
    },
    cgSource: () => 'Local fixture',
    cgTokensMulti: async (_, mints) => {
      prices.push(...mints)
      return { market: new Map([[mint(0), { price_usd: '10', total_reserve_in_usd: '200' }]]), failed: new Set() }
    },
  })
  const { default: wallet } = await import('../server/api/wallet/[address].get.ts')
  const result = JSON.parse(JSON.stringify(await wallet({ address: owner })))
  assert.deepEqual(groups, [[mint(0), mint(1), mint(2)]])
  assert.deepEqual(prices, [mint(0), USDC_MINT])
  assert.equal(result.holdingsCount, 1)
  assert.equal(result.tokens[0].mintSupply, '500')
  assert.deepEqual(result.singleUnitOmissions, { supplyOne: 1, unavailable: 1, overLimit: 0 })
  const sizes = compareSaleSizes(result.tokens)
  assert.deepEqual(sizes.map(s => s.included), [0, 0, 0, 1])
  assert.equal(sizes.at(-1).summary.paper, 10)
  assert.equal(sizes.at(-1).summary.real.toFixed(2), '9.06')
})
