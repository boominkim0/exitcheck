import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { priceHolding } from '../server/lib/price-holding.js'
import { WSOL_MINT } from '../server/lib/balances.js'

const root = fileURLToPath(new URL('../', import.meta.url))
function demo(...args) {
  const permissions = process.allowedNodeEnvironmentFlags.has('--permission') ? ['--permission', '--allow-fs-read=.'] : []
  const run = spawnSync(process.execPath, [...permissions, 'demo/run.js', ...args], {
    cwd: root, encoding: 'utf8', timeout: 5000,
  })
  if (run.error) throw run.error
  return run
}

test('the default demo merges the sample accounts and excludes the unpriced holding from both totals', () => {
  const { stdout, stderr, status } = demo()
  assert.equal(status, 0, stderr)
  assert.match(stdout, /made-up balances and prices/)
  assert.match(stdout, /Selling 100% of each holding/)
  assert.match(stdout, /100 SAMPLE\nPrice per token\s+\$1\.00\nPool value\s+\$200\.00/)
  assert.match(stdout, /8 UNPRICED\nNo sample price\. Outside both totals\./)
  assert.match(stdout, /Wallet totals \(1 of 2 holdings included\)\nListed value\s+\$100\.00\nEstimated sale\s+\$49\.85\nDifference\s+\$50\.15/)
  assert.match(stdout, /This wallet holds 0 native SOL\./)
})

test('every sale size recalculates the pool estimate for the selected number of tokens', () => {
  for (const [share, unpriced, sale, gap] of [
    [25, 2, '19.94', '5.06'], [50, 4, '33.23', '16.77'],
    [75, 6, '42.73', '32.27'], [100, 8, '49.85', '50.15'],
  ]) {
    const { stdout, stderr, status } = demo(String(share))
    assert.equal(status, 0, stderr)
    assert.ok(stdout.includes(`\n${share} SAMPLE\n`))
    assert.ok(stdout.includes(`\n${unpriced} UNPRICED\n`))
    assert.ok(stdout.includes(`Wallet totals (1 of 2 holdings included)\nListed value      $${share}.00\nEstimated sale    $${sale}\nDifference        $${gap}`))
    assert.ok(stdout.includes(`Token | Below listed value | Share of total difference\nSAMPLE | $${gap} | 100%\n`))
    assert.doesNotMatch(stdout, /^UNPRICED \|/m)
  }
})

test('the demo explains valid input and does not print a sale for an invalid size', () => {
  const help = demo('--help')
  assert.equal(help.status, 0, help.stderr)
  assert.match(help.stdout, /npm run demo -- 25/)
  for (const args of [['-1'], ['abc'], ['25', '50']]) {
    const run = demo(...args)
    assert.equal(run.status, 1)
    assert.equal(run.stdout, '')
    assert.match(run.stderr, /Choose 25, 50, 75 or 100/)
  }
})

test('the offline command compares the listed sale with both example trading volumes', () => {
  for (const [size, local, global] of [['25', '50%', '10%'], ['100', '200%', '40%']]) {
    const { stdout, stderr, status } = demo(size)
    assert.equal(status, 0, stderr)
    assert.ok(stdout.includes([
      'Example market | Traded in 24 hours | Sale as % of volume',
      'Solana pools | $50.00 | ' + local,
      'Global markets | $250.00 | ' + global,
    ].join('\n')))
    assert.equal(stdout.split('Example market').length - 1, 1)
  }
})

test('the documented 25% demo shows two alternatives for the same 25 SAMPLE', () => {
  const { stdout, stderr, status } = demo('25')
  assert.equal(status, 0, stderr)
  assert.ok(stdout.includes([
    'Selling 25 SAMPLE in one pool',
    'Pool | Money in pool | Estimated sale value',
    'Sample pool A | $160.00 | $18.99',
    'Sample pool B | $40.00 | $11.08',
  ].join('\n')))
  assert.match(stdout, /Wallet totals \(1 of 2 holdings included\)\nListed value\s+\$25\.00\nEstimated sale\s+\$19\.94/)
})

test('the offline method table accounts for the whole sample estimate at every size', () => {
  for (const [size, amount] of [['25', '19.94'], ['50', '33.23'], ['75', '42.73'], ['100', '49.85']]) {
    const { stdout, status, stderr } = demo(size)
    assert.equal(status, 0, stderr)
    assert.ok(stdout.includes('Where does this sale estimate come from?\nMethod | Token types | Amount counted\nSolana pool model | 1 | $' + amount + '\n'))
    assert.doesNotMatch(stdout, /^(?:Jupiter quote|Exchange volume model)/m)
  }
})

test('the shared price mapping preserves the native SOL identity and reported zero pool values', () => {
  const sol = { mint: WSOL_MINT, native: true, amount: 2.5 }
  const row = priceHolding(sol, { price_usd: '10', total_reserve_in_usd: '0', volume_usd: { h24: '20' },
    symbol: 'WSOL', coingecko_coin_id: 'wrapped-solana', image_url: 'https://example.invalid/sol.png' }, false)
  assert.deepEqual(row, { ...sol, symbol: 'SOL', name: 'Solana', priceUsd: 10, paperUsd: 25,
    reserveUsd: 0, volume24hUsd: 20, hasMarket: true, cgId: 'solana', priceRequestFailed: false,
    image: 'https://example.invalid/sol.png' })
})

test('the documented token amount command estimates just the requested sample sale', () => {
  const exact = demo('--amount', 'SAMPLE', '10')
  assert.equal(exact.status, 0, exact.stderr)
  assert.match(exact.stdout, /made-up balances and prices/)
  assert.match(exact.stdout, /Selling 10 SAMPLE on Solana\nListed value\s+\$10\.00\nSolana-only estimate\s+\$9\.06\nSolana pool model/)
  const missing = demo('--amount', 'UNPRICED', '2')
  assert.equal(missing.status, 0, missing.stderr)
  assert.match(missing.stdout, /Selling 2 UNPRICED on Solana\nNo estimate · There is no usable price/)
  assert.doesNotMatch(missing.stdout, /\$/)
})

test('the token amount command explains how to fix an invalid amount or symbol', () => {
  for (const [args, message] of [
    [['SAMPLE', '0.0000001'], /multiple of 0\.000001 SAMPLE/],
    [['SAMPLE', '100.000001'], /within your balance/],
    [['SAMPLE', ''], /greater than zero/],
    [['UNKNOWN', '10'], /SAMPLE/],
    [['SAMPLE'], /--amount SAMPLE 10/],
  ]) {
    const run = demo('--amount', ...args)
    assert.equal(run.status, 1)
    assert.match(run.stderr, message)
    assert.equal(run.stdout, '')
  }
})

test('an absent market row keeps its unknown values and its request status', () => {
  const holding = { mint: WSOL_MINT, native: false, amount: 2 }
  for (const failed of [true, false]) {
    assert.deepEqual(priceHolding(holding, undefined, failed), { ...holding, symbol: 'So11…', name: 'Unknown token',
      image: null, priceUsd: null, paperUsd: null, reserveUsd: null, volume24hUsd: null,
      hasMarket: false, priceRequestFailed: failed, cgId: undefined })
  }
})
