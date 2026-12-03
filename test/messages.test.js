import test from 'node:test'
import assert from 'node:assert/strict'
import { languages, messages, translate } from '../utils/messages.js'
import { formatMoney, formatAmount, formatPercent } from '../utils/display.js'

const codes = ['en', 'ko', 'es', 'pt', 'vi']
const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()

test('every language has every English message and its placeholders', () => {
  const keys = Object.keys(messages.en).sort()
  assert.deepEqual(Object.keys(languages), codes)
  assert.deepEqual(Object.keys(messages), codes)
  for (const code of codes) {
    assert.deepEqual(Object.keys(messages[code]).sort(), keys, code)
    for (const key of keys) {
      const value = messages[code][key]
      assert.equal(typeof value, 'string', code + '.' + key)
      assert.ok(value.trim(), code + '.' + key)
      assert.deepEqual(placeholders(value), placeholders(messages.en[key]), code + '.' + key)
    }
  }
})

test('translations can reorder variables and keep data from becoming template text', () => {
  const values = { share: '25%', amount: '2', symbol: '{money}', money: '$4' }
  assert.equal(translate('ko', 'basis', values), '{money} 2개를 팔 때 약 $4예요.')
  assert.equal(translate('en', 'listedPart', values), 'Listed value of 25% of each included token')
})

test('formatters follow the display language for both numbers and missing data', () => {
  for (const code of codes) {
    const locale = languages[code].locale
    assert.equal(formatMoney(123.45, 'eur', { eur: 1 }, false, code),
      new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(123.45))
    assert.equal(formatAmount(12.5, code), new Intl.NumberFormat(locale).format(12.5))
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
    assert.equal(formatPercent(0.0002, code), '<' + percent.format(0.001))
    assert.equal(formatMoney(null, 'usd', { usd: 1 }, false, code), messages[code].unavailable)
    assert.equal(formatAmount(null, code), messages[code].unavailable)
    assert.equal(formatPercent(null, code), messages[code].unavailable)
  }
})
