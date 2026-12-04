import { isDeepStrictEqual } from 'node:util'
import { USDC_MINT } from '../utils/jupiter-quote.js'

export const owner = '11111111111111111111111111111119'
export const sampleMint = '11111111111111111111111111111112'
export const rpcUrl = 'https://rpc.invalid'

// These are made-up replies at the transport boundary. The wallet handler still
// parses RPC data, matches market rows by mint and coin ID, and checks the quote.
export function makeReplies(sample, noRoute) {
  const rpc = (method, params, value, note) => ({
    url: rpcUrl, method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params },
    reply: JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value } }), note,
  })
  const spl = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
  const extensions = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
  const tokenAccounts = (programId, rows, name) => rpc('getTokenAccountsByOwner',
    [owner, { programId }, { encoding: 'jsonParsed' }], rows, `Solana | ${name} returned ${rows.length} token accounts.`)
  const usdc = { address: USDC_MINT, price_usd: '0.98' }
  const prices = [...sample.marketAttributes, usdc]
  const mints = prices.map(row => row.address).sort().join(',')
  const query = { inputMint: sampleMint, outputMint: USDC_MINT, amount: '100000000', restrictIntermediateTokens: true }
  const pending = [
    rpc('getAccountInfo', [owner, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }],
      { owner: '1'.repeat(32), lamports: 0 }, 'Solana | Read the native SOL balance.'),
    tokenAccounts(spl, sample.tokenAccounts, 'The standard token program'),
    tokenAccounts(extensions, [], 'Token-2022'),
    { url: 'https://api.geckoterminal.com/api/v2/networks/solana/tokens/multi/' + mints,
      reply: { data: prices.map(attributes => ({ attributes })) },
      note: `CoinGecko | Read token prices and pool values. One USDC is worth $${usdc.price_usd} in this example.` },
    { url: 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&per_page=250&ids=practice-sample',
      reply: sample.globalMarkets, note: 'CoinGecko | Read global trading volume for SAMPLE.' },
    { url: 'https://lite-api.jup.ag/swap/v1/quote', query,
      reply: noRoute ? { routePlan: [] } : {
        inputMint: sampleMint, outputMint: USDC_MINT, inAmount: '100000000', outAmount: '80500001', routePlan: [{}],
      },
      note: `Jupiter | Asked for a USDC quote for ${query.amount} base units of SAMPLE.` },
  ]
  const served = []
  let unexpected = false
  return {
    async fetch(url, { method = 'GET', body, query } = {}) {
      const index = pending.findIndex(item => item.url === url && (item.method ?? 'GET') === method &&
        isDeepStrictEqual(item.body, body) && isDeepStrictEqual(item.query, query))
      if (index < 0) {
        unexpected = true
        throw new Error('No local reply matches this request.')
      }
      const [item] = pending.splice(index, 1)
      served.push(item.note)
      return item.reply
    },
    // Upstream adapters can catch an error and return partial data. Detect a
    // changed request even if the wallet handler would normally recover from it.
    finish() {
      if (unexpected) throw new Error('A wallet request did not match any local reply. Check demo/replay-replies.js.')
      if (pending.length) throw new Error(`The wallet check left ${pending.length} local replies unused. Check demo/replay-replies.js.`)
      return served
    },
  }
}
