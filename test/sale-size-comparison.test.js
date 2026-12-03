import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { collectBalances } from '../server/lib/balances.js'
import { priceHolding } from '../server/lib/price-holding.js'
import { formatMoney, formatPercent } from '../utils/display.js'
import { compareSaleSizes } from '../utils/exitmath.js'

const poolToken = { hasMarket: true, paperUsd: 100, reserveUsd: 200 }

test('the four choices compare proceeds with the listed value of just the tokens sold', () => {
  const sample = JSON.parse(readFileSync(new URL('../demo/wallet.json', import.meta.url), 'utf8'))
  const { holdings } = collectBalances(sample.lamports, sample.tokenAccounts)
  const tokens = holdings.map(holding => priceHolding(holding,
    sample.marketAttributes.find(row => row.address === holding.mint), false))
  const choices = compareSaleSizes(tokens)
  const money = usd => formatMoney(usd, 'usd', { usd: 1 })
  assert.equal(holdings.length, 2)
  assert.deepEqual(choices.map(({ portion, included, summary, shareOfListed }) =>
    [portion, included, money(summary.paper), money(summary.real), formatPercent(shareOfListed)]), [
    [0.25, 1, '$25.00', '$19.94', '79.8%'],
    [0.50, 1, '$50.00', '$33.23', '66.5%'],
    [0.75, 1, '$75.00', '$42.73', '57%'],
    [1.00, 1, '$100.00', '$49.85', '49.9%'],
  ])
})

test('the comparison counts holdings separately when one has only a full-size quote', () => {
  const quoted = { hasMarket: true, paperUsd: 200, reserveUsd: null, quote: { receivedUsd: 190 } }
  const choices = compareSaleSizes([poolToken, quoted])
  assert.deepEqual(choices.map(sale => sale.included), [1, 1, 1, 2])
  assert.deepEqual(choices.map(sale => sale.summary.paper), [25, 50, 75, 300])
  assert.equal(choices[0].summary.real, 19.94)
  assert.equal(choices[3].summary.real, 239.85)
  assert.equal(choices[3].shareOfListed, 239.85 / 300)
})

test('a choice without an estimate stays distinct from an estimated sale of zero', () => {
  const quotedZero = { hasMarket: true, paperUsd: 100, reserveUsd: null, quote: { receivedUsd: 0 } }
  const choices = compareSaleSizes([quotedZero])
  assert.deepEqual(choices.map(sale => [sale.included, sale.shareOfListed]),
    [[0, null], [0, null], [0, null], [1, 0]])
  assert.ok(compareSaleSizes([]).every(sale => sale.included === 0 && sale.shareOfListed === null))
})

test('the percentage uses the exchange estimate when it is included in the wallet total', () => {
  for (const sale of compareSaleSizes([{ ...poolToken, reserveUsd: 0, globalVolume24hUsd: 10000 }])) {
    assert.equal(sale.summary.byGrade.exchange.count, 1)
    assert.ok(sale.summary.real > 0)
    assert.equal(sale.shareOfListed, sale.summary.byGrade.exchange.real / sale.summary.paper)
  }
})

test('a listed total outside the numeric range has no percentage even if proceeds are finite', () => {
  const huge = { ...poolToken, paperUsd: Number.MAX_VALUE }
  const choices = compareSaleSizes([huge, huge])
  assert.equal(choices[3].included, 2)
  assert.equal(choices[3].summary.paper, null)
  assert.ok(Number.isFinite(choices[3].summary.real))
  assert.equal(choices[3].shareOfListed, null)
})
