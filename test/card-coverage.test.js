import test from 'node:test'
import assert from 'node:assert/strict'
import { languages, translate } from '../utils/messages.js'
import { walletCoverage } from '../utils/wallet-coverage.js'
import { drawResultCard } from '../utils/result-card.js'

const largeWallet = {
  balancesPartial: true, missingBalanceSources: ['splToken', 'token2022'], skippedAccounts: true,
  partial: true, tokens: Array.from({ length: 600 }, (_, i) => ({ priceRequestFailed: i < 30 })),
  singleUnitOmissions: { supplyOne: 2, unavailable: 1, overLimit: 3 },
  volumePartial: true, volumeCoverage: { found: 0, eligible: 7 }, truncated: true, holdingsCount: 605,
}

test('the card names the failed sources and keeps the price, volume and scan counts separate in each language', () => {
  for (const [language, { locale }] of Object.entries(languages)) {
    const t = (key, values) => translate(language, key, values)
    const sources = new Intl.ListFormat(locale).format([t('splToken'), t('token2022')])
    const card = walletCoverage(largeWallet, language, { forCard: true })
    assert.equal(card.limited, true)
    assert.deepEqual(card.notes, [
      t('cardMissingBalances', { sources }), t('skippedAccounts'),
      t('supplyOne', { count: 2 }), t('supplyUnavailable', { count: 1 }), t('supplyOverLimit', { count: 3 }),
      t('cardPriceFailures', { failed: 30, checked: 600 }),
      t('volumeCoverage', { found: 0, eligible: 7 }), t('truncated', { checked: 600, total: 605 }),
    ])
    const page = walletCoverage(largeWallet, language)
    assert.ok(page.notes.includes(t('missingBalanceSources', { sources, refresh: t('refresh') })))
    assert.ok(page.notes.includes(t('partialPrices')))
  }
})

test('a valid price reply without a listing is outside the price failure count', () => {
  const tokens = [
    { priceRequestFailed: false, hasMarket: true }, { priceRequestFailed: false, hasMarket: false },
    { priceRequestFailed: true, hasMarket: false },
  ]
  const scan = walletCoverage({ partial: true, tokens }, 'en', { forCard: true })
  assert.deepEqual(scan.notes, [translate('en', 'cardPriceFailures', { failed: 1, checked: 3 })])
})

test('the notice names missing prices only when price requests are the only failed check', () => {
  assert.equal(walletCoverage({ partial: true }, 'en').noticeKey, 'missingPrices')
  assert.equal(walletCoverage({ partial: true, singleUnitOmissions: { supplyOne: 1 } }, 'en').noticeKey, 'missingPrices')
  for (const other of [{ volumePartial: true }, { truncated: true },
    { singleUnitOmissions: { unavailable: 1 } }, { singleUnitOmissions: { overLimit: 1 } }]) {
    assert.equal(walletCoverage({ partial: true, ...other }, 'en').noticeKey, 'limited')
  }
})

test('missing volume data has its own title even when the response has no counts', () => {
  const wallet = { volumePartial: true }
  for (const volumeCoverage of [undefined, { found: 0, eligible: 1 }, { found: 2, eligible: 3 }]) {
    const scan = walletCoverage({ ...wallet, volumeCoverage }, 'en')
    assert.equal(scan.noticeKey, 'missingVolume')
    assert.deepEqual(scan.notes, [volumeCoverage ? translate('en', 'volumeCoverage', volumeCoverage) : translate('en', 'partialVolume')])
  }
  for (const extra of [{ truncated: true }, { singleUnitOmissions: { unavailable: 1 } }, { singleUnitOmissions: { overLimit: 1 } }]) {
    assert.equal(walletCoverage({ ...wallet, ...extra }, 'en').noticeKey, 'limited')
  }
})

test('unverified token supplies share one title and keep each reason and count in the details', () => {
  for (const [singleUnitOmissions, expectedNotes] of [
    [{ unavailable: 2 }, [['supplyUnavailable', 2]]],
    [{ overLimit: 3 }, [['supplyOverLimit', 3]]],
    [{ supplyOne: 1, unavailable: 2, overLimit: 3 }, [['supplyOne', 1], ['supplyUnavailable', 2], ['supplyOverLimit', 3]]],
  ]) {
    const scan = walletCoverage({ singleUnitOmissions }, 'en')
    assert.equal(scan.noticeKey, 'unverifiedSupply')
    assert.equal(scan.limited, true)
    assert.deepEqual(scan.notes, expectedNotes.map(([key, count]) => translate('en', key, { count })))
  }
})

test('an incomplete balance check has its own title for unread sources, skipped accounts and older replies', () => {
  const wallet = { balancesPartial: true }
  for (const code of Object.keys(languages)) {
    const t = (key, values) => translate(code, key, values)
    for (const [extra, reason] of [
      [{ missingBalanceSources: ['nativeSol'] }, t('missingBalanceSources', { sources: t('nativeSol'), refresh: t('refresh') })],
      [{ skippedAccounts: true }, t('skippedAccounts')],
      [{}, t('partialBalances')],
    ]) {
      const scan = walletCoverage({ ...wallet, ...extra }, code)
      assert.equal(scan.noticeKey, 'incompleteBalances')
      assert.equal(scan.limited, true)
      assert.deepEqual(scan.notes, [reason])
    }
  }
  for (const extra of [{ partial: true }, { volumePartial: true }, { truncated: true },
    { singleUnitOmissions: { unavailable: 1 } }, { singleUnitOmissions: { overLimit: 1 } }]) {
    assert.equal(walletCoverage({ ...wallet, ...extra }, 'en').noticeKey, 'limited')
  }
})

test('older partial replies explain the limits without inventing missing counts', () => {
  for (const tokens of [[], [{}], [{ priceRequestFailed: true }, {}]]) {
    const wallet = { balancesPartial: true, partial: true, volumePartial: true, truncated: true, tokens }
    const card = walletCoverage(wallet, 'en', { forCard: true })
    assert.deepEqual(card.notes, ['partialBalances', 'cardPartialPrices', 'partialVolume', 'scanStopped']
      .map(key => translate('en', key)))
  }
})

test('only a counted scan limit moves the token count from the details to the screen title', () => {
  const wallet = { truncated: true, tokens: largeWallet.tokens, holdingsCount: 625 }
  const counts = translate('en', 'truncated', { checked: 600, total: 625 })
  const reason = translate('en', 'scanStopped')
  const scan = walletCoverage(wallet, 'en')
  assert.equal(scan.noticeKey, 'scanCount')
  assert.deepEqual(scan.notes, [reason])
  assert.deepEqual(walletCoverage(wallet, 'en', { forCard: true }).notes, [counts])
  for (const extra of [{ partial: true }, { balancesPartial: true }, { volumePartial: true },
    { singleUnitOmissions: { unavailable: 1 } }, { singleUnitOmissions: { overLimit: 1 } }]) {
    const mixed = walletCoverage({ ...wallet, ...extra }, 'en')
    assert.equal(mixed.noticeKey, 'limited')
    assert.ok(mixed.notes.includes(counts))
  }
  for (const extra of [{ holdingsCount: undefined }, { holdingsCount: 599 }, { holdingsCount: 600 },
    { holdingsCount: 625.5 }, { tokens: undefined }]) {
    const unknown = walletCoverage({ ...wallet, ...extra }, 'en')
    assert.equal(unknown.noticeKey, 'limited')
    assert.deepEqual(unknown.notes, [reason])
  }
})

test('a known supply of one is an exclusion and does not turn a complete scan into a warning', () => {
  assert.deepEqual(walletCoverage({ singleUnitOmissions: { supplyOne: 1 } }, 'en', { forCard: true }),
    { notes: [translate('en', 'supplyOne', { count: 1 })], limited: false, noticeKey: null, hasSupplyOmissions: true })
  for (const wallet of [null, { tokens: [] }, { tokens: [{ hasMarket: false, priceRequestFailed: false }] }]) {
    assert.deepEqual(walletCoverage(wallet, 'en', { forCard: true }),
      { notes: [], limited: false, noticeKey: null, hasSupplyOmissions: false })
  }
})

test('the warning panel contains every wrapped reason, even on a card with no sale total', () => {
  for (const language of Object.keys(languages)) {
    const { limited, notes } = walletCoverage(largeWallet, language, { forCard: true })
    const lines = [], rectangles = []
    const ctx = {
      measureText: text => ({ width: [...text].length * 14 }),
      fillText(text, x, y) { lines.push({ text, x, y, height: parseInt(this.font.split(' ')[1]) }) },
      fillRect(x, y, width, height) { rectangles.push({ x, y, width, height }) },
    }
    const canvas = { getContext: () => ctx }
    drawResultCard(canvas, { address: '1'.repeat(32), language, currency: 'usd', share: '25%', coverage: 'Coverage',
      empty: 'No sale estimate', limited, coverageNotes: notes, time: '10:00' })
    const heading = lines.findIndex(line => line.text === translate(language, 'limited'))
    const footer = lines.findIndex(line => line.text.includes('10:00'))
    const panel = rectangles.find(rect => rect.x > 0 && rect.width > canvas.width / 2)
    assert.ok(heading > 0 && footer > heading && panel)
    const reasons = lines.slice(heading + 1, footer)
    assert.equal(reasons.map(line => line.text).join(' '), notes.join(' '))
    for (const line of lines.slice(heading, footer)) {
      assert.ok(line.x >= panel.x && line.x + ctx.measureText(line.text).width <= panel.x + panel.width)
      assert.ok(line.y >= panel.y && line.y + line.height <= panel.y + panel.height)
    }
    assert.ok(panel.y + panel.height < lines[footer].y)
    assert.ok(lines.at(-1).y + lines.at(-1).height < canvas.height)
  }
})
