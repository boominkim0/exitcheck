import { readWalletBalances } from '../lib/balances.js'
import { isValidSolanaAddress } from '../../utils/exitmath.js'
import { isU64Amount } from '../../utils/jupiter-quote.js'

async function rpc(method: string, params: any[]) {
  const url = useRuntimeConfig().solanaRpcUrl || process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com'
  for (let attempt = 0; ; attempt++) {
    try {
      let body = await $fetch<string>(url, { method: 'POST', responseType: 'text', retry: 0,
        body: { jsonrpc: '2.0', id: 1, method, params }, timeout: 10000 })
      // The account header contains an unquoted u64. Preserve it before JSON rounds it.
      if (method === 'getAccountInfo') body = body.replace(/("lamports"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"')
      const res = JSON.parse(body)
      if (res.error) {
        const code = res.error.code
        const status = code === 429 ? 429 : code === -32005 || code === -32603 ? 503 : 400
        throw Object.assign(new Error('Solana request failed'), { status })
      }
      const value = res.result?.value
      if (method === 'getAccountInfo') {
        // An explicit null means that this address has no native account.
        if (value === null || (isValidSolanaAddress(value?.owner) && isU64Amount(value?.lamports))) return value
        throw new Error('Missing account header')
      }
      if (!Array.isArray(value)) throw new Error('Missing balance data')
      return value
    } catch (e: any) {
      const status = e.response?.status ?? e.status
      if (attempt || (status && status < 500)) throw new Error('Wallet data is unavailable')
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
}

export async function getHoldings(owner: string) {
  const balances = await readWalletBalances(owner, rpc)
  if (!balances) {
    throw createError({ statusCode: 502, statusMessage: 'Solana could not read this wallet. Try again later.' })
  }
  return balances
}
