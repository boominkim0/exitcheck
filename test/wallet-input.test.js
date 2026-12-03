import test from 'node:test'
import assert from 'node:assert/strict'
import { parseWalletInput } from '../utils/wallet-input.js'

const address = '6QJzieMYfp7yr3EdrePaQoG3Ghxs2wM98xSLRu8Xh56U'
const explorer = 'https://explorer.solana.com/address/'
const solscan = 'https://solscan.io/account/'

test('a public address still works by itself and keeps its exact case', () => {
  for (const input of [address, '  ' + address + '\n', '1'.repeat(32)]) {
    assert.deepEqual(parseWalletInput(input), { address: input.trim() })
  }
  for (const input of [null, '', '1'.repeat(31), '1'.repeat(33), '6QJz…h56U']) {
    assert.deepEqual(parseWalletInput(input), { error: 'addressError' })
  }
})

test('both account page formats yield only the public address', () => {
  assert.deepEqual(parseWalletInput('https://SOLSCAN.IO/account/' + address), { address })
  for (const prefix of [explorer, solscan]) {
    for (const end of ['', '/', '#balances', '?cluster=mainnet', '/?cluster=mainnet-beta#balances']) {
      const input = '  ' + prefix + address + end + '\n'
      assert.deepEqual(parseWalletInput(input), { address }, input)
    }
    assert.deepEqual(parseWalletInput(prefix + '1'.repeat(32)), { address: '1'.repeat(32) })
  }
})

test('test networks and unclear cluster settings ask the user for a mainnet link', () => {
  for (const prefix of [explorer, solscan]) {
    for (const query of ['cluster=devnet', 'cluster=testnet', 'cluster=custom&customUrl=example',
      'cluster=', 'cluster=mainnet-beta&cluster=devnet', 'cluster=devnet&cluster=mainnet',
      '%63luster=devnet']) {
      assert.deepEqual(parseWalletInput(prefix + address + '?' + query), { error: 'explorerNetworkError' }, query)
    }
  }
})

test('only a supported account page with a complete Solana address can start a lookup', () => {
  for (const input of [
    'https://solscan.io/token/' + address, 'https://explorer.solana.com/tx/' + address,
    'https://solscan.io/address/' + address, 'https://explorer.solana.com/account/' + address,
    'https://example.com/account/' + address, 'https://explorer.solana.com.example/address/' + address,
    'https://solscan.io@example.com/account/' + address, 'http://solscan.io/account/' + address,
    'https://user@solscan.io/account/' + address, 'https://solscan.io:8080/account/' + address,
    solscan + address.slice(0, 4) + '\n' + address.slice(4), solscan + address + ' extra text',
    'https://', 'https://[broken',
    explorer, solscan + '6QJz…h56U', explorer + 'z'.repeat(44), explorer + '0'.repeat(32),
    solscan + address + '/another', explorer + address + '?network=devnet',
    explorer + address + '?cluster=mainnet-beta&customUrl=example',
    'https://example.com/?wallet=' + address,
  ]) {
    assert.deepEqual(parseWalletInput(input), { error: 'explorerLinkError' }, input)
  }
})
