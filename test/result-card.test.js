import test from 'node:test'
import assert from 'node:assert/strict'
import { drawResultCard } from '../utils/result-card.js'
import { languages, translate } from '../utils/messages.js'

function textOnCard(overrides) {
  const lines = []
  const ctx = {
    fillRect() {},
    measureText(text) { return { width: text.length * 10 } },
    fillText(text) { lines.push(text) },
  }
  const address = '6QJzieMYfp7yr3EdrePaQoG3Ghxs2wM98xSLRu8Xh56U'
  drawResultCard({ getContext: () => ctx }, {
    language: 'ko', address, currency: 'krw', share: '25%', time: '12:00',
    listed: '₩100', estimated: '₩49', coverage: '1 / 2', ...overrides,
  })
  return lines.join(' ')
}

test('PNG text uses the chosen language, size and currency and masks the wallet', () => {
  const text = textOnCard({ limited: true })
  for (const label of ['예상 수령액', '6QJz…h56U', '25%', 'KRW', '₩100', '₩49', '1 / 2', '일부 정보만 확인됨']) {
    assert.ok(text.includes(label), label)
  }
  assert.ok(!text.includes('ieMY'))
})

test('a result without market data does not draw a misleading sale total', () => {
  const text = textOnCard({ empty: 'No market data' })
  assert.ok(text.includes('No market data'))
  assert.ok(!text.includes('₩100') && !text.includes('₩49'))
})

test('practice cards label the figures as made up in every language and omit the live check time', () => {
  for (const language of Object.keys(languages)) {
    const text = textOnCard({ practice: true, language, address: undefined, time: 'LIVE_TIME',
      listed: '$25.00', estimated: '$19.94', currency: 'usd' })
    assert.ok(text.includes(translate(language, 'practiceWallet')))
    assert.ok(text.includes(translate(language, 'practiceData')))
    for (const label of ['$19.94', '$25.00', '25%', 'USD']) assert.ok(text.includes(label))
    assert.ok(!text.includes('LIVE_TIME') && !text.includes('undefined'))
  }
})

test('a PNG after a failed refresh labels the last successful time in the selected language', () => {
  for (const language of Object.keys(languages)) {
    const time = '2026-01-01 08:00'
    const failed = textOnCard({ language, time, refreshFailed: true })
    const fresh = textOnCard({ language, time })
    assert.ok(failed.includes(translate(language, 'refreshFailedAt', { time })))
    assert.ok(fresh.includes(translate(language, 'checkedAt', { time })))
    assert.ok(!fresh.includes(translate(language, 'refreshFailedAt', { time })))
  }
})

test('the PNG keeps the known listed value outside the totals even when no sale can be estimated', () => {
  const note = 'Priced holdings outside both totals (1) · Listed value $30.00'
  for (const empty of ['', 'No sale estimate']) {
    const text = textOnCard({ language: 'en', currency: 'usd', coverage: 'Coverage', empty, excludedListedNote: note })
    assert.ok(text.includes('Coverage ' + note))
    assert.equal(text.includes('Estimated sale value'), !empty)
  }
  assert.ok(!textOnCard({ language: 'en', excludedListedNote: '' }).includes('outside both totals'))
})

test('a card with an exchange estimate labels both amounts, even a zero Solana estimate', () => {
  const text = textOnCard({ language: 'en', currency: 'usd', listed: '$100.00',
    onchain: '$0.00', estimated: '$79.76' })
  assert.ok(text.includes('Listed value $100.00 Solana-only estimate $0.00 Estimate with exchanges $79.76'))
})

test('a card for a Solana-only sale keeps a single sale estimate', () => {
  const text = textOnCard({ language: 'en', currency: 'usd', estimated: '$49.85' })
  assert.ok(text.includes('Estimated sale value $49.85'))
  assert.ok(!text.includes('Estimate with exchanges'))
  assert.ok(!text.includes('Solana-only estimate'))
})
