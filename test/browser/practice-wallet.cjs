// Optional DOM test. Run with Vue, its SFC compiler and jsdom available locally.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { registerHooks } = require('node:module')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const test = require('node:test')
const { JSDOM } = require('jsdom')

// Mount the actual page and both components in memory, supplying Nuxt's imports.
async function mountPage() {
  const root = pathToFileURL(join(__dirname, '../../'))
  const vueUrl = pathToFileURL(require.resolve('vue')).href
  const { parse, compileScript } = require('@vue/compiler-sfc')
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'vue') return { url: vueUrl, shortCircuit: true }
      if (specifier.startsWith('~/')) return { url: new URL(specifier.slice(2), root).href, shortCircuit: true }
      return next(specifier, context)
    },
    load(url, context, next) {
      if (url === new URL('demo/wallet.json', root).href) {
        return { format: 'module', source: 'export default ' + readFileSync(new URL(url), 'utf8'), shortCircuit: true }
      }
      if (!url.endsWith('.vue')) return next(url, context)
      const { descriptor, errors } = parse(readFileSync(new URL(url), 'utf8'), { filename: url })
      assert.deepEqual(errors, [])
      const { content } = compileScript(descriptor, { id: descriptor.filename, inlineTemplate: true })
      const imports = 'import { ref, computed, reactive, toRefs, onMounted, onBeforeUnmount, watch, nextTick } from "vue"\n'
      return { format: 'module', source: imports + content, shortCircuit: true }
    },
  })
  try {
    const { createApp, nextTick } = require('vue')
    const app = createApp((await import(new URL('app.vue', root))).default)
    for (const name of ['WalletTotals', 'SaleHelp']) {
      app.component(name, (await import(new URL('components/' + name + '.vue', root))).default)
    }
    app.mount(document.querySelector('#app'))
    await nextTick()
    return app
  } finally { hooks.deregister() }
}

function setupDom(t, search) {
  const dom = new JSDOM('<div id="app"></div>', { url: 'https://example.test/' + search })
  t.after(() => dom.window.close())
  for (const name of ['window', 'document', 'Document', 'SVGElement', 'Element', 'location', 'history', 'localStorage']) {
    globalThis[name] = dom.window[name]
  }
  globalThis.useHead = () => {}
}

async function traverseHistory(direction) {
  const arrived = new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }))
  history[direction]()
  await arrived
  await new Promise(resolve => setImmediate(resolve))
}

function recordCardText() {
  const lines = []
  window.HTMLCanvasElement.prototype.getContext = () => ({
    measureText: text => ({ width: text.length * 10 }), fillRect() {}, fillText(text) { lines.push(text) },
  })
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,c2FtcGxl'
  window.HTMLAnchorElement.prototype.click = () => {}
  return lines
}

function captureCsvDownloads() {
  const blobs = new Map()
  const downloads = []
  window.URL.createObjectURL = blob => {
    const url = 'blob:https://example.test/csv-' + downloads.length
    blobs.set(url, blob)
    return url
  }
  window.URL.revokeObjectURL = url => blobs.delete(url)
  window.HTMLAnchorElement.prototype.click = function () {
    assert.ok(this.isConnected)
    downloads.push({ name: this.download, blob: blobs.get(this.href) })
  }
  return downloads
}

test('a stake account explains its SOL on screen and PNG, then lets the reader check a wallet', async t => {
  const stake = '1'.repeat(31) + '2'
  const personal = '1'.repeat(31) + '3'
  const { WSOL_MINT } = await import('../../server/lib/balances.js')
  const { translate } = await import('../../utils/messages.js')
  const wrapped = { mint: WSOL_MINT, rawAmount: '1000000000', decimals: 9, amount: 1,
    native: false, symbol: 'WSOL', name: 'Wrapped SOL', priceUsd: 100, paperUsd: 100, hasMarket: true, reserveUsd: 200 }
  setupDom(t, '?w=' + stake + '&sell=25')
  let stakeChecks = 0
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.5 } }
    const fetchedAt = '2026-01-01T00:00:00Z'
    if (url === '/api/wallet/' + stake) {
      const tokens = stakeChecks++ ? [wrapped] : []
      return { address: stake, fetchedAt, nativeLamports: null, stakeAccountLamports: '2000000000', tokens, holdingsCount: tokens.length }
    }
    assert.equal(url, '/api/wallet/' + personal)
    return { address: personal, fetchedAt, nativeLamports: '1000000000', holdingsCount: 1,
      tokens: [{ ...wrapped, symbol: 'SOL', name: 'Solana', native: true }] }
  }
  const lines = recordCardText()
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const click = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label).click()
  const note = translate('en', 'stakeAccountBalance', { amount: '2' })
  function card() {
    lines.length = 0
    click('Save result as PNG')
    return lines.join(' ')
  }
  await settle()
  assert.equal(document.querySelector('.fig.sale'), null)
  assert.equal(document.querySelector('.empty').textContent, translate('en', 'emptyAfterSupply'))
  assert.ok(document.querySelector('.result').textContent.includes(note))
  assert.ok(card().includes(note))
  click('Refresh')
  await settle()
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$19.94')
  assert.equal(document.querySelector('.native-fee-note'), null)
  const currency = document.querySelectorAll('header select')[1]
  currency.value = 'eur'
  currency.dispatchEvent(new window.Event('change', { bubbles: true }))
  await settle()
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '€9.97')
  assert.ok(card().includes(note))
  click('Check another wallet')
  await settle()
  const input = document.querySelector('#wallet-address')
  assert.equal(document.activeElement, input)
  input.value = personal
  input.dispatchEvent(new window.Event('input', { bubbles: true }))
  input.form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
  await settle()
  assert.ok(document.querySelector('.native-fee-note').textContent.includes('1 native SOL'))
  assert.ok(!document.querySelector('.result').textContent.includes(note))
  assert.ok(!card().includes(note))
})

test('a token account opens its owner only on request and keeps the sale size on Back', async t => {
  const account = '1'.repeat(31) + '2'
  const owner = '1'.repeat(31) + '3'
  const program = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
  const mint = '1'.repeat(31) + '4'
  const info = { owner, mint, state: 'initialized', tokenAmount: { amount: '100', decimals: 0 } }
  const data = { parsed: { type: 'account', info } }
  const checks = []
  setupDom(t, '?w=' + account + '&sell=25')
  const { getHoldings } = await import('../../server/utils/solana.ts')
  Object.assign(globalThis, {
    defineEventHandler: fn => fn, getRouterParam: (event, key) => event[key], getHoldings,
    useRuntimeConfig: () => ({ solanaRpcUrl: 'fixture-rpc' }), cgSource: () => 'Fixture',
    cgTokensMulti: async (_, mints) => ({
      market: new Map(mints.includes(mint) ? [[mint, { symbol: 'SAMPLE', price_usd: '1', total_reserve_in_usd: '200' }]] : []),
      failed: new Set(),
    }),
  })
  const { default: wallet } = await import('../../server/api/wallet/[address].get.ts')
  globalThis.$fetch = async (url, options) => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url.startsWith('/api/wallet/')) {
      const address = url.slice('/api/wallet/'.length)
      checks.push(address)
      return wallet({ address })
    }
    assert.equal(url, 'fixture-rpc')
    const { method, params: [address, config] } = options.body
    let value
    if (method === 'getAccountInfo') {
      value = address === account
        ? { owner: program, lamports: 2000000000, data: config.encoding === 'jsonParsed' ? data : ['', 'base64'] }
        : { owner: '1'.repeat(32), lamports: 0 }
    } else {
      assert.equal(method, 'getTokenAccountsByOwner')
      value = address === owner && config.programId === program ? [{ pubkey: account, account: { data } }] : []
    }
    return JSON.stringify({ result: { value } })
  }
  const lines = recordCardText()
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  assert.deepEqual(checks, [account])
  assert.equal(document.querySelector('.result h1').textContent, 'Account check')
  assert.equal(document.querySelector('.fig.sale'), null)
  assert.equal(document.querySelector('.owner-check code').textContent, owner)
  assert.equal(localStorage.getItem('exitcheck:recent-wallets'), null)
  const saveCard = [...document.querySelectorAll('button')].find(button => button.textContent === 'Save result as PNG')
  saveCard.click()
  assert.ok(lines.includes('Account check'))
  assert.match(lines.join(' '), /This token account holds tokens for its owner/)
  assert.ok(!lines.join(' ').includes(owner))
  document.querySelector('.owner-check').click()
  await settle()
  assert.deepEqual(checks, [account, owner])
  assert.equal(location.search, '?w=' + owner + '&sell=25')
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$19.94')
  assert.equal(document.activeElement, document.querySelector('.result h1'))
  assert.equal(document.querySelector('.owner-check'), null)
  assert.deepEqual(JSON.parse(localStorage.getItem('exitcheck:recent-wallets')), [owner])
  await traverseHistory('back')
  assert.equal(location.search, '?w=' + account + '&sell=25')
  assert.equal(document.querySelector('.owner-check code').textContent, owner)
  assert.equal(document.querySelector('.fig.sale'), null)
  assert.deepEqual(checks, [account, owner, account])
})

test('a mint offers manual entry and a refresh drops an owner shortcut it can no longer confirm', async t => {
  const address = '1'.repeat(31) + '4'
  const owner = '1'.repeat(31) + '3'
  setupDom(t, '?w=' + address)
  const { messages } = await import('../../utils/messages.js')
  let tokenProgramAccount = { type: 'mint' }
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    assert.equal(url, '/api/wallet/' + address)
    return { address, fetchedAt: '2026-01-01T00:00:00Z', tokenProgramAccount, tokens: [], holdingsCount: 0 }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const click = label => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === label).click()
  await settle()
  assert.ok(document.querySelector('.result').textContent.includes(messages.en.tokenMintNote))
  assert.ok(document.querySelector('.result').textContent.includes(messages.en.enterWalletAddress))
  assert.equal(document.querySelector('.owner-check'), null)
  tokenProgramAccount = { type: 'account', ownerAddress: owner }
  click('Refresh')
  await settle()
  assert.equal(document.querySelector('.owner-check code').textContent, owner)
  tokenProgramAccount = { type: 'other' }
  click('Refresh')
  await settle()
  assert.ok(document.querySelector('.result').textContent.includes(messages.en.tokenProgramNote))
  assert.ok(document.querySelector('.result').textContent.includes(messages.en.enterWalletAddress))
  assert.equal(document.querySelector('.owner-check'), null)
  click('Check another wallet')
  await settle()
  assert.equal(document.activeElement.id, 'wallet-address')
  assert.equal(localStorage.getItem('exitcheck:recent-wallets'), null)
})

test('Back and Forward restore the practice screen, its last sale size and keyboard focus', { timeout: 4000 }, async t => {
  setupDom(t, '')
  const calls = []
  globalThis.$fetch = async url => { calls.push(url); return { rates: { usd: 1 } } }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const click = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label).click()
  const assertPractice = () => {
    assert.equal(document.activeElement, document.querySelector('.result h1'))
    assert.equal(document.querySelector('input[type=radio]:checked').value, '0.25')
    assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$19.94')
    assert.equal(location.search, '?practice=1&sell=25')
  }
  click('Try a practice wallet')
  await settle()
  for (const size of ['0.5', '0.75', '0.25']) {
    document.querySelector('input[type=radio][value="' + size + '"]').click()
    await settle()
  }
  assert.equal(history.length, 2)
  await traverseHistory('back')
  assert.equal(location.search, '')
  assert.equal(document.activeElement.id, 'wallet-address')
  await traverseHistory('forward')
  assertPractice()
  click('Check another wallet')
  await settle()
  assert.equal(history.length, 3)
  await traverseHistory('back')
  assertPractice()
  await traverseHistory('forward')
  assert.equal(document.activeElement.id, 'wallet-address')
  assert.equal(history.length, 3)
  assert.deepEqual(calls, ['/api/rates'])
})

test('revisiting a live link checks it again at the saved size and ignores a superseded refresh', { timeout: 4000 }, async t => {
  const address = '1'.repeat(32)
  const search = '?w=' + address + '&sell=25'
  setupDom(t, search)
  const lateRefresh = Promise.withResolvers()
  let checks = 0
  const result = listed => ({ address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 1, tokens: [
    { mint: '1'.repeat(31) + '2', name: 'Token', symbol: 'TEST', amount: listed,
      priceUsd: 1, paperUsd: listed, hasMarket: true, reserveUsd: 200 },
  ] })
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    assert.equal(url, '/api/wallet/' + address)
    checks++
    return checks === 2 ? lateRefresh.promise : result(checks === 1 ? 100 : 200)
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const click = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label).click()
  await settle()
  const estimate = () => document.querySelector('.fig.sale dd').textContent.trim()
  assert.equal(estimate(), '$19.94')
  assert.equal(history.length, 1)
  click('Refresh')
  click('Check another wallet')
  await settle()
  click('Clear recent wallets')
  await settle()
  assert.equal(localStorage.getItem('exitcheck:recent-wallets'), null)
  assert.equal(history.length, 2)
  await traverseHistory('back')
  assert.equal(location.search, search)
  assert.equal(document.querySelector('input[type=radio]:checked').value, '0.25')
  assert.equal(estimate(), '$33.23')
  assert.equal(document.activeElement, document.querySelector('.result h1'))
  assert.deepEqual(JSON.parse(localStorage.getItem('exitcheck:recent-wallets')), [address])
  lateRefresh.resolve(result(9999))
  await settle()
  assert.equal(estimate(), '$33.23')
  await traverseHistory('forward')
  assert.equal(document.activeElement.id, 'wallet-address')
  assert.equal(checks, 3)
  assert.equal(history.length, 2)
})

test('Back leaves a pending lookup and Forward can retry the same address after an error', { timeout: 4000 }, async t => {
  const address = '1'.repeat(32)
  setupDom(t, '')
  const first = Promise.withResolvers()
  let checks = 0
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    assert.equal(url, '/api/wallet/' + address)
    checks++
    if (checks === 1) return first.promise
    if (checks === 2) throw new Error('Offline')
    return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 0, tokens: [] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const input = document.querySelector('#wallet-address')
  input.value = address
  input.dispatchEvent(new window.Event('input'))
  document.querySelector('button[type=submit]').click()
  await settle()
  assert.ok(document.querySelector('.loading'))
  assert.equal(history.length, 2)
  await traverseHistory('back')
  first.reject(new Error('Late response'))
  await settle()
  assert.equal(document.activeElement.id, 'wallet-address')
  assert.equal(document.querySelector('[role=alert]'), null)
  assert.equal(localStorage.getItem('exitcheck:recent-wallets'), null)
  await traverseHistory('forward')
  assert.equal(location.search, '?w=' + address)
  assert.ok(document.querySelector('[role=alert]'))
  assert.equal(document.activeElement.value, address)
  await traverseHistory('back')
  assert.equal(document.querySelector('[role=alert]'), null)
  await traverseHistory('forward')
  assert.equal(document.activeElement, document.querySelector('.result h1'))
  assert.equal(checks, 3)
  assert.equal(history.length, 2)
})

test('Back to an invalid wallet link restores its editable address without fetching it', { timeout: 4000 }, async t => {
  setupDom(t, '?w=broken')
  const address = '1'.repeat(32)
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1 } }
    assert.equal(url, '/api/wallet/' + address)
    return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 0, tokens: [] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const input = document.querySelector('#wallet-address')
  assert.equal(input.value, 'broken')
  assert.equal(history.length, 1)
  input.value = address
  input.dispatchEvent(new window.Event('input'))
  document.querySelector('button[type=submit]').click()
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(document.querySelector('.result'))
  await traverseHistory('back')
  assert.equal(location.search, '?w=broken')
  assert.equal(document.activeElement.id, 'wallet-address')
  assert.equal(document.activeElement.value, 'broken')
  assert.equal(document.activeElement.getAttribute('aria-invalid'), 'true')
  assert.equal(document.activeElement.getAttribute('aria-describedby'), document.querySelector('[role=alert]').id)
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address])
})

async function submitWalletText(value) {
  const input = document.querySelector('#wallet-address')
  input.value = value
  input.dispatchEvent(new window.Event('input'))
  document.querySelector('button[type=submit]').click()
  await new Promise(resolve => setImmediate(resolve))
}

test('stopping a slow check returns focus to the address and lets a different wallet finish', async t => {
  setupDom(t, '')
  const address = '1'.repeat(32)
  const other = '1'.repeat(31) + '2'
  const slow = Promise.withResolvers()
  const calls = []
  globalThis.$fetch = async (url, { signal }) => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    calls.push({ url, signal })
    if (url === '/api/wallet/' + address) return slow.promise
    assert.equal(url, '/api/wallet/' + other)
    return { address: other, fetchedAt: '2026-01-01T10:00:00Z', holdingsCount: 0, tokens: [] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await submitWalletText('https://solscan.io/account/' + address)
  const stop = document.querySelector('.loading button')
  assert.equal(stop.textContent, 'Stop checking')
  assert.equal(document.activeElement, stop)
  stop.click()
  await settle()
  assert.equal(calls[0].signal.aborted, true)
  const field = document.querySelector('#wallet-address')
  assert.equal(document.activeElement, field)
  assert.equal(field.value, address)
  assert.equal(field.getAttribute('aria-invalid'), 'false')
  assert.match(document.getElementById(field.getAttribute('aria-describedby')).textContent, /Check stopped/)
  assert.equal(location.search, '')
  assert.equal(localStorage.getItem('exitcheck:recent-wallets'), null)
  await submitWalletText(other)
  slow.resolve({ address, fetchedAt: '2026-01-01T10:01:00Z', holdingsCount: 0, tokens: [] })
  await settle()
  assert.equal(document.activeElement, document.querySelector('.result h1'))
  assert.equal(location.search, '?w=' + other)
  assert.equal(history.length, 2)
  assert.deepEqual(JSON.parse(localStorage.getItem('exitcheck:recent-wallets')), [other])
  await traverseHistory('back')
  assert.equal(document.activeElement.id, 'wallet-address')
  assert.equal(location.search, '')
  assert.deepEqual(calls.map(call => call.url), ['/api/wallet/' + address, '/api/wallet/' + other])
})

test('a practice wallet opens after a stopped live check even if that request never settles', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '')
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1 } }
    assert.equal(url, '/api/wallet/' + address)
    return new Promise(() => {})
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await submitWalletText(address)
  document.querySelector('.loading button').click()
  await settle()
  document.querySelector('[aria-describedby="practice-data"]').click()
  await settle()
  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$19.94')
  assert.equal(location.search, '?practice=1&sell=25')
  assert.equal(localStorage.getItem('exitcheck:recent-wallets'), null)
  await traverseHistory('back')
  assert.equal(location.search, '')
  assert.equal(document.activeElement.id, 'wallet-address')
  await traverseHistory('forward')
  assert.equal(location.search, '?practice=1&sell=25')
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address])
})

test('retrying a stopped wallet link keeps its size and stopping a refresh keeps its open details', async t => {
  const address = '1'.repeat(32)
  const mint = '1'.repeat(31) + '2'
  const search = '?w=' + address + '&sell=25'
  setupDom(t, search)
  const calls = []
  globalThis.$fetch = async (url, { signal }) => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/token/' + mint) return { safety: {}, poolsAvailable: true, pools: [] }
    assert.equal(url, '/api/wallet/' + address)
    const request = Promise.withResolvers()
    calls.push({ ...request, signal })
    return request.promise
  }
  const wallet = (amount, hour) => ({ address, fetchedAt: '2026-01-01T' + hour + ':00:00Z', holdingsCount: 1, tokens: [
    { mint, name: 'Sample', symbol: 'SAMPLE', amount, priceUsd: 1, paperUsd: amount, hasMarket: true, reserveUsd: 200 },
  ] })
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label)
  const estimate = () => document.querySelector('.fig.sale dd').textContent.trim()
  button('Stop checking').click()
  await settle()
  assert.equal(history.length, 1)
  button('Check wallet').click()
  await settle()
  assert.equal(location.search, search)
  calls[0].reject(new Error('Stopped request'))
  await settle()
  assert.equal(calls[1].signal.aborted, false)
  assert.ok(document.querySelector('.loading'))
  calls[1].resolve(wallet(100, '10'))
  await settle()
  assert.equal(estimate(), '$19.94')
  document.querySelector('.row').click()
  await settle()
  const detail = document.getElementById('detail-' + mint)
  assert.ok(detail)
  button('Refresh').click()
  await settle()
  const stop = button('Stop checking')
  stop.focus()
  stop.click()
  await settle()
  assert.equal(calls[2].signal.aborted, true)
  assert.equal(document.activeElement, button('Refresh'))
  const lastTime = new Date('2026-01-01T10:00:00Z').toLocaleString('en-US', { timeZoneName: 'shortOffset' })
  const lastStatus = 'Check stopped. Showing the last result from ' + lastTime + '.'
  assert.equal(document.querySelector('.result [role=status]').textContent.trim(), lastStatus)
  calls[2].resolve(wallet(9000, '11'))
  await settle()
  assert.equal(document.querySelector('.result [role=status]').textContent.trim(), lastStatus)
  assert.equal(estimate(), '$19.94')
  assert.equal(document.getElementById('detail-' + mint), detail)
  assert.equal(document.querySelector('input[type=radio]:checked').value, '0.25')
  button('Refresh').click()
  await settle()
  calls[3].resolve(wallet(200, '12'))
  await settle()
  assert.equal(estimate(), '$33.23')
  assert.equal(location.search, search)
  assert.doesNotMatch(document.querySelector('.result').textContent, /Check stopped/)
})

test('the home form opens both explorer links and a plain address as the same wallet', async t => {
  setupDom(t, '')
  const address = '6QJzieMYfp7yr3EdrePaQoG3Ghxs2wM98xSLRu8Xh56U'
  const calls = []
  const walletPath = '/api/wallet/' + address
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1 } }
    assert.equal(url, walletPath)
    return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 1, tokens: [
      { mint: '1'.repeat(32), symbol: 'SAMPLE', name: 'Sample', amount: 100, paperUsd: 100,
        priceUsd: 1, reserveUsd: 200, hasMarket: true },
    ] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  for (const value of ['https://explorer.solana.com/address/' + address + '?cluster=mainnet-beta',
    'https://solscan.io/account/' + address + '#balances', address]) {
    await submitWalletText(value)
    assert.equal(document.activeElement, document.querySelector('.result h1'))
    assert.equal(location.search, '?w=' + address)
    assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$49.85')
    document.querySelector('input[type=radio][value="0.25"]').click()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(location.search, '?w=' + address + '&sell=25')
    assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$19.94')
    await traverseHistory('back')
    assert.equal(document.activeElement.id, 'wallet-address')
    assert.deepEqual(JSON.parse(localStorage.getItem('exitcheck:recent-wallets')), [address])
  }
  assert.deepEqual(calls, ['/api/rates', walletPath, walletPath, walletPath])
})

test('an unusable explorer link keeps focus and can be corrected without leaving the form', async t => {
  setupDom(t, '')
  const address = '1'.repeat(32)
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    return url === '/api/rates' ? { rates: { usd: 1 } }
      : { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 0, tokens: [] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const base = 'https://explorer.solana.com/address/' + address
  const input = document.querySelector('#wallet-address')
  for (const [link, message] of [[base + '?cluster=devnet', /Choose Mainnet/],
    ['https://solscan.io/tx/' + address, /copy its public address/]]) {
    await submitWalletText(link)
    assert.equal(document.activeElement, input)
    assert.equal(input.value, link)
    assert.equal(input.getAttribute('aria-invalid'), 'true')
    const alert = document.getElementById(input.getAttribute('aria-describedby'))
    assert.equal(alert.getAttribute('role'), 'alert')
    assert.match(alert.textContent, message)
    assert.equal(location.search, '')
    assert.equal(history.length, 1)
    assert.equal(localStorage.getItem('exitcheck:recent-wallets'), null)
    assert.deepEqual(calls, ['/api/rates'])
  }
  await submitWalletText(base)
  assert.equal(document.querySelector('[role=alert]'), null)
  assert.equal(document.activeElement, document.querySelector('.result h1'))
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address])
})

function volumeCells(root) {
  return [...root.querySelectorAll('.trading-volume tbody tr')].map(row =>
    [...row.cells].map(cell => cell.textContent.trim()))
}

function splitCells() {
  return [...document.querySelectorAll('.split-sales tbody tr')].map(row =>
    [...row.cells].map(cell => cell.textContent.trim()))
}

function poolCells() {
  return [...document.querySelectorAll('.pool-comparison tbody tr')].map(row =>
    [...row.cells].map(cell => cell.textContent.trim()))
}

async function enterTokenAmount(panel, amount) {
  const field = panel.querySelector('input')
  field.value = amount
  field.dispatchEvent(new window.Event('input'))
  await new Promise(resolve => setImmediate(resolve))
  return panel.querySelector('[role=status]').textContent
}

test('a practice user can edit an exact sale, recover from input errors and keep the wallet estimate', async t => {
  setupDom(t, '?practice=1&sell=25')
  const calls = []
  globalThis.$fetch = async url => { calls.push(url); throw new Error('Unexpected request') }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const row = [...document.querySelectorAll('.row')].find(button => button.textContent.includes('SAMPLE'))
  row.click()
  await settle()
  const panel = document.querySelector('.exact-sale')
  panel.querySelector('summary').click()
  assert.equal(panel.open, true)
  const field = panel.querySelector('input')
  assert.equal(field.labels[0].textContent, 'Amount of SAMPLE to sell')
  assert.match(panel.querySelector('.hint').textContent, /You hold 100 SAMPLE/)
  field.focus()
  assert.match(await enterTokenAmount(panel, '10'), /Solana-only estimate · \$9\.06/)
  assert.equal(panel.querySelector('.amount-quote'), null)
  assert.match(await enterTokenAmount(panel, '100.000001'), /within your balance/)
  assert.match(await enterTokenAmount(panel, '0.0000001'), /multiple of 0\.000001 SAMPLE/)
  assert.equal(field.getAttribute('aria-invalid'), 'true')
  assert.doesNotMatch(panel.querySelector('[role=status]').textContent, /\$/)
  assert.match(await enterTokenAmount(panel, '12.5'), /Solana-only estimate · \$11\.08/)
  assert.equal(field.getAttribute('aria-invalid'), 'false')
  assert.equal(document.activeElement, field)
  const language = document.querySelector('.settings select')
  language.value = 'pt'
  language.dispatchEvent(new window.Event('change'))
  await settle()
  assert.equal(field.value, '12,5')
  assert.match(panel.querySelector('[role=status]').textContent, /11,08/)
  assert.equal(await enterTokenAmount(panel, ''), '')
  assert.equal(document.querySelector('input[name=sale-size]:checked').value, '0.25')
  assert.match(document.querySelector('.fig.sale dd').textContent, /19,94/)
  assert.equal(location.search, '?practice=1&sell=25')
  assert.deepEqual(calls, [])
})

test('the exact amount panel uses a full quote only for that balance and converts the displayed result', async t => {
  const address = '1'.repeat(32)
  const mint = '1'.repeat(31) + '2'
  setupDom(t, '?w=' + address)
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    if (url === '/api/token/' + mint) return { poolsAvailable: true, pools: [], safety: null }
    assert.equal(url, '/api/wallet/' + address)
    return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 1, tokens: [{
      mint, name: 'Whole', symbol: 'WHOLE', priceUsd: 1, paperUsd: 100, hasMarket: true,
      rawAmount: '100', amount: 100, decimals: 0, reserveUsd: null, quote: { receivedUsd: 110 },
    }] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  document.querySelector('.row').click()
  await settle()
  const panel = document.querySelector('.exact-sale')
  panel.querySelector('summary').click()
  const fetched = [...calls]
  const partial = await enterTokenAmount(panel, '99')
  assert.match(partial, /Listed value · \$99\.00/)
  assert.match(partial, /There is no pool value or Jupiter quote for this amount/)
  assert.doesNotMatch(partial, /Solana-only estimate/)
  assert.equal(panel.querySelector('input').getAttribute('aria-invalid'), 'false')
  const full = await enterTokenAmount(panel, '100')
  assert.match(full, /Solana-only estimate · \$100\.00/)
  assert.match(full, /Jupiter quoted about \$110\.00/)
  const currency = document.querySelectorAll('.settings select')[1]
  currency.value = 'eur'
  currency.dispatchEvent(new window.Event('change'))
  await settle()
  assert.match(panel.querySelector('[role=status]').textContent, /Solana-only estimate · €80\.00/)
  assert.match(panel.querySelector('[role=status]').textContent, /Jupiter quoted about €88\.00/)
  assert.deepEqual(calls, fetched)
})

const quoteMint = '1'.repeat(31) + '2'
const quoteToken = { mint: quoteMint, name: 'Sample', symbol: 'SAMPLE', rawAmount: '100000000', amount: 100,
  decimals: 6, priceUsd: 1, paperUsd: 100, hasMarket: true, reserveUsd: 200 }
const quoteReply = outAmount => ({ outAmount, receivedAt: '2026-01-01T12:00:00.000Z' })
const afterQuoteRender = () => new Promise(resolve => setImmediate(resolve))

async function openAmountPanel(t, fetchQuote, token = quoteToken) {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address + '&sell=25')
  const requests = []
  globalThis.$fetch = async (url, options) => {
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    if (url === '/api/token/' + token.mint) return { safety: {}, poolsAvailable: true, pools: [] }
    if (url === '/api/wallet/' + address) return {
      address, fetchedAt: '2026-01-01T11:59:00.000Z', tokens: [token], holdingsCount: 1,
    }
    requests.push({ url, ...options })
    return fetchQuote(options, url)
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  await afterQuoteRender()
  document.querySelector('.row').click()
  await afterQuoteRender()
  const panel = document.querySelector('.exact-sale')
  panel?.querySelector('summary').click()
  return { panel, requests }
}

test('a live amount quote shows the chosen quantity and exact USDC apart from the 25% wallet total', async t => {
  const { panel, requests } = await openAmountPanel(t, () => quoteReply('9750001'))
  await enterTokenAmount(panel, '10.0000001')
  assert.equal(panel.querySelector('.amount-quote'), null)
  assert.match(await enterTokenAmount(panel, '10'), /Solana-only estimate · \$9\.06/)
  assert.deepEqual(requests, [])
  panel.querySelector('.amount-quote button').click()
  await afterQuoteRender()
  assert.deepEqual(requests.map(r => [r.url, r.query]), [['/api/quote/' + quoteMint, { amount: '10000000' }]])
  const status = panel.querySelector('.amount-quote [role=status]')
  assert.match(status.textContent, /Jupiter quoted 9\.750001 USDC for 10 SAMPLE\. Quote received at/)
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$19.94')
  const currency = document.querySelectorAll('.settings select')[1]
  currency.value = 'eur'
  currency.dispatchEvent(new window.Event('change'))
  await afterQuoteRender()
  assert.match(status.textContent, /9\.750001 USDC/)
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '€15.95')
  assert.match(location.search, /sell=25$/)
  assert.equal(requests.length, 1)
})

test('editing an amount discards its pending quote even if the user types the original amount again', async t => {
  const old = Promise.withResolvers()
  const { panel, requests } = await openAmountPanel(t, () => requests.length === 1 ? old.promise : quoteReply('8800000'))
  const button = () => panel.querySelector('.amount-quote button')
  const status = () => panel.querySelector('.amount-quote [role=status]').textContent
  await enterTokenAmount(panel, '10')
  button().click()
  button().click()
  await afterQuoteRender()
  assert.equal(requests.length, 1)
  assert.equal(button().getAttribute('aria-disabled'), 'true')
  assert.match(status(), /Checking this amount/)
  await enterTokenAmount(panel, '11')
  assert.equal(requests[0].signal.aborted, true)
  await enterTokenAmount(panel, '10')
  button().click()
  await afterQuoteRender()
  assert.match(status(), /8\.8 USDC for 10 SAMPLE/)
  old.resolve(quoteReply('111111111'))
  await afterQuoteRender()
  assert.match(status(), /8\.8 USDC for 10 SAMPLE/)
  await enterTokenAmount(panel, '0')
  assert.equal(button(), null)
  assert.equal(requests.length, 2)
})

test('a token without a price or pool can retry a USDC quote after a failure', async t => {
  const token = { ...quoteToken, priceUsd: null, paperUsd: null, hasMarket: false, reserveUsd: null }
  const { panel, requests } = await openAmountPanel(t, () => {
    if (requests.length === 1) throw new Error('Fixture busy')
    if (requests.length === 2) return quoteReply(100)
    return quoteReply('1')
  }, token)
  assert.match(await enterTokenAmount(panel, '0.000001'), /no usable price/)
  const button = panel.querySelector('.amount-quote button')
  const status = panel.querySelector('.amount-quote [role=status]')
  for (let i = 0; i < 2; i++) {
    button.click()
    await afterQuoteRender()
    assert.match(status.textContent, /Could not get a quote\. Try again/)
  }
  button.click()
  await afterQuoteRender()
  assert.match(status.textContent, /0\.000001 USDC for 0\.000001 SAMPLE/)
  assert.deepEqual(requests.map(r => r.query.amount), ['1', '1', '1'])
  assert.equal(document.querySelector('.fig.sale'), null)
})

test('a ten-token quote can be checked when only the full balance has a quote in the wallet result', async t => {
  const token = { ...quoteToken, reserveUsd: null, quote: { receivedUsd: 80, outAmount: '80000000' } }
  const { USDC_MINT } = await import('../../utils/jupiter-quote.js')
  const { jupiterSellQuote } = await import('../../server/utils/jupiter.ts')
  Object.assign(globalThis, {
    defineEventHandler: handler => handler, getRouterParam: (event, key) => event[key],
    getQuery: event => event.query, setResponseHeader: () => {}, jupiterSellQuote,
  })
  const { default: quoteRoute } = await import('../../server/api/quote/[mint].get.ts')
  const { panel, requests } = await openAmountPanel(t, ({ query }, url) => {
    if (url.startsWith('/api/quote/')) return quoteRoute({ mint: url.slice('/api/quote/'.length), query })
    assert.equal(new URL(url).pathname, '/swap/v1/quote')
    assert.deepEqual(query, { inputMint: quoteMint, outputMint: USDC_MINT, amount: '10000000', restrictIntermediateTokens: true })
    return { inputMint: query.inputMint, outputMint: query.outputMint, inAmount: query.amount,
      outAmount: '9750001', routePlan: [{}] }
  }, token)
  assert.match(await enterTokenAmount(panel, '100'), /Solana-only estimate · \$80\.00/)
  assert.match(await enterTokenAmount(panel, '10'), /no pool value or Jupiter quote for this amount/)
  panel.querySelector('.amount-quote button').click()
  await afterQuoteRender()
  assert.match(panel.querySelector('.amount-quote [role=status]').textContent, /9\.750001 USDC for 10 SAMPLE/)
  assert.deepEqual(requests.map(r => r.query.amount), ['10000000', '10000000'])
  assert.equal(document.querySelector('.fig.sale'), null)
  assert.match(await enterTokenAmount(panel, '100'), /Solana-only estimate · \$80\.00/)
  assert.equal(panel.querySelector('.amount-quote [role=status]').textContent, '')
})

test('USDC has no self-quote button', async t => {
  const { USDC_MINT } = await import('../../utils/jupiter-quote.js')
  const { panel, requests } = await openAmountPanel(t, () => null, { ...quoteToken, mint: USDC_MINT, symbol: 'USDC' })
  await enterTokenAmount(panel, '10')
  assert.equal(panel.querySelector('.amount-quote'), null)
  assert.deepEqual(requests, [])
})

test('global volume coverage explains a partial estimate and clears after refresh', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address)
  const { languages, translate } = await import('../../utils/messages.js')
  const tokens = ['2', '3', '4'].map((suffix, i) => ({
    mint: '1'.repeat(31) + suffix, name: 'Token ' + suffix, symbol: 'T' + suffix,
    amount: 10, rawAmount: '1000', decimals: 2, hasMarket: true, paperUsd: 10, priceUsd: 1,
    reserveUsd: 20, globalVolume24hUsd: [160, 0, null][i],
  }))
  // First open an older wallet response, then refresh twice on the same page.
  let checks = 0
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    assert.equal(url, '/api/wallet/' + address)
    checks++
    if (checks === 3) tokens[2].globalVolume24hUsd = 160
    return { address, tokens, holdingsCount: 3, fetchedAt: '2026-01-01T00:00:00Z',
      volumePartial: checks < 3, volumeCoverage: checks === 1 ? undefined : { found: checks, eligible: 3 } }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const warning = () => document.querySelector('.result div.coverage')
  const estimate = () => document.querySelector('.fig.exchange dd').textContent.trim()
  async function refresh(language) {
    const button = [...document.querySelectorAll('button')].find(el => el.textContent === translate(language, 'refresh'))
    button.click()
    await settle()
  }
  await settle()
  assert.ok(warning().textContent.includes(translate('en', 'partialVolume')))
  await refresh('en')
  assert.equal(estimate(), '$17.95')
  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  const select = document.querySelector('.settings select')
  for (const language of Object.keys(languages)) {
    select.value = language
    select.dispatchEvent(new window.Event('change'))
    await settle()
    assert.ok(warning().textContent.includes(translate(language, 'volumeCoverage', { found: 2, eligible: 3 })))
  }
  select.value = 'en'
  select.dispatchEvent(new window.Event('change'))
  await settle()
  assert.equal(estimate(), '$6.33')
  await refresh('en')
  assert.equal(warning(), null)
  assert.equal(document.querySelector('input[type=radio]:checked').value, '0.25')
  assert.equal(estimate(), '$6.69')
  assert.equal(checks, 3)
})

test('saving a partial wallet keeps the scope of the whole scan through a search, failed refresh and recovery', async t => {
  const address = '1'.repeat(31) + '7'
  setupDom(t, '?w=' + address + '&sell=25')
  const { translate } = await import('../../utils/messages.js')
  const priced = { mint: '1'.repeat(31) + '2', symbol: 'SAMPLE', name: 'Sample', amount: 100, rawAmount: '100',
    decimals: 0, priceUsd: 1, paperUsd: 100, reserveUsd: 200, priceRequestFailed: false, hasMarket: true }
  const unpriced = { mint: '1'.repeat(31) + '3', symbol: 'UNPRICED', name: 'No listing', amount: 100,
    rawAmount: '100', decimals: 0, hasMarket: false, priceRequestFailed: false }
  let checks = 0
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    assert.equal(url, '/api/wallet/' + address)
    checks++
    if (checks === 2) throw new Error('Wallet unavailable')
    const partial = checks === 1
    const first = { ...priced, cgId: 'sample', globalVolume24hUsd: partial ? null : 0 }
    const third = { ...(partial ? unpriced : priced), mint: '1'.repeat(31) + '4', symbol: 'THIRD',
      cgId: partial ? null : 'third', globalVolume24hUsd: partial ? null : 0, priceRequestFailed: partial }
    return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 3, nativeLamports: '0',
      tokens: [first, unpriced, third], balancesPartial: partial, missingBalanceSources: partial ? ['token2022'] : [],
      partial, volumePartial: partial, volumeCoverage: { found: partial ? 0 : 2, eligible: partial ? 1 : 2 } }
  }
  const lines = recordCardText()
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const click = label => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === label).click()
  function save(language) {
    lines.length = 0
    click(translate(language, 'saveCard'))
    return lines.join(' ')
  }
  await settle()
  const search = document.querySelector('#token-search')
  search.value = 'SAMPLE'
  search.dispatchEvent(new window.Event('input'))
  await settle()
  assert.equal(document.querySelectorAll('button.row').length, 1)
  const languageSelect = document.querySelector('.settings select')
  for (const language of ['en', 'ko']) {
    languageSelect.value = language
    languageSelect.dispatchEvent(new window.Event('change'))
    await settle()
    const copy = (key, values) => translate(language, key, values)
    const card = save(language)
    for (const note of [
      copy('coverage', { included: 1, checked: 3 }), copy('limited'),
      copy('cardMissingBalances', { sources: copy('token2022') }),
      copy('cardPriceFailures', { failed: 1, checked: 3 }), copy('volumeCoverage', { found: 0, eligible: 1 }),
      document.querySelector('.fig.sale dd').textContent.trim(),
    ]) assert.ok(card.includes(note), note)
    assert.ok(!card.includes(address))
  }
  click(translate('ko', 'refresh'))
  await settle()
  const lastResult = save('ko')
  assert.match(lastResult, /마지막으로 확인한 결과/)
  assert.ok(lastResult.includes(translate('ko', 'cardPriceFailures', { failed: 1, checked: 3 })))
  click(translate('ko', 'refresh'))
  await settle()
  const recovered = save('ko')
  assert.ok(recovered.includes(translate('ko', 'coverage', { included: 2, checked: 3 })))
  assert.ok(!recovered.includes(translate('ko', 'limited')))
  assert.ok(!recovered.includes(translate('ko', 'token2022')))
  assert.ok(recovered.includes('39.88'))
  assert.equal(document.querySelector('.result div.coverage'), null)
  assert.equal(document.querySelector('input[type=radio]:checked').value, '0.25')
  assert.equal(checks, 3)
})

test('one coin ID supplies one exchange estimate from the wallet API through the token rows and saved card', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address)
  const holdings = [60, 40].map((amount, i) => ({
    mint: '1'.repeat(31) + (i + 2), decimals: 0, rawAmount: String(amount), amount,
  }))
  const volumeRequests = []
  Object.assign(globalThis, {
    defineEventHandler: handler => handler,
    getRouterParam: (event, key) => event[key],
    getHoldings: async () => ({ holdings, partial: false }),
    cgSource: () => 'Example',
    cgTokensMulti: async () => ({ failed: new Set(), market: new Map(holdings.map(h => [h.mint, {
      symbol: 'SAME', coingecko_coin_id: 'one-coin', price_usd: '1', total_reserve_in_usd: '0',
    }])) }),
    cgCore: async path => {
      volumeRequests.push(new URL(path, 'https://example.test').searchParams.get('ids'))
      return [{ id: 'one-coin', total_volume: 400 }]
    },
  })
  const { default: wallet } = await import('../../server/api/wallet/[address].get.ts')
  globalThis.$fetch = async url => {
    if (url === '/api/wallet/' + address) return wallet({ address })
    if (url === '/api/rates') return { rates: { usd: 1 } }
    assert.equal(url, '/api/token/' + holdings[0].mint)
    return { poolsAvailable: true, pools: [], safety: null }
  }
  const card = recordCardText()
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const total = () => document.querySelector('.fig.exchange dd').textContent.trim()
  await settle()
  assert.equal(total(), '$49.85')
  assert.deepEqual([...document.querySelectorAll('button.row .get')].map(el => el.textContent.trim()),
    ['Estimated · $29.91', 'Estimated · $19.94'])
  document.getElementById('token-' + holdings[0].mint).click()
  await settle()
  assert.match(document.querySelector('.detail').textContent, /one global trading volume for these 2 tokens/)
  assert.deepEqual(volumeCells(document).at(-1), ['Global markets', '$400.00', '15%'])

  const search = document.querySelector('#token-search')
  search.value = holdings[0].mint
  search.dispatchEvent(new window.Event('input'))
  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  assert.equal(document.querySelectorAll('button.row').length, 1)
  assert.equal(document.querySelector('button.row .get').textContent.trim(), 'Estimated · $11.96')
  assert.equal(total(), '$19.94')
  assert.deepEqual([...document.querySelector('.estimate-methods tbody tr').cells].map(cell => cell.textContent),
    ['Exchange volume model', '2', '$19.94'])
  assert.equal(volumeCells(document).at(-1)[1], '$400.00')
  const save = [...document.querySelectorAll('button')].find(el => el.textContent === 'Save result as PNG')
  save.click()
  assert.ok(card.includes('$19.94'))
  assert.ok(card.includes('Exchange volume model · $19.94'))
  assert.deepEqual(volumeRequests, ['one-coin'])
})

test('the page and card show only the methods counted at the selected size and currency', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address)
  const { languages, translate } = await import('../../utils/messages.js')
  const holding = (suffix, symbol, market) => ({
    mint: '1'.repeat(31) + suffix, symbol, name: symbol, amount: 100, paperUsd: 100, priceUsd: 1,
    hasMarket: true, ...market,
  })
  let tokens = [
    holding('2', 'CAPPED', { quote: { receivedUsd: 120 } }),
    holding('3', 'POOL', { reserveUsd: 200 }),
    holding('4', 'EXCHANGE', { reserveUsd: 20, globalVolume24hUsd: 1600, quote: { receivedUsd: 20 } }),
    holding('5', 'EXCLUDED', { nonTransferable: true, reserveUsd: 200 }),
  ]
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    assert.equal(url, '/api/wallet/' + address)
    return { address, tokens, holdingsCount: tokens.length, fetchedAt: '2026-01-01T00:00:00Z' }
  }
  const lines = []
  window.HTMLCanvasElement.prototype.getContext = () => ({
    measureText: text => ({ width: text.length * 10 }), fillRect() {}, fillText(text) { lines.push(text) },
  })
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,c2FtcGxl'
  window.HTMLAnchorElement.prototype.click = () => {}
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label)
  function save(language) {
    lines.length = 0
    button(translate(language, 'saveCard')).click()
    return lines.join(' ')
  }
  const rows = () => [...document.querySelectorAll('.estimate-methods tbody tr')].map(tr =>
    [...tr.cells].map(cell => cell.textContent.trim()))
  const select = (el, value) => { el.value = value; el.dispatchEvent(new window.Event('change')) }
  await settle()
  const details = document.querySelector('.estimate-methods')
  details.querySelector('summary').click()
  assert.equal(details.open, true)
  assert.equal(details.querySelector('caption').textContent, 'Estimate with exchanges · $229.61')
  assert.equal(document.querySelector('.fig.solana dd').textContent.trim(), '$169.85')
  const [language, currency] = document.querySelectorAll('.settings select')
  for (const [code, { locale }] of Object.entries(languages)) {
    select(language, code)
    await settle()
    const usd = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })
    const expected = [['methodJupiter', 100], ['methodPool', 49.85], ['methodExchange', 79.76]]
      .map(([key, amount]) => [translate(code, key), '1', usd.format(amount)])
    assert.deepEqual(rows(), expected)
    const card = save(code)
    for (const [label, , amount] of expected) {
      assert.ok(card.includes(label + ' · ' + amount), `${code}: expected "${label} · ${amount}" in ${card}`)
    }
  }
  select(language, 'en')
  select(currency, 'eur')
  document.querySelector('input[type=radio][value="0.25"]').click()
  const search = document.querySelector('#token-search')
  search.value = 'EXCLUDED'
  search.dispatchEvent(new window.Event('input'))
  await settle()
  assert.equal(document.querySelectorAll('button.row').length, 1)
  assert.equal(details.open, true)
  assert.deepEqual(rows(), [['Solana pool model', '1', '€15.95'], ['Exchange volume model', '1', '€18.77']])
  assert.equal(details.querySelector('caption').textContent, 'Estimate with exchanges · €34.72')
  const card = save('en')
  assert.ok(card.includes('Solana pool model · €15.95') && card.includes('Exchange volume model · €18.77'))
  assert.ok(!card.includes('Jupiter quote'))

  tokens = [tokens[3]]
  button('Refresh').click()
  await settle()
  assert.equal(document.querySelector('.estimate-methods'), null)
  assert.ok(!save('en').includes(translate('en', 'methodsTitle')))
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address, '/api/wallet/' + address])
})

test('pool price labels and payouts follow the sale size and currency even when the wallet price goes missing', async t => {
  const address = '1'.repeat(32), mint = '1'.repeat(31) + '2'
  setupDom(t, '?w=' + address + '&sell=25')
  const calls = []
  let priced = true
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    if (url === '/api/wallet/' + address) {
      const token = { mint, name: 'Sample', symbol: 'SAMPLE', amount: 100, rawAmount: '100', decimals: 0,
        priceUsd: priced ? 1 : null, paperUsd: priced ? 100 : null, hasMarket: priced, reserveUsd: 600 }
      return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 1, tokens: [token] }
    }
    assert.equal(url, '/api/token/' + mint)
    return { safety: {}, poolsAvailable: true, pools: [
      { address: 'a', name: 'First', reserveUsd: 200, tokenPriceUsd: 2 },
      { address: 'b', name: 'Second', reserveUsd: 200, tokenPriceUsd: 0.5 },
      { address: 'c', name: 'Third', reserveUsd: 200, tokenPriceUsd: null },
    ] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const table = () => document.querySelector('.pool-comparison')
  const labels = () => [...table().querySelectorAll('tbody th')].map(cell => cell.querySelector('small')?.textContent)
  const amounts = () => poolCells().map(row => row.at(-1))
  const walletAmount = () => document.querySelector('.fig.sale dd')?.textContent.trim()
  await settle()
  document.querySelector('button.row').click()
  await settle()
  assert.deepEqual(labels(), ['Pool price · $2.00 per token', 'Pool price · $0.5 per token', 'Wallet listed value · $25.00 for this sale'])
  assert.deepEqual(amounts(), ['$33.23', '$11.08', '$19.94'])
  assert.equal(walletAmount(), '$23.01')
  assert.equal(table().querySelector('select'), null)
  document.querySelector('input[type=radio][value="0.5"]').click()
  const currency = document.querySelectorAll('.settings select')[1]
  currency.value = 'eur'
  currency.dispatchEvent(new window.Event('change'))
  await settle()
  assert.equal(table().querySelector('caption').textContent, 'Selling 50 SAMPLE in one pool')
  assert.deepEqual(labels(), ['Pool price · €1.60 per token', 'Pool price · €0.4 per token', 'Wallet listed value · €40.00 for this sale'])
  assert.deepEqual(amounts(), ['€39.88', '€15.95', '€26.59'])
  assert.equal(walletAmount(), '€34.18')
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address, '/api/token/' + mint])

  priced = false
  const refresh = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Refresh')
  refresh.click()
  await settle()
  document.querySelector('button.row').click()
  await settle()
  assert.equal(walletAmount(), undefined)
  assert.deepEqual(amounts(), ['€39.88', '€15.95', 'Unavailable'])
  assert.equal(labels()[2], undefined)
  assert.ok(table().querySelector('.hint').textContent.includes('separate from the wallet total'))
  const poolSize = table().querySelector('select')
  assert.equal(poolSize.value, '0.5')
  poolSize.value = '0.25'
  poolSize.dispatchEvent(new window.Event('change'))
  await settle()
  assert.equal(table().querySelector('caption').textContent, 'Selling 25 SAMPLE in one pool')
  assert.deepEqual(amounts(), ['€26.59', '€8.86', 'Unavailable'])
  assert.equal(walletAmount(), undefined)
  assert.equal(new URLSearchParams(location.search).get('sell'), '25')
  assert.equal(calls.length, 5)
})

test('a wallet without a listed price can move from zero whole units to a pool estimate', async t => {
  const address = '1'.repeat(32), mint = '1'.repeat(31) + '2'
  setupDom(t, '?w=' + address + '&sell=25')
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/wallet/' + address) return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 1, tokens: [
      { mint, name: 'Whole token', symbol: 'WHOLE', amount: 3, rawAmount: '3', decimals: 0, hasMarket: false },
    ] }
    assert.equal(url, '/api/token/' + mint)
    return { safety: {}, poolsAvailable: true, pools: [{ address: 'a', name: 'Pool A', reserveUsd: 20, tokenPriceUsd: 10 }] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  document.querySelector('button.row').click()
  await settle()
  assert.equal(document.querySelector('.sale-sizes'), null)
  const size = document.querySelector('.pool-comparison select')
  assert.equal(size.value, '0.25')
  assert.equal(poolCells()[0].length, 3)
  for (const [portion, amount, estimate] of [['0.5', '1', '$4.99'], ['1', '3', '$7.48']]) {
    size.value = portion
    size.dispatchEvent(new window.Event('change'))
    await settle()
    assert.equal(document.querySelector('.pool-comparison caption').textContent, 'Selling ' + amount + ' WHOLE in one pool')
    assert.equal(poolCells()[0].at(-1), estimate)
    assert.equal(document.querySelector('.fig.sale'), null)
  }
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address, '/api/token/' + mint])
})

test('live pool details follow the current rounded quantity and currency after a delayed response', async t => {
  const address = '1'.repeat(32)
  const mint = '1'.repeat(31) + '2'
  setupDom(t, '?w=' + address)
  const token = { mint, name: 'Whole token', symbol: 'WHOLE', amount: 3, decimals: 0, rawAmount: '3',
    priceUsd: 10, paperUsd: 30, hasMarket: true, reserveUsd: null, quote: { receivedUsd: 28 } }
  const pending = Promise.withResolvers()
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    if (url === '/api/wallet/' + address) return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 1, tokens: [token] }
    assert.equal(url, '/api/token/' + mint)
    return pending.promise
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const caption = () => document.querySelector('.pool-comparison caption').textContent
  const choose = size => document.querySelector('input[type=radio][value="' + size + '"]').click()
  await settle()
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$28.00')
  document.querySelector('button.row').click()
  choose('0.5')
  await settle()
  const currency = document.querySelectorAll('.settings select')[1]
  currency.value = 'eur'
  currency.dispatchEvent(new window.Event('change'))
  pending.resolve({ safety: null, poolsAvailable: true, pools: [
    { address: 'a', name: 'Reading', reserveUsd: 20, volume24hUsd: 3 },
    { address: 'b', name: 'Zero', reserveUsd: 0, volume24hUsd: null },
    { address: 'c', name: 'Missing', reserveUsd: null, volume24hUsd: 10 },
  ] })
  await settle()
  assert.equal(caption(), 'Selling 1 WHOLE in one pool')
  assert.deepEqual(poolCells(), [
    ['Reading', '€16.00', '€2.40', '€3.99'],
    ['Zero', '€0', 'Unavailable', '€0'],
    ['Missing', 'Unavailable', '€8.00', 'Unavailable'],
  ])
  assert.equal(document.querySelector('.fig.sale'), null)
  choose('0.25')
  await settle()
  assert.equal(caption(), 'Trading pools for this token')
  assert.deepEqual(poolCells().map(row => row.length), [3, 3, 3])
  choose('1')
  await settle()
  assert.equal(caption(), 'Selling 3 WHOLE in one pool')
  assert.equal(poolCells()[0][3], '€5.98')
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '€22.40')
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address, '/api/token/' + mint])
})

for (const missing of ['checks', 'pools']) {
  test('the open token can retry just its ' + missing + ' and keep the other section visible', async t => {
    const address = '1'.repeat(32)
    const mint = '1'.repeat(31) + '2'
    setupDom(t, '?w=' + address + '&sell=25')
    const token = { mint, name: 'Sample', symbol: 'SAMPLE', amount: 100, priceUsd: 1,
      paperUsd: 100, reserveUsd: 200, hasMarket: true }
    const pending = Promise.withResolvers()
    const checks = { data: { attributes: { mint_authority: 'no' } } }
    const pools = { data: [{ attributes: { address: mint, name: 'Sample pool', reserve_in_usd: '160' } }] }
    const marketCalls = []
    Object.assign(globalThis, {
      defineEventHandler: handler => handler,
      getRouterParam: () => mint,
      getQuery: event => Object.fromEntries(event.searchParams),
      cgOnchain: async path => {
        const part = path.endsWith('/info') ? 'checks' : 'pools'
        marketCalls.push(part)
        if (part === missing) {
          if (marketCalls.length <= 2) throw new Error('Fixture unavailable')
          await pending.promise
        }
        return part === 'checks' ? checks : pools
      },
    })
    const { default: tokenDetails } = await import('../../server/api/token/[mint].get.ts')
    const pageCalls = []
    globalThis.$fetch = async url => {
      pageCalls.push(url)
      if (url === '/api/rates') return { rates: { usd: 1 } }
      if (url === '/api/wallet/' + address) return { address, fetchedAt: '2026-01-01T00:00:00Z',
        holdingsCount: 1, tokens: [token] }
      return tokenDetails(new URL(url, location.origin))
    }
    const app = await mountPage()
    t.after(() => app.unmount())
    const settle = () => new Promise(resolve => setImmediate(resolve))
    await settle()
    const row = document.querySelector('button.row')
    row.click()
    await settle()
    const retry = document.querySelector('.detail-retry button')
    const status = document.querySelector('.detail-retry [role=status]')
    const known = document.querySelector(missing === 'checks' ? '.pool-comparison' : '.detail .chips')
    assert.ok(known.textContent.includes(missing === 'checks' ? '$18.99' : 'New tokens cannot be created'))
    assert.equal(retry.textContent.trim(), missing === 'checks' ? 'Retry token checks' : 'Retry trading pools')
    retry.focus()
    retry.click()
    retry.click()
    await settle()
    assert.equal(retry.getAttribute('aria-disabled'), 'true')
    assert.match(status.textContent, /Loading/)
    assert.equal(known.isConnected, true)
    assert.equal(document.activeElement, status)
    pending.resolve()
    await settle()
    assert.equal(document.activeElement, status)
    assert.match(status.textContent, /Token details updated/)
    assert.equal(known.isConnected, true)
    assert.equal(retry.isConnected, false)
    assert.equal(row.getAttribute('aria-expanded'), 'true')
    assert.equal(document.querySelector('input[type=radio]:checked').value, '0.25')
    assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$19.94')
    assert.equal(poolCells()[0].at(-1), '$18.99')
    assert.match(document.querySelector('.detail .chips').textContent, /New tokens cannot be created/)
    row.click()
    await settle()
    row.click()
    await settle()
    assert.deepEqual(marketCalls, ['checks', 'pools', missing])
    assert.deepEqual(pageCalls, ['/api/rates', '/api/wallet/' + address, '/api/token/' + mint,
      '/api/token/' + mint + '?part=' + missing])
  })
}

test('refreshing the wallet drops an older detail retry for the same mint', async t => {
  const address = '1'.repeat(32)
  const mint = '1'.repeat(31) + '2'
  setupDom(t, '?w=' + address)
  const late = Promise.withResolvers()
  let walletReads = 0
  let detailReads = 0
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/wallet/' + address) {
      walletReads++
      return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 1, tokens: [
        { mint, name: 'Sample', symbol: 'SAMPLE', amount: 100, paperUsd: 100, hasMarket: true, reserveUsd: 200 },
      ] }
    }
    if (url.endsWith('?part=pools')) return late.promise
    if (++detailReads === 1) throw new Error('Both sections unavailable')
    return { safety: { holders: walletReads }, poolsAvailable: walletReads > 1, pools: [] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  document.querySelector('button.row').click()
  await settle()
  const retryBoth = document.querySelector('.detail-retry button')
  assert.equal(retryBoth.textContent.trim(), 'Retry token details')
  retryBoth.click()
  await settle()
  document.querySelector('.detail-retry button').click()
  const refresh = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Refresh')
  refresh.click()
  await settle()
  document.querySelector('button.row').click()
  await settle()
  late.resolve({ safety: null, poolsAvailable: true, pools: [{ address: mint, name: 'Old pool' }] })
  await settle()
  assert.match(document.querySelector('.detail .chips').textContent, /Holders: 2/)
  assert.match(document.querySelector('.detail').textContent, /No pools were listed/)
  assert.equal(document.querySelector('.pool-comparison'), null)
  assert.equal(document.querySelector('.detail-retry'), null)
})

test('the wallet difference ranks all included holdings and opens the exact contributor', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address)
  function holding(suffix, symbol, listed, quote, reserveUsd = null) {
    return { mint: '1'.repeat(31) + suffix, symbol, name: symbol, amount: listed, priceUsd: 1,
      paperUsd: listed, hasMarket: true, reserveUsd, quote: quote === null ? null : { receivedUsd: quote } }
  }
  const small = holding('2', 'SAME', 40, 0, 0)
  const medium = holding('3', 'SAME', 100, 65, 200)
  let tokens = [small, holding('4', 'LARGE', 1000, 900), medium,
    holding('5', 'TINIER', 25, 20), holding('6', 'TINY', 50, 30), holding('7', 'MISSING', 10000, null)]
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    if (url === '/api/wallet/' + address) return { address, tokens, holdingsCount: tokens.length,
      fetchedAt: '2026-01-01T00:00:00Z' }
    assert.equal(url, '/api/token/' + medium.mint)
    return { safety: {}, poolsAvailable: true, pools: [] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const rows = () => [...document.querySelectorAll('.gap-breakdown tbody tr')]
  const values = () => rows().map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent))
  await settle()
  const disclosure = document.querySelector('.gap-breakdown')
  disclosure.querySelector('summary').click()
  assert.equal(disclosure.open, true)
  assert.deepEqual(rows().map(row => row.querySelector('button')?.textContent || row.cells[0].textContent),
    ['LARGE', 'SAME', 'SAME', 'Other tokens (2)'])
  assert.deepEqual(values(), [['$100.00', '50%'], ['$40.00', '20%'], ['$35.00', '17.5%'], ['$25.00', '12.5%']])
  assert.deepEqual(rows().slice(1, 3).map(row => row.querySelector('code').textContent), [small.mint, medium.mint])

  const search = document.querySelector('#token-search')
  search.value = 'MISSING'
  search.dispatchEvent(new window.Event('input'))
  await settle()
  assert.equal(document.querySelectorAll('button.row').length, 1)
  assert.equal(rows().length, 4)
  rows()[2].querySelector('button').click()
  await settle()
  assert.equal(search.value, medium.mint)
  assert.equal(document.activeElement.id, 'token-' + medium.mint)
  assert.equal(document.activeElement.getAttribute('aria-expanded'), 'true')
  assert.ok(document.getElementById('detail-' + medium.mint))
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$1,015.00')

  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  assert.equal(disclosure.open, true)
  assert.deepEqual(values(), [['$10.00', '66.4%'], ['$5.06', '33.6%']])
  const currency = document.querySelectorAll('.settings select')[1]
  currency.value = 'eur'
  currency.dispatchEvent(new window.Event('change'))
  await settle()
  assert.deepEqual(values(), [['€8.00', '66.4%'], ['€4.05', '33.6%']])
  rows()[1].querySelector('button').click()
  await settle()
  assert.equal(document.activeElement.getAttribute('aria-expanded'), 'true')
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address, '/api/token/' + medium.mint])

  tokens = [holding('4', 'FLAT', 25, 25)]
  document.querySelector('input[type=radio][value="1"]').click()
  const refresh = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Refresh')
  refresh.click()
  await settle()
  assert.equal(document.querySelector('.gap-breakdown'), null)
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '€20.00')
})

test('a refreshed mint supply brings a whole token into the full-sale total and explains omissions on the card', async t => {
  const address = '1'.repeat(32)
  const first = '1'.repeat(31) + '2'
  const second = '1'.repeat(31) + '3'
  const program = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
  const largeSupply = '9007199254740993'
  setupDom(t, '?w=' + address + '&sell=25')
  const { getHoldings } = await import('../../server/utils/solana.ts')
  const { translate } = await import('../../utils/messages.js')
  let supply = null
  let checks = 0
  const issued = amount => ({ owner: program, data: { parsed: {
    type: 'mint', info: { isInitialized: true, decimals: 0, supply: amount },
  } } })
  Object.assign(globalThis, {
    defineEventHandler: fn => fn, getRouterParam: (event, key) => event[key],
    getHoldings, useRuntimeConfig: () => ({ solanaRpcUrl: 'fixture-rpc' }), cgSource: () => 'Fixture',
    cgTokensMulti: async (_, mints) => ({ market: new Map(mints.includes(first) ? [[first, {
      symbol: 'WHOLE', name: 'Whole token', price_usd: '10', total_reserve_in_usd: '200',
    }]] : []), failed: new Set() }),
  })
  const { default: wallet } = await import('../../server/api/wallet/[address].get.ts')
  globalThis.$fetch = async (url, options) => {
    if (url === '/api/wallet/' + address) return wallet({ address })
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/token/' + first) return { safety: {}, poolsAvailable: true, pools: [] }
    assert.equal(url, 'fixture-rpc')
    const { method, params } = options.body
    if (method === 'getAccountInfo') return '{"result":{"value":null}}'
    let value
    if (method === 'getTokenAccountsByOwner') {
      value = params[1].programId === program ? [first, second].map(mint => ({
        account: { data: { parsed: { info: { mint, state: 'initialized', tokenAmount: { decimals: 0, amount: '1' } } } } },
      })) : []
    } else {
      assert.equal(method, 'getMultipleAccounts')
      assert.deepEqual(params[0], [first, second])
      checks++
      value = [supply && issued(supply), issued('1')]
    }
    return JSON.stringify({ result: { value } })
  }
  const lines = recordCardText()
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const click = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label).click()
  const result = () => document.querySelector('.result').textContent
  function card() {
    lines.length = 0
    click('Save result as PNG')
    return lines.join(' ')
  }
  await settle()
  const skipped = translate('en', 'supplyOne', { count: 1 })
  const unknown = translate('en', 'supplyUnavailable', { count: 1 })
  for (const text of [result(), card()]) {
    for (const note of [skipped, unknown, translate('en', 'limited'), translate('en', 'emptyAfterSupply')]) {
      assert.ok(text.includes(note), note)
    }
  }
  assert.equal(document.querySelector('.fig.sale'), null)
  supply = largeSupply
  click('Refresh')
  await settle()
  assert.equal(document.querySelector('input[type=radio]:checked').value, '0.25')
  assert.equal(document.querySelector('.empty').textContent, translate('en', 'noneAtSize'))
  document.querySelector('input[type=radio][value="1"]').click()
  await settle()
  document.querySelector('button.row').click()
  await settle()
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$9.06')
  assert.ok(document.querySelector('.detail').textContent.includes('a total supply of 9,007,199,254,740,993'))
  for (const text of [result(), card()]) {
    assert.ok(text.includes(skipped))
    assert.ok(text.includes('$9.06'))
    assert.ok(!text.includes(unknown))
    assert.ok(!text.includes(translate('en', 'limited')))
  }
  assert.equal(checks, 2)
})

test('a supply check limit has its own count in the selected language on screen and on the card', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address)
  localStorage.setItem('exitcheck:language', 'ko')
  const { translate } = await import('../../utils/messages.js')
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    assert.equal(url, '/api/wallet/' + address)
    return { address, fetchedAt: '2026-01-01T00:00:00Z', tokens: [], holdingsCount: 0,
      singleUnitOmissions: { supplyOne: 98, unavailable: 2, overLimit: 3 } }
  }
  const lines = recordCardText()
  const app = await mountPage()
  t.after(() => app.unmount())
  await new Promise(resolve => setImmediate(resolve))
  const coverage = document.querySelector('.coverage').textContent
  const button = [...document.querySelectorAll('button')].find(el => el.textContent === translate('ko', 'saveCard'))
  button.click()
  for (const [key, count] of [['supplyOne', 98], ['supplyUnavailable', 2], ['supplyOverLimit', 3]]) {
    const note = translate('ko', key, { count })
    assert.ok(coverage.includes(note))
    assert.ok(lines.join(' ').includes(note))
  }
})

test('the native SOL fee balance follows the wallet check on screen and on the saved card', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address + '&sell=25')
  const { WSOL_MINT } = await import('../../server/lib/balances.js')
  const { translate } = await import('../../utils/messages.js')
  let tokens = [{ mint: WSOL_MINT, symbol: 'WSOL', name: 'Wrapped SOL', amount: 1,
    decimals: 9, rawAmount: '1000000000', hasMarket: true, priceUsd: 100, paperUsd: 100, reserveUsd: 200 }]
  let nativeLamports = '0'
  let refreshFails = false
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    assert.equal(url, '/api/wallet/' + address)
    if (refreshFails) throw new Error('Wallet unavailable')
    return { address, fetchedAt: '2026-01-01T00:00:00Z', tokens, nativeLamports,
      holdingsCount: tokens.length, balancesPartial: nativeLamports === null,
      missingBalanceSources: nativeLamports === null ? ['nativeSol'] : [] }
  }
  const lines = []
  window.HTMLCanvasElement.prototype.getContext = () => ({
    measureText: text => ({ width: text.length * 10 }), fillRect() {}, fillText(text) { lines.push(text) },
  })
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,c2FtcGxl'
  window.HTMLAnchorElement.prototype.click = () => {}
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label)
  const estimate = () => document.querySelector('.fig.sale dd').textContent.trim()
  function checkNote(expected, language = 'en') {
    assert.equal(document.querySelector('.native-fee-note').textContent, expected)
    lines.length = 0
    button(translate(language, 'saveCard')).click()
    assert.ok(lines.join(' ').includes(expected))
  }
  await settle()
  checkNote(translate('en', 'nativeFeesZero'))
  assert.equal(estimate(), '$19.94')
  document.querySelector('input[type=radio][value="1"]').click()
  const [language, currency] = document.querySelectorAll('.settings select')
  currency.value = 'eur'
  currency.dispatchEvent(new window.Event('change'))
  await settle()
  assert.equal(estimate(), '€39.88')
  checkNote(translate('en', 'nativeFeesZero'))

  nativeLamports = null
  button('Refresh').click()
  await settle()
  assert.match(document.querySelector('.coverage').textContent, /could not check native SOL/)
  checkNote(translate('en', 'nativeFeesUnknown'))
  assert.equal(estimate(), '€39.88')

  nativeLamports = '1'
  tokens = [{ ...tokens[0], symbol: 'SOL', name: 'Solana', native: true,
    rawAmount: '1000000001', amount: 1.000000001, paperUsd: 100.0000001 }]
  button('Refresh').click()
  await settle()
  checkNote(translate('en', 'nativeFeesPositive', { amount: '0.000000001' }))
  assert.ok(document.querySelector('button.row').textContent.includes('1.000000001'))
  refreshFails = true
  language.value = 'ko'
  language.dispatchEvent(new window.Event('change'))
  await settle()
  button(translate('ko', 'refresh')).click()
  await settle()
  checkNote(translate('ko', 'nativeFeesPositive', { amount: '0.000000001' }), 'ko')
  assert.match(document.querySelector('.result [role=status]').textContent, /마지막/)

  refreshFails = false
  tokens = []
  nativeLamports = '0'
  button(translate('ko', 'refresh')).click()
  await settle()
  assert.equal(document.querySelector('.native-fee-note'), null)
  lines.length = 0
  button(translate('ko', 'saveCard')).click()
  assert.ok(!lines.join(' ').includes(translate('ko', 'nativeFeesZero')))
})

test('a first visitor can explore practice without an API, return to live data and open practice from home', async t => {
  setupDom(t, '?practice=1&sell=25')
  const address = '1'.repeat(32)
  localStorage.setItem('exitcheck:recent-wallets', JSON.stringify([address]))
  localStorage.setItem('exitcheck:currency', 'eur')
  const calls = []
  const cardLines = []
  const downloads = []
  window.HTMLCanvasElement.prototype.getContext = () => ({
    measureText: text => ({ width: text.length * 10 }), fillRect() {},
    fillText(text) { cardLines.push(text) },
  })
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,c2FtcGxl'
  window.HTMLAnchorElement.prototype.click = function () { downloads.push(this.download) }
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    if (url === '/api/wallet/' + address) return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 0, tokens: [] }
    throw new Error('Unexpected request ' + url)
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label)
  const estimate = () => document.querySelector('.fig.sale dd').textContent.trim()
  const heading = () => document.querySelector('main h1')

  assert.equal(document.activeElement, heading())
  assert.equal(heading().textContent, 'Practice wallet')
  assert.match(document.querySelector('.who').textContent, /balances and prices are made up/)
  assert.equal(estimate(), '$19.94')
  assert.match(document.querySelector('.native-fee-note').textContent, /This wallet holds 0 native SOL\./)
  assert.equal(document.querySelector('.gap-breakdown tbody button').textContent, 'SAMPLE')
  assert.deepEqual([...document.querySelectorAll('.gap-breakdown td')].map(cell => cell.textContent), ['$5.06', '100%'])
  assert.equal(button('Refresh'), undefined)
  assert.equal(button('Copy link with full address'), undefined)
  assert.equal(document.querySelector('footer'), null)
  for (const row of document.querySelectorAll('button.row')) row.click()
  await settle()
  assert.equal(document.querySelectorAll('.detail').length, 2)
  assert.equal(document.querySelector('.detail-retry'), null)
  assert.deepEqual(volumeCells(document), [['Solana pools', '$50.00', '50%'], ['Global markets', '$250.00', '10%']])
  assert.deepEqual(poolCells(), [
    ['Sample pool A', '$160.00', '$40.00', '$18.99'],
    ['Sample pool B', '$40.00', '$10.00', '$11.08'],
  ])
  assert.match(document.querySelector('.nomarket .detail').textContent, /No 24-hour trading volume data/)
  assert.match(document.querySelector('.nomarket .why').textContent, /example has no price/)
  assert.equal(document.querySelector('.facts time'), null)
  assert.equal(document.querySelector('.detail a'), null)
  assert.equal(document.querySelector('.result img'), null)

  for (const [size, amount] of [['0.5', '$33.23'], ['0.75', '$42.73'], ['1', '$49.85'], ['0.25', '$19.94']]) {
    document.querySelector('input[type=radio][value="' + size + '"]').click()
    await settle()
    assert.equal(estimate(), amount)
    const [local, global] = volumeCells(document)
    assert.equal(local[2], (Number(size) * 200) + '%')
    assert.equal(global[2], (Number(size) * 40) + '%')
    assert.equal(location.search, size === '1' ? '?practice=1' : '?practice=1&sell=' + Number(size) * 100)
  }
  assert.deepEqual(calls, [])
  button('Save result as PNG').click()
  await settle()
  assert.deepEqual(downloads, ['ExitCheck.png'])
  const card = cardLines.join(' ')
  assert.ok(card.includes(document.querySelector('.native-fee-note').textContent))
  for (const label of ['Practice wallet', 'balances and prices are made up', '25%', 'USD', '$19.94']) assert.ok(card.includes(label))
  assert.doesNotMatch(card, /checked at|oldest price|Invalid Date|undefined/i)
  const { languages, translate } = await import('../../utils/messages.js')
  const languageSelector = document.querySelector('.settings select')
  for (const code of [...Object.keys(languages), 'en']) {
    languageSelector.value = code
    languageSelector.dispatchEvent(new window.Event('change'))
    await settle()
    assert.equal(heading().textContent, translate(code, 'practiceWallet'))
    assert.equal(document.querySelector('.pool-comparison caption').textContent,
      translate(code, 'poolSaleTitle', { amount: '25', symbol: 'SAMPLE' }))
    const fee = new Intl.NumberFormat(languages[code].locale, { style: 'percent', maximumFractionDigits: 1 }).format(0.003)
    assert.equal(document.querySelector('.pool-comparison .hint').textContent, translate(code, 'poolSaleNote', { fee }))
    assert.equal(document.querySelector('.gap-breakdown summary').textContent, translate(code, 'gapTitle'))
    assert.deepEqual(volumeCells(document).map(row => row[0]), ['solanaPools', 'globalMarkets'].map(key => translate(code, key)))
    assert.ok(document.querySelector('.who').textContent.includes(translate(code, 'practiceData')))
    assert.equal(estimate(), new Intl.NumberFormat(languages[code].locale, { style: 'currency', currency: 'USD' }).format(19.94))
  }
  assert.deepEqual(calls, [])
  assert.equal(localStorage.getItem('exitcheck:currency'), 'eur')
  assert.equal(localStorage.getItem('exitcheck:recent-wallets'), JSON.stringify([address]))

  button('Check another wallet').click()
  await settle()
  assert.equal(document.activeElement.id, 'wallet-address')
  assert.equal(document.querySelectorAll('select')[1].value, 'eur')
  button('1111…1111').click()
  await settle()
  assert.equal(heading().textContent, 'Wallet estimate')
  assert.ok(button('Refresh') && button('Copy link with full address'))
  assert.equal(location.search, '?w=' + address)
  button('Check another wallet').click()
  await settle()
  const sampleButton = [...document.querySelectorAll('.samples button')].find(el => el.textContent.includes('Wallet A'))
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address])
  sampleButton.click()
  await settle()
  assert.match(document.querySelector('#check-error').textContent, /could not read this wallet/)
  assert.equal(calls.length, 3)
  assert.match(calls[2], /^\/api\/wallet\//)
  button('Try a practice wallet').click()
  await settle()
  assert.equal(estimate(), '$49.85')
  assert.equal(location.search, '?practice=1')
  assert.equal(document.querySelector('#check-error'), null)
  assert.equal(calls.length, 3)
  assert.equal(localStorage.getItem('exitcheck:recent-wallets'), JSON.stringify([address]))
})

test('live token details keep the rounded sale, volume currencies and missing readings in sync', async t => {
  const address = '1'.repeat(32)
  const mint = '1'.repeat(31) + '2'
  setupDom(t, '?w=' + address + '&sell=50')
  let local = 20, global = 0
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    if (url === '/api/token/' + mint) return { safety: null, poolsAvailable: true, pools: [] }
    if (url === '/api/wallet/' + address) return {
      address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 1, tokens: [{
        mint, symbol: 'WHOLE', name: 'Whole token', amount: 3, decimals: 0, rawAmount: '3',
        hasMarket: true, priceUsd: 10, paperUsd: 30, reserveUsd: 60,
        volume24hUsd: local, globalVolume24hUsd: global,
      }],
    }
    throw new Error('Unexpected URL ' + url)
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  document.querySelector('button.row').click()
  await settle()
  const caption = () => document.querySelector('.trading-volume caption').textContent
  assert.match(caption(), /\$10\.00/)
  assert.deepEqual(volumeCells(document), [['Solana pools', '$20.00', '50%'], ['Global markets', '$0', 'Unavailable']])
  const currency = document.querySelectorAll('.settings select')[1]
  currency.value = 'eur'
  currency.dispatchEvent(new window.Event('change'))
  await settle()
  assert.match(caption(), /€8\.00/)
  assert.deepEqual(volumeCells(document), [['Solana pools', '€16.00', '50%'], ['Global markets', '€0', 'Unavailable']])
  assert.deepEqual(splitCells(), [
    ['All at once', '€5.98', '€5.98'], ['2 sales', 'Too few token units'],
    ['5 sales', 'Too few token units'], ['10 sales', 'Too few token units'],
  ])

  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  assert.equal(document.querySelector('.trading-volume thead tr').cells.length, 2)
  assert.deepEqual(volumeCells(document), [['Solana pools', '€16.00'], ['Global markets', '€0']])
  assert.equal(document.querySelector('.split-sales'), null)
  assert.doesNotMatch(caption(), /€/)
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address, '/api/token/' + mint])

  local = null
  global = 125
  const refresh = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Refresh')
  refresh.click()
  await settle()
  document.querySelector('input[type=radio][value="1"]').click()
  await settle()
  document.querySelector('button.row').click()
  await settle()
  assert.match(caption(), /€24\.00/)
  assert.deepEqual(volumeCells(document), [['Solana pools', 'Unavailable', 'Unavailable'], ['Global markets', '€100.00', '24%']])
  assert.deepEqual(splitCells()[1], ['2 sales', '€11.96', '€15.55'])
  assert.match(document.querySelector('.split-sales').textContent, /one extra token unit/)
})

test('practice shows both pool scenarios for the same quantity as the sale size changes', async t => {
  setupDom(t, '?practice=1')
  const calls = []
  globalThis.$fetch = async url => { calls.push(url); throw new Error('Unexpected request') }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  for (const row of document.querySelectorAll('button.row')) row.click()
  await settle()
  assert.equal(document.querySelector('.nomarket .split-sales table'), null)
  assert.match(document.querySelector('.nomarket .split-sales').textContent, /need a token price and a reported pool balance/)
  const headers = () => [...document.querySelectorAll('.split-sales th[scope="col"]')].map(th => th.textContent)
  assert.deepEqual(headers(), ['Sales', 'No pool recovery', 'Full pool recovery'])
  const caption = () => document.querySelector('.split-sales caption').textContent
  assert.match(caption(), /100 SAMPLE/)
  assert.deepEqual(splitCells(), [
    ['All at once', '$49.85', '$49.85'], ['2 sales', '$49.85', '$66.47'],
    ['5 sales', '$49.85', '$83.08'], ['10 sales', '$49.85', '$90.64'],
  ])
  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  assert.match(caption(), /25 SAMPLE/)
  assert.deepEqual(splitCells(), [
    ['All at once', '$19.94', '$19.94'], ['2 sales', '$19.94', '$22.16'],
    ['5 sales', '$19.94', '$23.74'], ['10 sales', '$19.94', '$24.32'],
  ])
  const { languages, translate } = await import('../../utils/messages.js')
  const language = document.querySelector('.settings select')
  for (const [code, { locale }] of Object.entries(languages)) {
    language.value = code
    language.dispatchEvent(new window.Event('change'))
    await settle()
    assert.deepEqual(headers(), ['splitCount', 'splitNoRecovery', 'splitFullRecovery'].map(key => translate(code, key)))
    const usd = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })
    assert.deepEqual(splitCells()[3].slice(1), [usd.format(19.94), usd.format(24.32)])
    assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), usd.format(19.94))
  }
  assert.deepEqual(calls, [])
})

test('a non-transferable holding stays visible with its price and no sale actions', async t => {
  const address = '1'.repeat(32)
  const mint = '1'.repeat(31) + '2'
  const normalMint = '1'.repeat(31) + '3'
  setupDom(t, '?w=' + address + '&sell=25')
  const restricted = { mint, name: 'Example badge', symbol: 'BADGE', amount: 100, rawAmount: '100',
    decimals: 0, priceUsd: 1, paperUsd: 100, hasMarket: true, reserveUsd: 200, nonTransferable: true }
  const normal = { ...restricted, mint: normalMint, symbol: 'OPEN', nonTransferable: false }
  let tokens = [restricted]
  globalThis.$fetch = async url => {
    if (url === '/api/wallet/' + address) return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: tokens.length, tokens }
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/token/' + mint) return { safety: null, poolsAvailable: true, pools: [] }
    throw new Error('Unexpected request ' + url)
  }
  const card = []
  window.HTMLCanvasElement.prototype.getContext = () => ({
    measureText: text => ({ width: text.length * 10 }), fillRect() {}, fillText(text) { card.push(text) },
  })
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,c2FtcGxl'
  window.HTMLAnchorElement.prototype.click = () => {}
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label)
  await settle()

  const empty = document.querySelector('.result .empty').textContent
  assert.match(empty, /None of the tokens shown can be transferred/)
  assert.equal(document.querySelector('.fig.sale'), null)
  const row = document.querySelector('.nomarket button.row')
  assert.match(row.textContent, /BADGE/)
  assert.match(row.textContent, /Cannot transfer/)
  assert.match(row.textContent, /\$25/)
  row.click()
  await settle()
  const detail = document.querySelector('.nomarket .detail')
  assert.match(detail.querySelector('.why').textContent, /cannot send it to a buyer/)
  assert.match(detail.querySelector('.facts').textContent, /\$1.00/)
  assert.equal(detail.querySelector('.exact-sale, .amount-quote, .pool-sale-limit, .split-sales, .trading-volume, a[href*="jup.ag"]'), null)
  button('Save result as PNG').click()
  assert.ok(card.join(' ').includes(empty))
  assert.match(card.join(' '), /outside both totals \(1\).*\$25.00/)
  assert.ok(!card.includes('Estimated sale value'))

  tokens = [restricted, normal]
  button('Refresh').click()
  await settle()
  assert.equal(document.querySelector('.result .empty'), null)
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$19.94')
  assert.match(document.querySelector('.gap').textContent, /1 of 2 checked/)
  document.querySelector('input[type=radio][value="1"]').click()
  await settle()
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$49.85')
  assert.match(document.querySelector('.nomarket button.row').textContent, /\$100/)
})

test('finds hidden holdings and duplicate symbols without changing wallet totals or fetching details', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address)
  function token(id, name, symbol) {
    return { mint: '1'.repeat(31) + id, name, symbol, hasMarket: true, priceUsd: 0.1,
      paperUsd: 0.4, amount: 4, rawAmount: '4', decimals: 0, reserveUsd: 0 }
  }
  const small = token('5', 'Hidden holding', 'TWIN')
  const unpriced = { ...token('6', 'Unknown token', 'TWIN'), hasMarket: false, priceUsd: null, paperUsd: null }
  let tokens = [
    { ...token('2', 'Core token', 'CORE'), amount: 100, rawAmount: '100', priceUsd: 1, paperUsd: 100, reserveUsd: 200 },
    token('3', 'Small A', 'AAA'), token('4', 'Small B', 'BBB'), small, unpriced,
  ]
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/wallet/' + address) return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: tokens.length, tokens }
    if (url === '/api/token/' + unpriced.mint) return { safety: null, poolsAvailable: true, pools: [] }
    throw new Error('Unexpected request ' + url)
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const field = () => document.querySelector('input[type=search]')
  const find = async query => {
    field().value = query
    field().dispatchEvent(new window.Event('input'))
    await settle()
  }
  const rows = () => [...document.querySelectorAll('button.row')]
  const matchingMints = () => rows().map(row => row.querySelector('code').textContent.trim())
  const estimate = () => document.querySelector('.fig.sale dd').textContent.trim()
  const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label)
  await settle()
  assert.ok(field(), 'wallet result has a token search')
  assert.ok(!rows().some(row => row.textContent.includes('Hidden holding')))
  const initialRows = rows().map(row => row.textContent)
  const before = calls.slice()
  await find(' twin ')
  assert.deepEqual(matchingMints(), [small.mint, unpriced.mint])
  assert.match(document.querySelector('.token-search [role=status]').textContent, /2 of 5/)
  assert.equal(document.querySelector('.gsum, .more'), null)
  assert.match(document.querySelector('.gap').textContent, /4 of 5 checked/)
  assert.equal(estimate(), '$49.85')
  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  assert.deepEqual(matchingMints(), [small.mint, unpriced.mint])
  assert.equal(estimate(), '$19.94')
  assert.equal(location.search, '?w=' + address + '&sell=25')
  await find(unpriced.mint)
  assert.deepEqual(matchingMints(), [unpriced.mint])
  assert.deepEqual(calls, before)
  rows()[0].click()
  await settle()
  assert.equal(document.querySelector('.nomarket .row').getAttribute('aria-expanded'), 'true')
  assert.deepEqual(calls.slice(before.length), ['/api/token/' + unpriced.mint])
  await find('absent')
  assert.equal(rows().length, 0)
  assert.match(document.querySelector('.token-search [role=status]').textContent, /No match/)
  assert.equal(estimate(), '$19.94')
  button('Clear search').click()
  await settle()
  assert.equal(document.activeElement, field())
  assert.equal(field().value, '')
  document.querySelector('input[type=radio][value="1"]').click()
  await settle()
  assert.ok(document.querySelector('.more'))
  assert.deepEqual(rows().map(row => row.textContent), initialRows)
  assert.equal(document.querySelector('.nomarket .row').getAttribute('aria-expanded'), 'true')
  await find('twin')
  tokens = tokens.filter(row => row.mint !== small.mint)
  button('Refresh').click()
  await settle()
  assert.equal(field().value, 'twin')
  assert.deepEqual(matchingMints(), [unpriced.mint])
  assert.match(document.querySelector('.token-search [role=status]').textContent, /1 of 4/)
  assert.deepEqual(calls.slice(before.length), ['/api/token/' + unpriced.mint, '/api/wallet/' + address])
  button('Check another wallet').click()
  await settle()
  button('Try a practice wallet').click()
  await settle()
  assert.equal(field().value, '')
  assert.equal(rows().length, 2)
  const totalCalls = calls.length
  document.querySelector('input[type=radio][value="0.25"]').click()
  await find('unpriced')
  rows()[0].click()
  await settle()
  assert.match(document.querySelector('.detail .why').textContent, /example has no price/)
  assert.equal(estimate(), '$19.94')
  assert.equal(calls.length, totalCalls)
})

test('a truncated wallet searches all 600 checked rows using the names shown in the selected language', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address)
  localStorage.setItem('exitcheck:language', 'ko')
  const digits = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const tokens = Array.from({ length: 600 }, (_, i) => ({
    mint: '1'.repeat(30) + digits[10 + Math.floor(i / digits.length)] + digits[i % digits.length],
    symbol: 'SMALL', name: i === 599 ? 'Unknown token' : 'Small holding',
    amount: 2, decimals: 0, rawAmount: '2', hasMarket: false,
  }))
  const calls = []
  globalThis.$fetch = async url => {
    calls.push(url)
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/wallet/' + address) return {
      address, fetchedAt: '2026-01-01T00:00:00Z', tokens, holdingsCount: 625, truncated: true,
    }
    throw new Error('Unexpected request ' + url)
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  assert.equal(document.querySelectorAll('.row').length, 3)
  const search = document.querySelector('input[type=search]')
  const status = document.querySelector('.token-search [role=status]')
  assert.equal(search.labels[0].textContent, '이 지갑에서 토큰 찾기')
  assert.ok(document.getElementById(search.getAttribute('aria-describedby')))
  for (const [query, count] of [['알 수 없는', 1], ['unknown', 0], ['small', 600]]) {
    search.value = query
    search.dispatchEvent(new window.Event('input'))
    await settle()
    assert.equal(document.querySelectorAll('.row').length, count)
    assert.match(status.textContent, /600종/)
    assert.doesNotMatch(status.textContent, /625/)
    if (count === 1) assert.equal(document.querySelector('.row code').textContent, tokens[599].mint)
    assert.match(document.querySelector('.coverage').textContent, /625/)
  }
  assert.deepEqual(calls, ['/api/rates', '/api/wallet/' + address])
})

test('token details, wallet totals and saved cards distinguish wallet checks from price receipts', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address)
  const stamp = minute => '2026-01-01T10:0' + minute + ':00.000Z'
  const pool = { mint: '1'.repeat(31) + '2', symbol: 'POOL', name: 'Pool token',
    amount: 100, decimals: 0, rawAmount: '100', hasMarket: true, priceUsd: 1, paperUsd: 100,
    reserveUsd: 200, priceReceivedAt: stamp(2) }
  const quoted = { ...pool, mint: '1'.repeat(31) + '3', symbol: 'QUOTE',
    reserveUsd: null, quote: { receivedUsd: 90 }, priceReceivedAt: stamp(1) }
  const excluded = { ...pool, mint: '1'.repeat(31) + '4', symbol: 'OUT', reserveUsd: null, priceReceivedAt: stamp(0) }
  let tokens = [pool, quoted, excluded]
  let failRefresh = false
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url.startsWith('/api/token/')) return { safety: null, poolsAvailable: true, pools: [] }
    if (url === '/api/wallet/' + address && !failRefresh) return {
      address, fetchedAt: stamp(4), tokens, holdingsCount: tokens.length,
    }
    throw new Error('Wallet unavailable')
  }
  const lines = []
  window.HTMLCanvasElement.prototype.getContext = () => ({
    measureText: text => ({ width: text.length * 10 }), fillRect() {}, fillText(text) { lines.push(text) },
  })
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,c2FtcGxl'
  window.HTMLAnchorElement.prototype.click = () => {}
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label)
  const { languages, translate } = await import('../../utils/messages.js')
  function label(key, minute, language = 'en') {
    const time = new Date(stamp(minute)).toLocaleString(languages[language].locale, { timeZoneName: 'shortOffset' })
    return translate(language, key, { time })
  }
  const footer = () => document.querySelector('footer').textContent
  await settle()
  assert.ok(footer().includes(label('checkedAt', 4)))
  assert.ok(footer().includes(label('oldestPriceReceived', 1)))
  for (const row of document.querySelectorAll('button.row')) row.click()
  await settle()
  for (const [token, minute] of [[pool, 2], [quoted, 1], [excluded, 0]]) {
    const time = document.getElementById('detail-' + token.mint).querySelector('.facts time')
    assert.equal(time.dateTime, stamp(minute))
    assert.equal(time.textContent, label('priceReceived', minute))
  }

  // Only POOL can still be estimated at 25%. QUOTE has a full-size quote only.
  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$19.94')
  const languageSelect = document.querySelector('.settings select')
  for (const language of Object.keys(languages)) {
    languageSelect.value = language
    languageSelect.dispatchEvent(new window.Event('change'))
    await settle()
    assert.ok(footer().includes(label('oldestPriceReceived', 2, language)))
    assert.ok(footer().includes(label('checkedAt', 4, language)))
    assert.equal(document.getElementById('detail-' + pool.mint).querySelector('time').textContent,
      label('priceReceived', 2, language))
    lines.length = 0
    button(translate(language, 'saveCard')).click()
    assert.ok(lines.join(' ').includes(label('oldestPriceReceived', 2, language)))
    assert.ok(lines.join(' ').includes(label('checkedAt', 4, language)))
  }

  failRefresh = true
  const lastLanguage = languageSelect.value
  button(translate(lastLanguage, 'refresh')).click()
  await settle()
  lines.length = 0
  button(translate(lastLanguage, 'saveCard')).click()
  assert.ok(lines.join(' ').includes(label('refreshFailedAt', 4, lastLanguage)))
  assert.ok(lines.join(' ').includes(label('oldestPriceReceived', 2, lastLanguage)))

  // Mixed old and new response fields cannot support a wallet-wide oldest time.
  tokens = [pool, { ...quoted, reserveUsd: 200, priceReceivedAt: undefined }]
  failRefresh = false
  button(translate(lastLanguage, 'refresh')).click()
  await settle()
  assert.equal(document.querySelectorAll('footer span').length, 1)
  const legacy = [...document.querySelectorAll('button.row')].find(row => row.textContent.includes('QUOTE'))
  legacy.click()
  await settle()
  assert.equal(document.getElementById('detail-' + quoted.mint).querySelector('time'), null)
})

test('refresh on the page advances the wallet time while reusing the price from the real wallet handler', async t => {
  const address = '1'.repeat(32)
  const mint = '1'.repeat(31) + '2'
  setupDom(t, '?w=' + address)
  const start = Date.parse('2026-01-01T10:00:00Z')
  t.mock.timers.enable({ apis: ['Date'], now: start })
  globalThis.defineEventHandler = handler => handler
  globalThis.getRouterParam = (event, key) => event[key]
  globalThis.useRuntimeConfig = () => ({})
  globalThis.getHoldings = async () => ({
    holdings: [{ mint, amount: 4, decimals: 0, rawAmount: '4' }], partial: false,
  })
  const cg = await import('../../server/utils/cg.ts')
  Object.assign(globalThis, { cgTokensMulti: cg.cgTokensMulti, cgSource: cg.cgSource })
  const { default: wallet } = await import('../../server/api/wallet/[address].get.ts')
  let priceCalls = 0
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/wallet/' + address) return wallet({ address })
    if (url === '/api/token/' + mint) return { safety: null, poolsAvailable: true, pools: [] }
    assert.ok(new URL(url).pathname.includes('/networks/solana/tokens/multi/'))
    priceCalls++
    return { data: [{ attributes: { address: mint, price_usd: String(priceCalls), total_reserve_in_usd: '8' } }] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const { translate, languages } = await import('../../utils/messages.js')
  for (const [minute, receipt, calls, amount] of [[0, 0, 1, '$1.99'], [3, 0, 1, '$1.99'], [5, 5, 2, '$2.66']]) {
    if (minute) {
      t.mock.timers.setTime(start + minute * 60000)
      const refresh = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Refresh')
      refresh.click()
    }
    await settle()
    document.querySelector('button.row').click()
    await settle()
    assert.equal(priceCalls, calls)
    assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), amount)
    const priceTime = new Date(start + receipt * 60000)
    assert.equal(document.querySelector('.facts time').dateTime, priceTime.toISOString())
    const local = date => date.toLocaleString(languages.en.locale, { timeZoneName: 'shortOffset' })
    const footer = document.querySelector('footer').textContent
    assert.ok(footer.includes(translate('en', 'oldestPriceReceived', { time: local(priceTime) })))
    assert.ok(footer.includes(translate('en', 'checkedAt', { time: local(new Date(start + minute * 60000)) })))
  }
})

test('a quoted token shows exact USDC, the converted quote and the amount counted at each sale size', async t => {
  const address = '1'.repeat(32)
  const mint = '1'.repeat(31) + '2'
  setupDom(t, '?w=' + address)
  const { USDC_MINT } = await import('../../server/lib/balances.js')
  const { jupiterSellQuote } = await import('../../server/utils/jupiter.ts')
  const { translate, languages } = await import('../../utils/messages.js')
  Object.assign(globalThis, {
    defineEventHandler: handler => handler,
    getRouterParam: (event, key) => event[key],
    getHoldings: async () => ({ holdings: [{ mint, amount: 100, decimals: 0, rawAmount: '100' }], partial: false }),
    cgTokensMulti: async () => ({ failed: new Set(), market: new Map([
      [mint, { symbol: 'SAMPLE', price_usd: '1', total_reserve_in_usd: '200' }],
      [USDC_MINT, { price_usd: '0.95' }],
    ]) }),
    cgSource: () => 'Example', jupiterSellQuote,
  })
  const { default: wallet } = await import('../../server/api/wallet/[address].get.ts')
  let quoteCalls = 0
  globalThis.$fetch = async (url, options) => {
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    if (url === '/api/wallet/' + address) return wallet({ address })
    if (url === '/api/token/' + mint) return { pools: [], poolsAvailable: true, safety: null }
    assert.equal(new URL(url).pathname, '/swap/v1/quote')
    const { amount, inputMint, outputMint } = options.query
    quoteCalls++
    return { inputMint, outputMint, inAmount: amount, outAmount: '120000001', routePlan: [{}] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const why = () => document.querySelector('.detail .why').textContent
  const total = () => document.querySelector('.fig.sale dd').textContent.trim()
  await settle()
  document.querySelector('button.row').click()
  await settle()
  assert.match(why(), /Jupiter quoted 120\.000001 USDC \(about \$114\.00\)/)
  assert.match(why(), /counts \$100\.00 in the wallet total/)
  assert.equal(total(), '$100.00')
  assert.deepEqual(splitCells()[3], ['10 sales', '$49.85', '$90.64'])
  assert.equal(document.querySelector('.basis .tag').textContent, 'Estimated')
  const [languageSelect, currencySelect] = document.querySelectorAll('.settings select')
  currencySelect.value = 'eur'
  currencySelect.dispatchEvent(new window.Event('change'))
  for (const [code, { locale }] of Object.entries(languages)) {
    languageSelect.value = code
    languageSelect.dispatchEvent(new window.Event('change'))
    await settle()
    const eur = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' })
    const usdc = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(120.000001)
    assert.ok(why().includes(translate(code, 'quoteOutput', { usdc, amount: eur.format(91.2) })))
    assert.ok(why().includes(translate(code, 'quoteCap', { amount: eur.format(80) })))
    assert.equal(total(), eur.format(80))
  }
  languageSelect.value = 'en'
  languageSelect.dispatchEvent(new window.Event('change'))
  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  assert.equal(why(), translate('en', 'reasonSmaller'))
  assert.equal(total(), '€15.95')
  document.querySelector('input[type=radio][value="1"]').click()
  await settle()
  assert.match(why(), /120\.000001 USDC \(about €91\.20\)/)
  assert.equal(quoteCalls, 1)
})

test('token details label direct quotes, exchange estimates and older dollar-only quotes', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address)
  const base = { amount: 100, decimals: 0, rawAmount: '100', hasMarket: true, paperUsd: 100, reserveUsd: null }
  const mint = suffix => '1'.repeat(31) + suffix
  const tokens = [
    { ...base, mint: mint('2'), name: 'Direct', symbol: 'DIRECT', quote: { receivedUsd: 95, outAmount: '95000000' } },
    { ...base, mint: mint('3'), name: 'Older', symbol: 'OLDER', quote: { receivedUsd: 120 } },
    { ...base, mint: mint('4'), name: 'Zero', symbol: 'ZERO', quote: { receivedUsd: 0, outAmount: '0' }, globalVolume24hUsd: 4000 },
  ]
  globalThis.$fetch = async url => {
    if (url === '/api/wallet/' + address) return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 3, tokens }
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url.startsWith('/api/token/')) return { pools: [], poolsAvailable: true, safety: null }
    throw new Error('Unexpected request ' + url)
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  for (const row of document.querySelectorAll('button.row')) row.click()
  await settle()
  const detail = suffix => document.getElementById('detail-' + mint(suffix))
  const why = suffix => detail(suffix).querySelector('.why').textContent
  const tag = suffix => detail(suffix).querySelector('.basis .tag').textContent
  assert.match(why('2'), /95 USDC \(about \$95\.00\)/)
  assert.equal(tag('2'), 'Jupiter quote')
  assert.match(why('3'), /worth about \$120\.00/)
  assert.doesNotMatch(why('3'), /USDC/)
  assert.match(why('3'), /counts \$100\.00/)
  assert.equal(tag('3'), 'Estimated')
  assert.match(why('4'), /0 USDC \(about \$0\)/)
  assert.match(why('4'), /higher estimate of \$90\.64 uses trading on exchanges/)
  assert.equal(tag('4'), 'Estimated')
  assert.equal(document.querySelector('.fig.solana dd').textContent.trim(), '$195.00')
  assert.equal(document.querySelector('.fig.exchange dd').textContent.trim(), '$285.64')
  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  for (const suffix of ['2', '3', '4']) {
    assert.match(why(suffix), /Pool data is missing for this smaller sale\. Choose 100% to see the quote/)
    assert.equal(detail(suffix).querySelector('.basis'), null)
  }
  assert.equal(document.querySelector('.fig.sale, .fig.solana, .fig.exchange'), null)
  document.querySelector('input[type=radio][value="1"]').click()
  await settle()
  assert.equal(tag('2'), 'Jupiter quote')
  assert.equal(document.querySelector('.fig.solana dd').textContent.trim(), '$195.00')
})

test('the practice token shows its one-sale pool limit at every wallet size and in every language', async t => {
  setupDom(t, '?practice=1')
  const calls = []
  globalThis.$fetch = async url => { calls.push(url); throw new Error('Unexpected request') }
  const { languages, translate } = await import('../../utils/messages.js')
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const sampleRow = [...document.querySelectorAll('button.row')].find(row => row.querySelector('b').textContent === 'SAMPLE')
  sampleRow.click()
  await settle()
  const panel = () => document.getElementById(sampleRow.getAttribute('aria-controls')).querySelector('.pool-sale-limit')
  assert.equal(panel().querySelector('h3').textContent, 'How much could I sell for at least 90% of its listed value?')
  for (const [size, total] of [['0.25', '$19.94'], ['0.5', '$33.23'], ['0.75', '$42.73'], ['1', '$49.85']]) {
    document.querySelector('input[type=radio][value="' + size + '"]').click()
    await settle()
    assert.equal(panel().querySelector('strong').textContent, 'Up to 10.777777 SAMPLE in one sale.')
    assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), total)
  }
  document.querySelector('.nomarket button.row').click()
  await settle()
  const languageSelect = document.querySelector('.settings select')
  for (const [code, { locale }] of Object.entries(languages)) {
    languageSelect.value = code
    languageSelect.dispatchEvent(new window.Event('change'))
    await settle()
    const amount = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(10.777777)
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
    assert.equal(panel().querySelector('strong').textContent, translate(code, 'poolLimitPart', { amount, symbol: 'SAMPLE' }))
    assert.equal(panel().querySelector('.hint').textContent, translate(code, 'poolLimitBasis', { fee: percent.format(0.003) }))
    assert.equal(document.querySelector('.nomarket .pool-sale-limit strong').textContent,
      translate(code, 'poolLimitMissing', { symbol: 'UNPRICED' }))
  }
  assert.deepEqual(calls, [])
})

test('a refreshed wallet updates its pool limit even when its full-size quote stays the same', async t => {
  const address = '1'.repeat(32)
  const mint = '1'.repeat(31) + '2'
  setupDom(t, '?w=' + address)
  let reserveUsd = null
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/token/' + mint) return { poolsAvailable: true, pools: [], safety: null }
    assert.equal(url, '/api/wallet/' + address)
    const token = { mint, name: 'Example', symbol: 'WHOLE', decimals: 0, amount: 100, rawAmount: '100',
      priceUsd: 1, paperUsd: 100, reserveUsd, hasMarket: true, quote: { receivedUsd: 100 } }
    return { address, fetchedAt: '2026-01-01T00:00:00Z', holdingsCount: 1, tokens: [token] }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  for (const [reserve, answer] of [
    [null, 'To work this out for WHOLE, we need its price, pool value and exact balance.'],
    [0, 'Even the smallest unit of WHOLE falls below the target.'],
    [200, 'Up to 10 WHOLE in one sale.'],
    [2000, 'All 100 WHOLE in this wallet.'],
  ]) {
    if (reserve !== null) {
      reserveUsd = reserve
      const refresh = [...document.querySelectorAll('button')].find(button => button.textContent === 'Refresh')
      refresh.click()
      await settle()
    }
    document.getElementById('token-' + mint).click()
    await settle()
    assert.equal(document.querySelector('.pool-sale-limit strong').textContent, answer)
    assert.equal(document.querySelector('.basis .tag').textContent, 'Jupiter quote')
    assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$100.00')
  }
})

test('one available price request puts all 30 holdings in the displayed estimate', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address)
  const holdings = [...'123456789ABCDEFGHJKLMNPQRSTUVW'].map(char => ({
    mint: 'F' + '1'.repeat(42) + char, amount: 10, rawAmount: '100', decimals: 1,
  }))
  globalThis.defineEventHandler = handler => handler
  globalThis.getRouterParam = (event, key) => event[key]
  globalThis.createError = options => Object.assign(new Error(options.statusMessage), options)
  globalThis.useRuntimeConfig = () => ({ coingeckoRequestsPerMinute: 1 })
  globalThis.getHoldings = async () => ({ holdings, partial: false })
  const cg = await import('../../server/utils/cg.ts?wallet-price-priority')
  Object.assign(globalThis, { cgTokensMulti: cg.cgTokensMulti, cgSource: cg.cgSource })
  const { default: wallet } = await import('../../server/api/wallet/[address].get.ts')
  const priceCalls = []
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/wallet/' + address) return wallet({ address })
    const mints = new URL(url).pathname.split('/tokens/multi/')[1].split(',')
    priceCalls.push(mints)
    return { data: mints.map(address => ({ attributes: {
      address, price_usd: '1', total_reserve_in_usd: '200',
    } })) }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  assert.match(document.querySelector('.gap').textContent, /Tokens included: 30 of 30 checked/)
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$271.91')
  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  assert.equal(document.querySelector('.fig.listed dd').textContent.trim(), '$75.00')
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$72.95')
  assert.deepEqual(priceCalls, [holdings.map(h => h.mint)])
})

const comparisonAddress = '1'.repeat(32)
function comparisonSnapshot(minute, tokens, extra = {}) {
  return { address: comparisonAddress, fetchedAt: '2026-01-01T10:0' + minute + ':00Z',
    holdingsCount: tokens.length, tokens, ...extra }
}

async function openRateRetryWallet(t, firstRates, savedCurrency) {
  setupDom(t, '?w=' + comparisonAddress + '&sell=25')
  if (savedCurrency) localStorage.setItem('exitcheck:currency', savedCurrency)
  const retries = []
  const walletCalls = []
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return firstRates()
    if (url === '/api/rates?retry=1') {
      const pending = Promise.withResolvers()
      retries.push(pending)
      return pending.promise
    }
    walletCalls.push(url)
    if (url === '/api/token/' + quoteMint) return { poolsAvailable: true, pools: [], safety: {} }
    assert.equal(url, '/api/wallet/' + comparisonAddress)
    return comparisonSnapshot(1, [quoteToken])
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  const currency = document.querySelector('option[value=usd]').closest('select')
  const retry = () => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Retry exchange rates')
  const select = code => {
    currency.value = code
    currency.dispatchEvent(new window.Event('change', { bubbles: true }))
  }
  return { currency, retry, select, retries, walletCalls, settle, total: () => document.querySelector('.fig.sale dd').textContent.trim() }
}

test('a reader can recover a saved currency after a failed rate lookup without closing the token', async t => {
  const { CURRENCIES } = await import('../../utils/display.js')
  const f = await openRateRetryWallet(t, () => { throw new Error('Rates unavailable') }, 'krw')
  assert.equal(f.total(), '$19.94')
  const checkedAt = document.querySelector('footer span').textContent
  assert.ok(f.currency.querySelector('[value=krw]').disabled)
  document.querySelector('.row').click()
  await f.settle()
  const retry = f.retry()
  assert.ok(retry, 'the failed rate message needs a retry button')
  retry.focus()
  retry.click()
  retry.click()
  await f.settle()
  assert.equal(retry.getAttribute('aria-disabled'), 'true')
  assert.equal(document.querySelector('#currency-rate-status').textContent, 'Checking exchange rates…')
  assert.equal(f.retries.length, 1)
  assert.equal(f.total(), '$19.94')
  f.retries[0].resolve({ rates: Object.fromEntries(CURRENCIES.map(code => [code, code === 'krw' ? 1000 : 1])) })
  await f.settle()
  assert.equal(f.currency.value, 'krw')
  assert.equal(f.total(), '₩19,940')
  assert.equal(document.activeElement, f.currency)
  assert.equal(f.retry(), undefined)
  assert.equal(document.querySelector('.row').getAttribute('aria-expanded'), 'true')
  assert.ok(document.querySelector('input[value="0.25"]').checked)
  assert.equal(document.querySelector('footer span').textContent, checkedAt)
  assert.deepEqual(f.walletCalls, ['/api/wallet/' + comparisonAddress, '/api/token/' + quoteMint])
})

test('a failed rate retry keeps euros usable and a later partial reply enables won', async t => {
  const f = await openRateRetryWallet(t, () => ({ rates: { usd: 1, eur: 0.8 } }), 'krw')
  f.select('eur')
  await f.settle()
  assert.equal(f.total(), '€15.95')
  f.retry().click()
  f.retries[0].reject(new Error('Busy'))
  await f.settle()
  assert.equal(f.total(), '€15.95')
  assert.match(document.querySelector('#currency-rate-status').textContent, /could not update the rates/)
  assert.equal(f.currency.querySelector('[value=eur]').disabled, false)
  assert.ok(f.currency.querySelector('[value=krw]').disabled)
  f.retry().click()
  f.select('usd')
  await f.settle()
  f.retries[1].resolve({ rates: { usd: 1, krw: 1000 } })
  await f.settle()
  assert.equal(f.total(), '$19.94')
  assert.equal(localStorage.getItem('exitcheck:currency'), 'usd')
  assert.ok(f.retry())
  f.select('krw')
  await f.settle()
  assert.equal(f.total(), '₩19,940')
  f.select('eur')
  await f.settle()
  assert.equal(f.total(), '€15.95')
  assert.deepEqual(f.walletCalls, ['/api/wallet/' + comparisonAddress])
})

test('the Korean rate retry button recovers won through the rate handler when a request slot opens', async t => {
  const { CURRENCIES } = await import('../../utils/display.js')
  const { translate } = await import('../../utils/messages.js')
  setupDom(t, '?w=' + comparisonAddress + '&sell=25')
  localStorage.setItem('exitcheck:language', 'ko')
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) })
  globalThis.getQuery = event => event
  globalThis.defineEventHandler = handler => handler
  globalThis.createError = options => Object.assign(new Error(options.statusMessage), options)
  globalThis.useRuntimeConfig = () => ({ coingeckoRequestsPerMinute: 1 })
  const cg = await import('../../server/utils/cg.ts?screen-rate-retry')
  Object.assign(globalThis, { cgCore: cg.cgCore, cgSource: cg.cgSource })
  const { default: readRates } = await import('../../server/api/rates.get.ts')
  const marketReads = []
  const walletReads = []
  globalThis.$fetch = async url => {
    if (url.startsWith('/api/rates')) {
      try { return await readRates(Object.fromEntries(new URL(url, location.href).searchParams)) }
      catch (error) {
        // The browser receives the handler's error data inside the HTTP response body.
        throw Object.assign(new Error(error.message), { response: { status: error.statusCode }, data: { data: error.data } })
      }
    }
    if (url === '/api/wallet/' + comparisonAddress) {
      walletReads.push(url)
      return comparisonSnapshot(1, [quoteToken])
    }
    assert.ok(new URL(url).pathname.endsWith('/simple/price'))
    marketReads.push(Date.now())
    const prices = marketReads.length === 1 ? { usd: 0.8, eur: 0.64 }
      : Object.fromEntries(CURRENCIES.map(code => [code, code === 'krw' ? 800 : 0.8]))
    return { 'usd-coin': prices }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  await settle()
  const status = () => document.querySelector('#currency-rate-status').textContent
  const retry = document.querySelector('button[aria-describedby="currency-rate-status"]')
  const currency = document.querySelector('option[value=krw]').closest('select')
  const total = () => document.querySelector('.fig.sale dd').textContent.trim()
  assert.equal(retry.textContent, translate('ko', 'retryRates'))
  assert.equal(total(), 'US$19.94')
  assert.ok(currency.querySelector('[value=krw]').disabled)
  t.mock.timers.tick(59999)
  retry.click()
  await settle()
  const retryTime = new Date(marketReads[0] + 60000).toLocaleString('ko-KR', { timeZoneName: 'shortOffset' })
  assert.ok(status().includes(translate('ko', 'ratesRetryFailed')))
  assert.ok(status().includes(translate('ko', 'marketRetry', { refresh: retry.textContent, time: retryTime })))
  assert.equal(marketReads.length, 1)
  t.mock.timers.tick(1)
  retry.click()
  await settle()
  assert.equal(status(), translate('ko', 'ratesReady'))
  assert.equal(currency.querySelector('[value=krw]').disabled, false)
  currency.value = 'krw'
  currency.dispatchEvent(new window.Event('change'))
  await settle()
  assert.equal(total(), '₩19,940')
  assert.deepEqual(walletReads, ['/api/wallet/' + comparisonAddress])
  assert.equal(marketReads.length, 2)
  assert.equal(marketReads[1] - marketReads[0], 60000)
})

async function openComparisonWallet(t, replies) {
  setupDom(t, '?w=' + comparisonAddress)
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1, eur: 0.8 } }
    assert.equal(url, '/api/wallet/' + comparisonAddress)
    assert.ok(replies.length, 'unexpected extra wallet request')
    return replies.shift()
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const panel = () => document.querySelector('.check-comparison')
  const button = label => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label)
  await settle()
  assert.equal(panel(), null)
  return { panel, button, settle, amounts: () => [...panel().querySelectorAll('dd')].map(el => el.textContent) }
}

test('the refresh comparison follows the selected size, currency and language with a missing price', async t => {
  const other = { ...quoteToken, mint: '1'.repeat(31) + '3' }
  const previous = comparisonSnapshot(1, [quoteToken, other])
  const latest = comparisonSnapshot(2, [
    { ...other, hasMarket: false, priceUsd: null, paperUsd: null, priceRequestFailed: true },
    { ...quoteToken, rawAmount: '200000000', amount: 200, paperUsd: 200 },
  ], { partial: true })
  const refreshing = Promise.withResolvers()
  const replies = [previous, refreshing.promise]
  const { panel, button, settle, amounts } = await openComparisonWallet(t, replies)
  button('Refresh').click()
  document.querySelector('input[type=radio][value="0.25"]').click()
  await settle()
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$39.88')
  assert.equal(panel(), null)
  refreshing.resolve(latest)
  await settle()
  assert.equal(document.querySelector('.fig.sale dd').textContent.trim(), '$33.23')
  assert.equal(panel().querySelector('h2').textContent, 'How did the 25% sale estimate change?')
  assert.deepEqual(amounts(), ['$19.94', '$33.23', '+$13.29'])
  assert.deepEqual([...panel().querySelectorAll('time')].map(el => el.dateTime), [previous.fetchedAt, latest.fetchedAt])
  assert.match(panel().textContent, /in both checks · 1/)
  assert.match(panel().textContent, /only in the previous check · 1. Only in the latest check · 0/)
  document.querySelector('input[type=radio][value="1"]').click()
  await settle()
  assert.deepEqual(amounts(), ['$49.85', '$66.47', '+$16.62'])
  const [language, currency] = document.querySelectorAll('.settings select')
  currency.value = 'eur'
  currency.dispatchEvent(new window.Event('change'))
  await settle()
  assert.deepEqual(amounts(), ['€39.88', '€53.17', '+€13.29'])
  language.value = 'ko'
  language.dispatchEvent(new window.Event('change'))
  const search = document.querySelector('#token-search')
  search.value = 'no such symbol'
  search.dispatchEvent(new window.Event('input'))
  await settle()
  assert.match(panel().querySelector('h2').textContent, /100% 판매 예상액/)
  assert.equal(document.querySelectorAll('.row').length, 0)
  assert.deepEqual(amounts(), ['€39.88', '€53.17', '+€13.29'])
  assert.deepEqual(replies, [])
})

test('unmatched sales show no change amount and the next comparison uses the latest successful check', async t => {
  const other = { ...quoteToken, mint: '1'.repeat(31) + '3' }
  const prior = comparisonSnapshot(1, [quoteToken])
  const partial = comparisonSnapshot(2, [other], { balancesPartial: true })
  const latest = comparisonSnapshot(3, [{ ...other, reserveUsd: 0 }])
  const { panel, button, settle, amounts } = await openComparisonWallet(t, [prior, partial, latest, prior])
  button('Refresh').click()
  await settle()
  assert.match(panel().textContent, /no token had an estimate in both checks/)
  assert.match(panel().textContent, /previous check · 1. Only in the latest check · 1/)
  assert.deepEqual(amounts(), [])
  button('Refresh').click()
  await settle()
  assert.deepEqual(amounts(), ['$49.85', '$0', '−$49.85'])
  assert.match(panel().textContent, /A balance check was incomplete/)
  assert.deepEqual([...panel().querySelectorAll('time')].map(el => el.dateTime), [partial.fetchedAt, latest.fetchedAt])
  button('Check another wallet').click()
  await settle()
  button('Try a practice wallet').click()
  await settle()
  assert.equal(panel(), null)
  button('Check another wallet').click()
  await settle()
  await submitWalletText(comparisonAddress)
  assert.ok(document.querySelector('.result'))
  assert.equal(panel(), null)
})

test('the Refresh button recovers the missing price at the local time shown under Limited data', async t => {
  const address = '1'.repeat(32)
  setupDom(t, '?w=' + address + '&sell=25')
  const start = Date.parse('2026-01-01T10:00:00Z')
  t.mock.timers.enable({ apis: ['Date'], now: start })
  const [first, second] = ['2', '3'].map(end => '1'.repeat(31) + end)
  const holding = mint => ({ mint, amount: 100, rawAmount: '100', decimals: 0 })
  const holdings = [holding(first)]
  const cg = await import('../../server/utils/cg.ts?market-retry-page')
  Object.assign(globalThis, {
    defineEventHandler: handler => handler, getRouterParam: (event, key) => event[key],
    createError: options => Object.assign(new Error(options.statusMessage), options),
    useRuntimeConfig: () => ({ coingeckoRequestsPerMinute: 1 }),
    getHoldings: async () => ({ holdings, partial: false }),
    cgTokensMulti: cg.cgTokensMulti, cgSource: cg.cgSource,
  })
  const { default: wallet } = await import('../../server/api/wallet/[address].get.ts')
  const priceCalls = []
  globalThis.$fetch = async url => {
    if (url === '/api/rates') return { rates: { usd: 1 } }
    if (url === '/api/wallet/' + address) return wallet({ address })
    const mints = new URL(url).pathname.split('/tokens/multi/')[1].split(',')
    priceCalls.push(mints)
    return { data: mints.filter(mint => mint === first || mint === second).map(address => ({ attributes: {
      address, price_usd: '1', total_reserve_in_usd: '200',
    } })) }
  }
  const app = await mountPage()
  t.after(() => app.unmount())
  const { translate, languages } = await import('../../utils/messages.js')
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const estimate = () => document.querySelector('.fig.sale dd').textContent.trim()
  const warning = () => document.querySelector('.result .coverage')?.textContent ?? ''
  const koreanUsd = new Intl.NumberFormat('ko-KR', { style: 'currency', currency: 'USD' })
  async function refresh(language) {
    const label = translate(language, 'refresh')
    const button = [...document.querySelectorAll('button')].find(button => button.textContent === label)
    button.click()
    await settle()
  }
  await settle()
  assert.equal(estimate(), '$19.94')
  t.mock.timers.tick(40000)
  holdings.push(holding(second))
  await refresh('en')
  assert.match(warning(), /Price requests failed for 1 of 2/)
  const language = document.querySelector('.settings select')
  for (const code of ['en', 'ko']) {
    language.value = code
    language.dispatchEvent(new window.Event('change'))
    await settle()
    const time = new Date(start + 60000).toLocaleString(languages[code].locale, { timeZoneName: 'shortOffset' })
    assert.ok(warning().includes(translate(code, 'marketRetry', { time, refresh: translate(code, 'refresh') })))
  }
  t.mock.timers.tick(19999)
  await refresh('ko')
  assert.equal(estimate(), koreanUsd.format(19.94))
  assert.equal(priceCalls.length, 1)
  t.mock.timers.tick(1)
  await refresh('ko')
  assert.equal(warning(), '')
  assert.equal(estimate(), koreanUsd.format(39.88))
  assert.equal(document.querySelector('input[type=radio]:checked').value, '0.25')
  assert.equal(priceCalls.length, 2)
  assert.deepEqual(priceCalls[1], [second])
})

test('practice CSV downloads both tokens from a filtered page without a request', async t => {
  setupDom(t, '?practice=1')
  const calls = []
  globalThis.$fetch = async url => { calls.push(url); throw new Error('Unexpected request') }
  const app = await mountPage()
  t.after(() => app.unmount())
  const settle = () => new Promise(resolve => setImmediate(resolve))
  document.querySelector('input[type=radio][value="0.25"]').click()
  const search = document.querySelector('#token-search')
  search.value = 'unpriced'
  search.dispatchEvent(new window.Event('input'))
  await settle()
  assert.equal(document.querySelectorAll('.row').length, 1)
  const save = [...document.querySelectorAll('.actions button')].find(b => b.textContent === 'Save token CSV (USD)')
  // A browser without object URLs should give feedback and leave the result usable.
  save.click()
  await settle()
  assert.match(document.querySelector('.result [role=status]').textContent, /CSV could not be saved/)
  const downloads = captureCsvDownloads()
  save.click()
  await settle()
  assert.equal(downloads.length, 1)
  const [{ blob, name }] = downloads
  assert.equal(name, 'ExitCheck-practice-25pct-USD.csv')
  assert.equal(blob.type, 'text/csv;charset=utf-8')
  const bytes = Buffer.from(await blob.arrayBuffer())
  assert.deepEqual(bytes, readFileSync(join(__dirname, '../../docs/practice-25pct-usd.csv')))
  assert.equal(bytes.subarray(0, 3).toString('hex'), 'efbbbf')
  const lines = bytes.subarray(3).toString('utf8').trimEnd().split('\r\n')
  assert.equal(lines.length, 3)
  assert.match(lines[1], /^SAMPLE,[0-9]+,25,Solana pool model,25,19\.94,19\.94,,,25,Practice wallet,,/)
  assert.match(lines[2], /^UNPRICED,[0-9]+,2,,,,,,"This example has no price/)
  assert.equal(document.querySelector('.fig.sale dd').textContent, '$19.94')
  assert.equal(document.querySelector('#token-search').value, 'unpriced')
  assert.match(document.querySelector('.result [role=status]').textContent, /CSV download started/)
  assert.equal(document.querySelector('a[download]'), null)
  assert.deepEqual(calls, [])
})

test('live CSV keeps USD through currency changes and uses the last successful wallet after refresh', async t => {
  const first = comparisonSnapshot(1, [quoteToken])
  const latest = comparisonSnapshot(2, [{ ...quoteToken, rawAmount: '200000000', amount: 200, paperUsd: 200 }])
  const replies = [first, null, latest, comparisonSnapshot(3, [])]
  const { button, settle } = await openComparisonWallet(t, replies)
  const downloads = captureCsvDownloads()
  document.querySelector('input[type=radio][value="0.25"]').click()
  const currency = document.querySelectorAll('.settings select')[1]
  currency.value = 'eur'
  currency.dispatchEvent(new window.Event('change'))
  await settle()
  assert.equal(document.querySelector('.fig.sale dd').textContent, '€15.95')
  const save = () => button('Save token CSV (USD)').click()
  save()
  button('Refresh').click()
  await settle()
  save()
  const before = await downloads[0].blob.text()
  assert.match(before, /,25,19\.94,19\.94,,,25,1111…1111,2026-01-01T10:01:00.000Z,/)
  assert.equal(await downloads[1].blob.text(), before)
  button('Refresh').click()
  await settle()
  save()
  assert.equal(downloads[2].name, 'ExitCheck-wallet-25pct-USD.csv')
  const row = (await downloads[2].blob.text()).trimEnd().split('\r\n')[1].split(',')
  assert.equal(row[2], '50')
  assert.equal(Number(row[6]).toFixed(2), '33.23')
  assert.equal(row[11], '2026-01-01T10:02:00.000Z')
  button('Refresh').click()
  await settle()
  assert.equal(button('Save token CSV (USD)'), undefined)
  assert.deepEqual(replies, [])
})
