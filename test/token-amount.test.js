import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { makePracticeWallet } from '../demo/practice-wallet.js'
import { decimalSeparator, formatMoney } from '../utils/display.js'
import { canCheckTokenAmount, estimateTokenAmount, exitForPortion, summarize } from '../utils/exitmath.js'

const fixture = JSON.parse(readFileSync(new URL('../demo/wallet.json', import.meta.url), 'utf8'))
const { tokens } = makePracticeWallet(fixture)
const sample = tokens.find(token => token.symbol === 'SAMPLE')
const usd = value => formatMoney(value, 'usd', { usd: 1 })

test('an exact sale of 10 SAMPLE can be tried alongside the 25% wallet estimate', () => {
  const before = summarize(tokens, 0.25)
  const { sale } = estimateTokenAmount(sample, '10')
  assert.equal(sale.rawAmount, '10000000')
  assert.equal(usd(sale.value), '$10.00')
  assert.equal(usd(sale.received), '$9.06')
  assert.equal(sale.quotedUsd, null)
  assert.equal(usd(before.real), '$19.94')
  assert.deepEqual(summarize(tokens, 0.25), before)
})

test('the smallest unit is accepted and invalid amounts never turn into a rounded sale', () => {
  for (const input of ['.000001', ' 0.000001 ', '0000.000001000']) {
    assert.equal(estimateTokenAmount(sample, input).sale.rawAmount, '1')
  }
  for (const input of ['0', '-1', '+1', '.', '1e1', '1.2.3', '1 0', '1,000', 'Infinity', '0x10']) {
    assert.deepEqual(estimateTokenAmount(sample, input), { error: 'exactInvalid' }, input)
  }
  assert.deepEqual(estimateTokenAmount(sample, ' '), {})
  assert.deepEqual(estimateTokenAmount(sample, '0.0000001'), { error: 'exactPrecision' })
  for (const input of ['100.000001', '9'.repeat(1000)]) {
    assert.deepEqual(estimateTokenAmount(sample, input), { error: 'exactOver' })
  }
})

test('each display language accepts its decimal separator and rejects grouped numbers', () => {
  for (const [language, decimal] of [['en', '.'], ['ko', '.'], ['es', ','], ['pt', ','], ['vi', ',']]) {
    assert.equal(decimalSeparator(language), decimal)
    const other = decimal === ',' ? '.' : ','
    const check = text => estimateTokenAmount(sample, text, decimal)
    assert.equal(check('12' + decimal + '34').sale.rawAmount, '12340000')
    assert.equal(check('1' + other + '000' + decimal + '25').error, 'exactInvalid')
    assert.equal(check('1' + other + '000').error, 'exactInvalid')
  }
})

test('one base unit distinguishes an exact Jupiter quote, a smaller pool sale and an oversell', () => {
  const token = { ...sample, rawAmount: '9007199254740993', amount: 9007199254.740993,
    paperUsd: 9007199254.740993, quote: { receivedUsd: 77 }, globalVolume24hUsd: 1e15 }
  const full = estimateTokenAmount(token, '9007199254.740993').sale
  assert.equal(full.rawAmount, token.rawAmount)
  assert.equal(full.received, 77)
  assert.equal(full.quotedUsd, 77)
  const smaller = estimateTokenAmount(token, '9007199254.740992').sale
  assert.equal(smaller.rawAmount, '9007199254740992')
  assert.equal(smaller.quotedUsd, null)
  assert.equal(smaller.via, 'dex')
  assert.equal(usd(smaller.received), '$99.70')
  assert.equal(estimateTokenAmount(token, '9007199254.740994').error, 'exactOver')
})

test('missing data, zero liquidity, a zero quote and a capped quote give distinct results', () => {
  const estimate = (patch, amount = '100') => estimateTokenAmount({ ...sample, ...patch }, amount).sale
  const noPool = { reserveUsd: null, quote: { receivedUsd: 125 } }
  const partial = estimate(noPool, '10')
  assert.equal(partial.via, 'none')
  assert.equal(partial.excludedListedUsd, 10)
  assert.equal(estimate({ reserveUsd: 0 }, '10').via, 'dex')
  assert.equal(estimate({ reserveUsd: 0 }, '10').received, 0)
  assert.equal(estimate(noPool).quotedUsd, 125)
  assert.equal(estimate(noPool).received, 100)
  assert.equal(estimate({ reserveUsd: null, quote: { receivedUsd: 0 } }).quotedUsd, 0)
  const noPrice = estimateTokenAmount(tokens.find(token => token.symbol === 'UNPRICED'), '2').sale
  assert.equal(noPrice.via, 'none')
  assert.equal(noPrice.excludedListedUsd, null)
})

test('whole-token amounts agree with the existing Solana estimate at each available wallet size', () => {
  for (let count = 2; count <= 32; count++) {
    const token = { ...sample, rawAmount: String(count), amount: count, decimals: 0, paperUsd: count,
      quote: { receivedUsd: 0.5 }, globalVolume24hUsd: null }
    assert.equal(estimateTokenAmount(token, '1.5').error, 'exactPrecision')
    for (const share of [0.25, 0.5, 0.75, 1]) {
      const walletSale = exitForPortion(token, share)
      if (walletSale.belowUnit) continue
      const exact = estimateTokenAmount(token, walletSale.rawAmount + '.00').sale
      assert.equal(exact.received, walletSale.received)
      assert.equal(exact.quotedUsd, walletSale.quotedUsd)
    }
  }
})

test('restricted tokens and responses without a usable exact balance do not offer an amount check', () => {
  for (const patch of [{ nonTransferable: true }, { rawAmount: undefined }, { rawAmount: '0' },
    { rawAmount: '-2' }, { rawAmount: '1e6' }, { decimals: undefined }, { decimals: 256 }]) {
    const token = { ...sample, ...patch }
    assert.equal(canCheckTokenAmount(token), false)
    assert.deepEqual(estimateTokenAmount(token, '1'), { error: 'unavailable' })
  }
})
