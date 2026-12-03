import test from 'node:test'
import assert from 'node:assert/strict'
import { readWalletBalances, WSOL_MINT } from '../server/lib/balances.js'
import { balanceWarnings, languages, messages } from '../utils/messages.js'

const owner = '11111111111111111111111111111112'
const mint2022 = '11111111111111111111111111111113'
const tokenProgram = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const token2022Program = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

function account(mint, amount, decimals, state = 'initialized') {
  const info = { mint, state, tokenAmount: { amount, decimals } }
  return { account: { data: { parsed: { info } } } }
}

const balances = {
  nativeSol: '9007199254740993',
  splToken: [account(WSOL_MINT, '7', 9)],
  token2022: [account(mint2022, '30', 1)],
}

async function check(missing, values = balances) {
  const calls = []
  const result = await readWalletBalances(owner, async (method, params) => {
    calls.push([method, params])
    const sourceByProgram = { [tokenProgram]: 'splToken', [token2022Program]: 'token2022' }
    const source = method === 'getAccountInfo' ? 'nativeSol' : sourceByProgram[params[1].programId]
    if (missing.includes(source)) throw new Error('Local fixture failure')
    if (source === 'nativeSol') return { owner: '1'.repeat(32), lamports: values.nativeSol }
    return values[source]
  })
  assert.deepEqual(calls, [
    ['getAccountInfo', [owner, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]],
    ['getTokenAccountsByOwner', [owner, { programId: tokenProgram }, { encoding: 'jsonParsed' }]],
    ['getTokenAccountsByOwner', [owner, { programId: token2022Program }, { encoding: 'jsonParsed' }]],
  ])
  return result
}

const cases = [
  // Missing sources, surviving SOL base units (native plus wrapped), surviving Token-2022 base units.
  [[], '9007199254741000', '30'],
  [['nativeSol'], '7', '30'],
  [['splToken'], '9007199254740993', '30'],
  [['token2022'], '9007199254741000', null],
  [['nativeSol', 'splToken'], null, '30'],
  [['nativeSol', 'token2022'], '7', null],
  [['splToken', 'token2022'], '9007199254740993', null],
]

for (const [missing, solUnits, tokenUnits] of cases) {
  test('wallet balances with ' + (missing.join(' and ') || 'nothing') + ' missing', async () => {
    const result = await check(missing)
    assert.deepEqual(result.missingBalanceSources, missing)
    assert.equal(result.nativeLamports, missing.includes('nativeSol') ? null : balances.nativeSol)
    assert.equal(result.partial, missing.length > 0)
    assert.equal(result.skippedAccounts, false)
    const expected = []
    if (solUnits) expected.push([WSOL_MINT, solUnits, !missing.includes('nativeSol')])
    if (tokenUnits) expected.push([mint2022, tokenUnits, false])
    assert.deepEqual(result.holdings.map(h => [h.mint, h.rawAmount, h.native]), expected)
  })
}

test('three failed lookups produce no wallet result', async () => {
  assert.equal(await check(['nativeSol', 'splToken', 'token2022']), null)
})

test('confirmed zero balances stay distinct from an empty result with a missing source', async () => {
  const empty = { nativeSol: '0', splToken: [], token2022: [] }
  const partial = await check(['splToken'], empty)
  assert.deepEqual(partial.holdings, [])
  assert.deepEqual(partial.missingBalanceSources, ['splToken'])
  assert.equal(partial.partial, true)
  const refreshed = await check([], empty)
  assert.deepEqual(refreshed, { holdings: [], nativeLamports: '0', partial: false, missingBalanceSources: [], skippedAccounts: false })
})

test('excluded accounts and a failed lookup get separate warnings', async () => {
  const values = { ...balances, token2022: [
    null, account(mint2022, '900', 1, 'frozen'), account(mint2022, '30', 1),
  ] }
  for (const missing of [[], ['splToken']]) {
    const result = await check(missing, values)
    assert.equal(result.holdings.find(h => h.mint === mint2022).rawAmount, '30')
    assert.equal(result.skippedAccounts, true)
    assert.equal(result.partial, true)
    assert.deepEqual(result.missingBalanceSources, missing)
    const warnings = balanceWarnings({ ...result, balancesPartial: result.partial }, 'en')
    assert.equal(warnings.length, missing.length + 1)
    assert.equal(warnings.at(-1), messages.en.skippedAccounts)
    if (missing.length) assert.match(warnings[0], /standard tokens \(SPL Token\)/)
  }
})

test('every language names only the failed balance checks and its refresh button', () => {
  const wallet = { balancesPartial: true, missingBalanceSources: ['nativeSol', 'token2022'] }
  for (const language of Object.keys(languages)) {
    const [note] = balanceWarnings(wallet, language)
    const copy = messages[language]
    for (const label of [copy.nativeSol, copy.token2022, copy.refresh]) assert.ok(note.includes(label))
    assert.ok(!note.includes(copy.splToken))
    assert.ok(!note.includes('{'))
  }
})

test('older partial responses keep their warning and complete balances show none', () => {
  assert.deepEqual(balanceWarnings({ balancesPartial: true }, 'en'), [messages.en.partialBalances])
  assert.deepEqual(balanceWarnings({ balancesPartial: false, partial: true }, 'en'), [])
})
