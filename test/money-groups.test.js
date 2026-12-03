import assert from 'node:assert/strict'
import test from 'node:test'
import { CURRENCIES, formatMoney, moneyGroups } from '../utils/display.js'
import { languages, translate } from '../utils/messages.js'

test('close sale estimates keep their cents attached to the last digit group', () => {
  const groups = usd => moneyGroups(usd, 'usd', { usd: 1 })
  assert.deepEqual(groups(100049.85), ['$100,', '049.85'])
  assert.deepEqual(groups(100079.76), ['$100,', '079.76'])
  assert.deepEqual(groups(123456789012.34), ['$123,', '456,', '789,', '012.34'])
})

test('grouping keeps local decimal marks, currency signs and spaces with their digits', () => {
  const es = moneyGroups(1234567.89, 'eur', { eur: 1 }, 'es')
  assert.deepEqual(es, ['1.', '234.', '567,89\u00a0€'])
  const ko = moneyGroups(1234.56, 'krw', { krw: 10 }, 'ko')
  assert.deepEqual(ko, ['₩12,', '346'])
})

test('zero, unavailable and scientific displays stay in one piece', () => {
  for (const [amount, rate, expected] of [
    [0, 1, formatMoney(0, 'usd', { usd: 1 })], [null, 1, 'Unavailable'], [1, 0, 'Unavailable'],
    [1e308, 10, 'Unavailable'], [1e-300, 1e-300, 'Unavailable'],
    [1e24, 1, '$1E24'], [1e-6, 1, '$1E-6'],
  ]) {
    assert.deepEqual(moneyGroups(amount, 'usd', { usd: rate }), [expected])
  }
  for (const lang of Object.keys(languages)) {
    assert.deepEqual(moneyGroups(null, 'usd', {}, lang), [translate(lang, 'unavailable')])
  }
})

test('joining the groups gives the existing amount in every display language and currency', () => {
  for (const language of Object.keys(languages)) {
    for (const currency of CURRENCIES) {
      for (const amount of [0, 1e-9, 0.12345, 100079.76, 9876543210123.45, 1e45]) {
        const rates = { [currency]: 1.23 }
        assert.equal(moneyGroups(amount, currency, rates, language).join(''),
          formatMoney(amount, currency, rates, false, language))
      }
    }
  }
})
