import test from 'node:test'
import assert from 'node:assert/strict'
import { usdRates, formatAmount, formatMoney, formatPercent } from '../utils/display.js'

test('cross-rates divide by the USDC price in dollars, including during a depeg', () => {
  const rates = usdRates({ usd: '0.8', eur: 0.72, krw: 800, gbp: 0, cad: -1, myr: Infinity })
  assert.equal(rates.usd, 1)
  assert.equal(rates.krw, 1000)
  assert.equal(formatMoney(2, 'eur', rates), '€1.80')
  assert.equal(formatMoney(2, 'krw', rates), '₩2,000')
  assert.equal(rates.gbp, undefined)
  assert.equal(rates.cad, undefined)
  assert.equal(rates.myr, undefined)
})

test('incomplete FX data never relabels dollars as foreign currency', () => {
  for (const usd of [undefined, NaN, Infinity, 0, -1, '']) {
    const rates = usdRates({ usd, krw: 1350 })
    assert.deepEqual(rates, { usd: 1 })
    assert.equal(formatMoney(25, 'krw', rates), 'Unavailable')
  }
})

test('amounts keep the distinction between missing, zero, dust, and huge values', () => {
  assert.equal(formatMoney(null, 'usd', { usd: 1 }), 'Unavailable')
  assert.match(formatMoney(0, 'usd', { usd: 1 }), /^\$0(?:\.0+)?$/)
  for (const n of [1e-250, 1e250]) {
    assert.match(formatMoney(n, 'jpy', { jpy: 4 }), /4E/)
    assert.match(formatAmount(n), /1E/)
  }
  assert.match(formatMoney(0.001, 'krw', { krw: 1 }), /0\.001/)
  assert.equal(formatMoney(1e308, 'krw', { krw: 1000 }), 'Unavailable')
  assert.equal(formatAmount(Infinity), 'Unavailable')
  assert.equal(formatPercent(0.00001), '<0.1%')
  assert.equal(formatPercent(0.99999), '>99.9%')
  assert.equal(formatPercent(1), '100%')
})
