import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { makePracticeWallet } from '../demo/practice-wallet.js'
import { formatPoolSaleLimit } from '../utils/display.js'
import { estimateExit, poolSaleLimit } from '../utils/exitmath.js'

const root = new URL('../', import.meta.url)
const sample = JSON.parse(readFileSync(new URL('demo/wallet.json', root), 'utf8'))
const { tokens: [holding, unpriced] } = makePracticeWallet(sample)

test('the practice limit meets 90% before rounding money, and one more base unit misses', () => {
  const result = poolSaleLimit(holding)
  assert.deepEqual(result, { rawAmount: '10777777', fullHolding: false })
  for (const [extra, qualifies] of [[0, true], [1, false]]) {
    const listed = (Number(result.rawAmount) + extra) / 1e6 * holding.priceUsd
    assert.equal(estimateExit(listed, holding.reserveUsd).received / listed >= 0.9, qualifies)
  }
})

test('the largest lot agrees with checking every tradable size in small wallets', () => {
  for (const decimals of [0, 1, 2]) {
    for (const priceUsd of [0.01, 1.25, 9.7]) {
      for (const reserveUsd of [0, 0.5, 18, 220]) {
        for (const units of [1, 3, 19, 101]) {
          let largest = 0
          for (let n = 1; n <= units; n++) {
            const value = n / 10 ** decimals * priceUsd
            const ratio = estimateExit(value, reserveUsd).received / value
            if (ratio >= 0.9 - Number.EPSILON) largest = n
          }
          const token = { ...holding, rawAmount: String(units), decimals, priceUsd, reserveUsd }
          assert.deepEqual(poolSaleLimit(token), { rawAmount: String(largest), fullHolding: largest === units })
        }
      }
    }
  }
})

test('an exact threshold above the safe integer range includes equality and retains the last base unit', () => {
  // A $180 pool pays exactly $8.73 on a sale listed at $9.70.
  const boundary = 9700000000000000000n
  for (const offset of [-1n, 0n, 1n]) {
    const token = { ...holding, decimals: 18, reserveUsd: 180, rawAmount: String(boundary + offset) }
    assert.deepEqual(poolSaleLimit(token), {
      rawAmount: String(offset < 0n ? boundary - 1n : boundary), fullHolding: offset <= 0n,
    })
  }
})

test('scientific-notation prices and reserves keep their decimal scale', () => {
  for (const [reserveUsd, priceUsd] of [[1.8e-280, 1e-281], [1.8e300, 1e299]]) {
    assert.deepEqual(poolSaleLimit({ ...holding, reserveUsd, priceUsd }), { rawAmount: '970000', fullHolding: false })
  }
  assert.deepEqual(poolSaleLimit({ ...holding, decimals: 255, reserveUsd: 1e300, priceUsd: 1e-250 }),
    { rawAmount: holding.rawAmount, fullHolding: true })
  assert.equal(poolSaleLimit({ ...holding, reserveUsd: 1e-300, priceUsd: 1e250 }).rawAmount, '0')
})

test('a known empty pool and an unaffordable whole unit differ from an unavailable estimate', () => {
  for (const token of [{ ...holding, reserveUsd: 0 }, { ...holding, decimals: 0, priceUsd: 11 }]) {
    assert.deepEqual(poolSaleLimit(token), { rawAmount: '0', fullHolding: false })
    assert.match(formatPoolSaleLimit(token), /smallest unit of SAMPLE/)
  }
  for (const fields of [{ reserveUsd: null }, { priceUsd: 0 }, { hasMarket: false }, { nonTransferable: true },
    { rawAmount: undefined }, { rawAmount: '1.2' }, { rawAmount: '0' }, { decimals: -1 }, { decimals: 256 }]) {
    assert.equal(poolSaleLimit({ ...holding, ...fields }), null)
  }
  assert.match(formatPoolSaleLimit(unpriced), /UNPRICED.*price, pool value and exact balance/)
})

test('wallet quotes and exchange volume cannot enlarge a pool-only limit', () => {
  const quoted = { ...holding, reserveUsd: 0, quote: { receivedUsd: 100 }, globalVolume24hUsd: 1e12 }
  assert.equal(poolSaleLimit(quoted).rawAmount, '0')
  assert.equal(poolSaleLimit({ ...quoted, reserveUsd: undefined }), null)
  assert.equal(formatPoolSaleLimit({ ...quoted, reserveUsd: 2000 }), 'All 100 SAMPLE in this wallet.')
})

test('the offline demo reports the same one-sale limit alongside two different wallet totals', () => {
  for (const [size, total] of [['100', '49.85'], ['25', '19.94']]) {
    const output = execFileSync(process.execPath, ['demo/run.js', size], { cwd: root, encoding: 'utf8' })
    assert.ok(output.includes('Wallet totals (1 of 2 holdings included)'))
    assert.ok(output.includes('Estimated sale    $' + total))
    assert.ok(output.includes('How much could I sell for at least 90% of its listed value?\nUp to 10.777777 SAMPLE in one sale.'))
    assert.match(output, /UNPRICED.*price, pool value and exact balance/)
  }
})
