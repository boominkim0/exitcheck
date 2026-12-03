import assert from 'node:assert/strict'
import test from 'node:test'
import { getHoldings } from '../server/utils/solana.ts'
import { WSOL_MINT } from '../server/lib/balances.js'
import { compareSaleSizes } from '../utils/exitmath.js'
import { languages, messages } from '../utils/messages.js'
import { walletCoverage } from '../utils/wallet-coverage.js'

const address = '1'.repeat(31) + '2'
const ownerAddress = '1'.repeat(31) + '3'
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const token2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const systemProgram = '1'.repeat(32)
const info = {
  mint: WSOL_MINT, owner: ownerAddress, state: 'initialized', tokenAmount: { amount: '1000000000', decimals: 9 },
}
const parsed = (type, info) => ({ parsed: { type, info } })

globalThis.defineEventHandler = handler => handler
globalThis.getRouterParam = event => event.address
globalThis.getHoldings = getHoldings
globalThis.cgSource = () => 'Local example'
globalThis.useRuntimeConfig = () => ({ solanaRpcUrl: 'local-rpc' })
globalThis.cgCore = async () => []
globalThis.jupiterSellQuote = async () => null
const { default: wallet } = await import('../server/api/wallet/[address].get.ts')

async function check(program, data, { replyProgram = program, standard = [], missing2022 = false } = {}) {
  const lookups = [], priced = []
  globalThis.$fetch = async (url, { body: { method, params } }) => {
    assert.equal(url, 'local-rpc')
    assert.equal(params[0], address)
    lookups.push([method, ...params.slice(1)])
    if (method === 'getAccountInfo') {
      if (params[1].encoding === 'base64') {
        return JSON.stringify({ result: { value: { owner: program, lamports: 2000000000 } } })
      }
      assert.deepEqual(params[1], { encoding: 'jsonParsed' })
      if (data === null) return '{"error":{"code":429}}'
      return JSON.stringify({ result: { value: { owner: replyProgram, lamports: 2000000000, data } } })
    }
    assert.equal(method, 'getTokenAccountsByOwner')
    if (missing2022 && params[1].programId === token2022) return '{"error":{"code":429}}'
    return JSON.stringify({ result: { value: params[1].programId === tokenProgram ? standard : [] } })
  }
  globalThis.cgTokensMulti = async (_, mints) => {
    priced.push(...mints)
    const market = new Map(mints.map(mint => [mint, { price_usd: '100', total_reserve_in_usd: '200' }]))
    return { market, failed: new Set() }
  }
  const result = JSON.parse(JSON.stringify(await wallet({ address })))
  return { result, priced, lookups }
}

for (const [program, state] of [[tokenProgram, 'initialized'], [token2022, 'frozen']]) {
  test(program + ' returns the holder address and keeps account SOL out of every sale size', async () => {
    const { result, priced, lookups } = await check(program, parsed('account', { ...info, state }))
    assert.deepEqual(result.tokenProgramAccount, { type: 'account', ownerAddress })
    assert.equal(result.address, address)
    assert.equal(result.nativeLamports, null)
    assert.deepEqual(result.tokens, [])
    assert.deepEqual(priced, [])
    assert.deepEqual(compareSaleSizes(result.tokens).map(sale => sale.included), [0, 0, 0, 0])
    assert.deepEqual(lookups.filter(([name]) => name === 'getAccountInfo').map(call => call[1].encoding),
      ['base64', 'jsonParsed'])
  })
}

test('mint and multisig authorities never become a suggested owner', async () => {
  for (const [type, resultType] of [['mint', 'mint'], ['multisig', 'other']]) {
    const { result, priced } = await check(tokenProgram, parsed(type, {
      owner: ownerAddress, mintAuthority: ownerAddress, signers: [ownerAddress],
    }))
    assert.deepEqual(result.tokenProgramAccount, { type: resultType })
    assert.equal(result.nativeLamports, null)
    assert.deepEqual(priced, [])
  }
})

test('an incomplete, uninitialized or self-owned token account has no owner shortcut', async () => {
  for (const row of [{ ...info, owner: address }, { ...info, owner: null, delegate: ownerAddress },
    { ...info, owner: 'invalid' }, { ...info, mint: null }, { ...info, state: 'uninitialized' }]) {
    const { result } = await check(token2022, parsed('account', row))
    assert.equal(result.tokenProgramAccount.ownerAddress, undefined)
    assert.equal(result.nativeLamports, null)
  }
})

test('a failed or changed owner lookup keeps independently found wrapped SOL and its coverage warning', async () => {
  for (const [data, replyProgram] of [[null, token2022], [parsed('account', info), tokenProgram], [['', 'base64'], token2022]]) {
    const { result } = await check(token2022, data, {
      replyProgram, missing2022: true, standard: [{ account: { data: parsed('account', info) } }],
    })
    assert.deepEqual(result.tokenProgramAccount, { type: 'other' })
    assert.deepEqual(result.missingBalanceSources, ['token2022'])
    assert.equal(result.tokens.length, 1)
    assert.equal(result.tokens[0].rawAmount, '1000000000')
    assert.equal(result.tokens[0].native, false)
    assert.equal(compareSaleSizes(result.tokens)[0].summary.real.toFixed(2), '19.94')
  }
})

test('a regular wallet keeps its native SOL and needs no owner lookup', async () => {
  const { result, lookups } = await check(systemProgram, null)
  assert.equal(lookups.length, 3)
  assert.equal(result.tokenProgramAccount, undefined)
  assert.equal(result.nativeLamports, '2000000000')
  assert.equal(compareSaleSizes(result.tokens).at(-1).summary.real.toFixed(2), '66.47')
})

test('all five languages distinguish a token account, a mint and an unknown token-program address', () => {
  for (const language of Object.keys(languages)) {
    const copy = messages[language]
    for (const [type, key] of [['account', 'tokenAccountNote'], ['mint', 'tokenMintNote'], ['other', 'tokenProgramNote']]) {
      for (const forCard of [false, true]) {
        const { notes, limited } = walletCoverage({ tokenProgramAccount: { type }, tokens: [] }, language, { forCard })
        assert.ok(copy[key] && copy.enterWalletAddress)
        assert.deepEqual(notes, [copy[key], copy.enterWalletAddress])
        assert.equal(limited, false)
      }
    }
  }
})
