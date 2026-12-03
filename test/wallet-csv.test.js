import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { makePracticeWallet } from '../demo/practice-wallet.js'
import { compareSaleSizes } from '../utils/exitmath.js'
import { messages } from '../utils/messages.js'
import { walletCsv } from '../utils/wallet-csv.js'

const sample = JSON.parse(readFileSync(new URL('../demo/wallet.json', import.meta.url), 'utf8'))
const practice = makePracticeWallet(sample)
const live = { address: '1'.repeat(31) + '9', fetchedAt: '2026-01-03T10:00:00+09:00' }
const listed = 'Listed in total (USD)', solana = 'Solana estimate (USD)', estimated = 'Sale estimate (USD)'
const outside = 'Listed outside total (USD)', excluded = 'Reason excluded', quantity = 'Selected quantity'

// Read quoted cells across line breaks and reject any bytes outside a record.
function parseRows(csv) {
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n)/gy
  const records = []
  let row = []
  while (field.lastIndex < csv.length) {
    const match = field.exec(csv)
    assert.ok(match, 'expected a complete CSV cell')
    row.push(match[1] === undefined ? match[2] : match[1].replaceAll('""', '"'))
    if (match[3] === '\r\n') { records.push(row); row = [] }
  }
  const [headers, ...data] = records
  assert.equal(new Set(headers).size, headers.length)
  return data.map(cells => {
    assert.equal(cells.length, headers.length)
    return Object.fromEntries(headers.map((header, i) => [header, cells[i]]))
  })
}

function rowsAt(wallet, portion) {
  const sale = compareSaleSizes(wallet.tokens).find(sale => sale.portion === portion)
  return parseRows(walletCsv(wallet, sale))
}

function token(amount, changes = {}) {
  return { ...practice.tokens[0], rawAmount: String(amount), decimals: 0, amount, priceUsd: 1,
    paperUsd: amount, globalVolume24hUsd: null, ...changes }
}

test('the practice file accounts for both tokens at the selected sale size', () => {
  const sampleFile = readFileSync(new URL('../docs/practice-25pct-usd.csv', import.meta.url), 'utf8')
  const quarter = compareSaleSizes(practice.tokens).find(sale => sale.portion === 0.25)
  assert.equal(sampleFile, '\uFEFF' + walletCsv(practice, quarter))
  for (const [portion, units, payout] of [[0.25, 25, '19.94'], [1, 100, '49.85']]) {
    const rows = rowsAt(practice, portion)
    assert.deepEqual(rows.map(r => r.Symbol), ['SAMPLE', 'UNPRICED'])
    const [sample, missing] = rows
    assert.equal(sample[quantity], String(units))
    assert.equal(sample[listed], String(units))
    assert.equal(sample[estimated], payout)
    assert.equal(sample[solana], payout)
    assert.equal(sample.Method, messages.en.methodPool)
    assert.equal(sample[outside], '')
    assert.equal(sample[excluded], '')
    assert.equal(missing[quantity], String(8 * portion))
    assert.equal(missing[excluded], messages.en.practiceMissingPrice)
    for (const column of [listed, solana, estimated, outside, 'Method']) assert.equal(missing[column], '')
    for (const row of rows) {
      assert.equal(row.Wallet, 'Practice wallet')
      assert.equal(row['Sale size (%)'], String(portion * 100))
      assert.equal(row['Last successful check (UTC)'], '')
    }
  }
})

test('a shared market and a capped Jupiter quote use exactly the amounts counted by the wallet', () => {
  const tokens = [60, 40].map((amount, i) => token(amount, {
    mint: '1'.repeat(31) + (i + 2), symbol: 'SAME', cgId: 'shared', reserveUsd: 0, globalVolume24hUsd: 400,
  }))
  tokens.push(token(10, { mint: '1'.repeat(31) + '4', quote: { receivedUsd: 15 } }))
  const rows = rowsAt({ ...live, tokens }, 1)
  assert.deepEqual(rows.map(r => r['Token address']), tokens.map(t => t.mint))
  assert.deepEqual(rows.map(r => r.Method), [messages.en.methodExchange, messages.en.methodExchange, messages.en.methodJupiter])
  assert.deepEqual(rows.map(r => Number(r[estimated]).toFixed(2)), ['29.91', '19.94', '10.00'])
  assert.deepEqual(rows.map(r => r[solana]), ['0', '0', '10'])
})

test('known zero, blocked transfers, a full-size-only quote and failed prices stay distinct', () => {
  const wallet = { ...live, tokens: [
    token(12, { reserveUsd: 0 }), token(12, { nonTransferable: true }),
    token(12, { reserveUsd: null, quote: { receivedUsd: 8 } }), token(3),
    { ...practice.tokens[1], priceRequestFailed: true },
  ] }
  const rows = rowsAt(wallet, 0.25)
  assert.deepEqual(rows.map(r => r[estimated]), ['0', '', '', '', ''])
  assert.deepEqual(rows.map(r => r[outside]), ['', '3', '3', '', ''])
  assert.deepEqual(rows.map(r => r[excluded]), ['', messages.en.reasonNonTransferable, messages.en.smallerQuoteNoPool,
    messages.en.belowUnit, messages.en.reasonFailed])
  assert.equal(rows[3][quantity], '0')
  assert.equal(rowsAt(wallet, 1)[2][estimated], '8')
})

test('large and tiny token quantities keep every unit and older results keep their available precision', () => {
  const wallet = { ...live, tokens: [
    token(1, { rawAmount: '9007199254740995', decimals: 4 }),
    token(1, { rawAmount: '1', decimals: 255 }),
    token(1234567.25, { rawAmount: undefined, decimals: undefined }),
  ] }
  assert.deepEqual(rowsAt(wallet, 1).map(r => r[quantity]), ['900719925474.0995', '0.' + '0'.repeat(254) + '1', '1234567.25'])
  assert.equal(rowsAt(wallet, 0.5)[0][quantity], '450359962737.0497')
})

test('quotes, Unicode, line breaks and formula-like symbols stay in one literal cell', () => {
  const symbols = ['동전, "봄"\r\n둘', '=SAMPLE', ' \t+SAMPLE', '@SAMPLE', '-SAMPLE', '\tSAMPLE', '＝SAMPLE']
  const wallet = { ...live, tokens: symbols.map(symbol => token(1, { symbol })) }
  const csv = walletCsv(wallet, compareSaleSizes(wallet.tokens)[3])
  assert.ok(csv.includes('"동전, ""봄""\r\n둘",'))
  assert.deepEqual(parseRows(csv).map(r => r.Symbol), [symbols[0], ...symbols.slice(1).map(s => "'" + s)])
})

test('each row carries the last successful check and omissions without the full wallet address', () => {
  const wallet = { ...live, tokens: [token(1), token(2)], holdingsCount: 610, truncated: true,
    balancesPartial: true, missingBalanceSources: ['token2022'] }
  const csv = walletCsv(wallet, compareSaleSizes(wallet.tokens)[0])
  assert.ok(!csv.includes(live.address))
  for (const row of parseRows(csv)) {
    assert.equal(row.Wallet, '1111…1119')
    assert.equal(row['Last successful check (UTC)'], '2026-01-03T01:00:00.000Z')
    assert.match(row['Scan notes'], /Token-2022/)
    assert.match(row['Scan notes'], /2.*610/)
  }
})

test('summing every exported row of a 600-token wallet reproduces the four sale summaries', () => {
  const tokens = Array.from({ length: 600 }, (_, i) => token(i + 1, {
    mint: 'fixture-' + i, reserveUsd: i % 13 === 0 ? null : (i + 1) / 3,
    cgId: 'market-' + i % 5, globalVolume24hUsd: 400, nonTransferable: i % 29 === 0,
  }))
  const wallet = { ...live, tokens }
  for (const sale of compareSaleSizes(tokens)) {
    const rows = parseRows(walletCsv(wallet, sale))
    assert.equal(rows.length, 600)
    assert.deepEqual(rows.map(r => r['Token address']), tokens.map(t => t.mint))
    assert.equal(rows.filter(r => r[estimated] !== '').length, sale.included)
    const sum = column => rows.reduce((value, row) => value + Number(row[column]), 0)
    assert.equal(sum(listed), sale.summary.paper)
    assert.equal(sum(solana), sale.summary.onchainReceived)
    assert.equal(sum(estimated), sale.summary.real)
    assert.equal(sum(outside), sale.summary.excludedListedUsd)
  }
})
