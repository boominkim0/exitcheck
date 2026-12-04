import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { makeReplies, sampleMint } from '../demo/replay-replies.js'
import { jupiterSellQuote } from '../server/utils/jupiter.ts'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
function replay(args = [], flags = []) {
  const run = spawnSync(process.execPath, [...flags, '--permission', '--allow-fs-read=.', 'demo/replay.js', ...args], {
    cwd: root, encoding: 'utf8', timeout: 5000,
    env: { SOLANA_RPC_URL: 'invalid-local-setting', COINGECKO_REQUESTS_PER_MINUTE: '1' },
  })
  if (run.error) throw run.error
  return run
}

test('the README replay runs the wallet handler and explains the quote for the full balance', () => {
  assert.equal(JSON.parse(read('package.json')).scripts.replay, 'node demo/replay.js')
  const { stdout, stderr, status } = replay()
  assert.equal(status, 0, stderr)
  assert.match(stdout, /made-up replies/i)
  assert.deepEqual([...stdout.matchAll(/^(Solana|CoinGecko|Jupiter) \| /gm)].map(match => match[1]).sort(),
    ['CoinGecko', 'CoinGecko', 'Jupiter', 'Solana', 'Solana', 'Solana'])
  assert.match(stdout, /3 token accounts/)
  assert.match(stdout, /One USDC is worth \$0\.98/)
  assert.match(stdout, /SAMPLE \| \$1\.00 per token \| \$200\.00 in pools \| \$250\.00 traded globally/)
  assert.match(stdout, /100000000 base units of SAMPLE/)
  assert.match(stdout, /80\.500001 USDC/)
  assert.match(stdout, /100% \| 100 SAMPLE \| \$100\.00 \| \$78\.89 \| Jupiter quote/)
  assert.match(stdout, /25% \| 25 SAMPLE \| \$25\.00 \| \$19\.94 \| Solana pool model/)
  assert.match(stdout, /UNPRICED.*outside/i)
})

test('replaying the same requests with no route uses the pool for both sizes', () => {
  const { stdout, stderr, status } = replay(['--no-route'])
  assert.equal(status, 0, stderr)
  assert.match(stdout, /Jupiter.*no route/i)
  assert.doesNotMatch(stdout, /80\.500001|78\.89/)
  assert.match(stdout, /100% \| 100 SAMPLE \| \$100\.00 \| \$49\.85 \| Solana pool model/)
  assert.match(stdout, /25% \| 25 SAMPLE \| \$25\.00 \| \$19\.94 \| Solana pool model/)
})

test('a mistyped replay option exits with a command the reader can run', () => {
  const { stdout, stderr, status } = replay(['--no-routes'])
  assert.equal(status, 1)
  assert.equal(stdout, '')
  assert.match(stderr, /npm run replay -- --no-route/)
})

test('the README commands and comparison table match the figures printed in both runs', () => {
  const guide = read('README.md').split('## Replay a wallet check offline\n')[1].split('\n## ')[0]
  const rows = []
  for (const command of guide.matchAll(/^```sh\n(.+)\n```/gm)) {
    const [script, ...args] = command[1].split(' -- ')
    assert.equal(script, 'npm run replay')
    const { stdout, stderr, status } = replay(args)
    assert.equal(status, 0, stderr)
    rows.push(stdout.split('\n').filter(line => /^(100|25)% \| /.test(line)).map(line => line.split(' | ')))
  }
  assert.equal(rows.length, 2)
  assert.equal(rows[0].length, 2)
  assert.equal(rows[1].length, 2)
  const expectedTable = rows[0].map(([, quantity, listed, estimate], i) => {
    const [, otherQuantity, otherListed, fallback] = rows[1][i]
    assert.deepEqual([quantity, listed], [otherQuantity, otherListed])
    return `| ${quantity} | ${listed} | ${estimate} | ${fallback} |`
  })
  assert.deepEqual(guide.split('\n').filter(line => /^\| \d/.test(line)), expectedTable)
})

test('a changed quote request fails the replay even when the Jupiter adapter recovers', async t => {
  const replies = makeReplies(JSON.parse(read('demo/wallet.json')), false)
  globalThis.$fetch = replies.fetch
  t.after(() => { delete globalThis.$fetch })
  assert.equal(await jupiterSellQuote(sampleMint, '99999999'), null)
  assert.equal((await jupiterSellQuote(sampleMint, '100000000')).outAmount, '80500001')
  assert.throws(replies.finish, /did not match any local reply/)
})

test('a replay with missing service requests cannot report a complete wallet check', () => {
  const replies = makeReplies(JSON.parse(read('demo/wallet.json')), false)
  assert.throws(replies.finish, /6 local replies unused/)
})

test('a runtime with TypeScript support switched off explains how to start the replay', () => {
  const { stdout, stderr, status } = replay([], ['--no-experimental-strip-types'])
  assert.equal(status, 1)
  assert.equal(stdout, '')
  assert.match(stderr, /Use Node 22\.22 or newer with TypeScript support/)
})
