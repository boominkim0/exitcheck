import assert from 'node:assert/strict'
import test from 'node:test'
import { practiceSearch, stopWalletHistory, updateWalletHistory, walletPageFromSearch, walletSearch } from '../utils/wallet-link.js'

const address = '1'.repeat(32)
const other = '1'.repeat(31) + '2'

// Record which native history operation the page asks for, including its path.
function browserAt(search) {
  const location = new URL('/check/' + search, 'https://example.test')
  const writes = []
  const history = {
    state: { saved: true },
    pushState(state, _, path) { write('push', state, path) },
    replaceState(state, _, path) { write('replace', state, path) },
  }
  function write(method, state, path) {
    writes.push([method, path])
    location.href = new URL(path, location).href
    history.state = state
  }
  return { location, history, writes }
}

test('a history entry opens the same wallet or practice size as a copied link', () => {
  for (const portion of [0.25, 0.5, 0.75, 1]) {
    assert.deepEqual(walletPageFromSearch(practiceSearch(portion)), { view: 'practice', portion })
    const search = walletSearch(address, portion) + '&practice=1'
    assert.deepEqual(walletPageFromSearch(search), { view: 'wallet', address, portion })
  }
  for (const search of ['', '?practice=0', '?sell=25', '?w=&practice=1']) {
    assert.deepEqual(walletPageFromSearch(search), { view: 'home' })
  }
  assert.deepEqual(walletPageFromSearch('?w=invalid'), { view: 'wallet', address: 'invalid', portion: 1 })
})

test('each new screen gets one visit and the sale size belongs to that visit', () => {
  const browser = browserAt('')
  for (const search of [
    practiceSearch(1), practiceSearch(0.5), practiceSearch(0.25), practiceSearch(0.25),
    '', walletSearch(address, 1), walletSearch(address, 0.75), walletSearch(other, 0.75),
    walletSearch(other, 0.75), '',
  ]) updateWalletHistory(browser, search)
  assert.deepEqual(browser.writes, [
    ['push', '/check/?practice=1'], ['replace', '/check/?practice=1&sell=50'],
    ['replace', '/check/?practice=1&sell=25'], ['push', '/check/'],
    ['push', '/check/?w=' + address], ['replace', '/check/?w=' + address + '&sell=75'],
    ['push', '/check/?w=' + other + '&sell=75'], ['push', '/check/'],
  ])
})

test('opening a legacy link normalizes the current entry and never invents a previous page', () => {
  for (const [raw, expected] of [
    ['?w=%20' + address + '%20&sell=100', walletSearch(address, 1)],
    ['?w=' + address + '&practice=1&sell=25', walletSearch(address, 0.25)],
    ['?practice=1&sell=25&sell=50', practiceSearch(1)],
  ]) {
    const browser = browserAt(raw)
    const initialState = browser.history.state
    updateWalletHistory(browser, expected)
    updateWalletHistory(browser, expected)
    assert.deepEqual(browser.writes, [['replace', '/check/' + expected]])
    assert.equal(browser.history.state, initialState)
  }
})

test('repeated stops keep one return to the original form while a direct link keeps its own form', () => {
  const browser = browserAt('')
  const shared = walletSearch(address, 0.25)
  for (let i = 0; i < 3; i++) {
    updateWalletHistory(browser, shared)
    stopWalletHistory(browser)
    assert.equal(browser.location.search, '')
  }
  updateWalletHistory(browser, practiceSearch(1))
  assert.equal(browser.writes.filter(([method]) => method === 'push').length, 1)
  assert.equal(browser.location.search, practiceSearch(1))

  const direct = browserAt(shared)
  stopWalletHistory(direct)
  updateWalletHistory(direct, walletSearch(other, 1))
  assert.deepEqual(direct.writes, [['replace', '/check/'], ['push', '/check/?w=' + other]])
})
