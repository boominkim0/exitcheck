// Minimal Solana JSON-RPC helpers (no SDK needed for read-only calls).
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const WSOL_MINT = 'So11111111111111111111111111111111111111112'

async function rpc(method: string, params: any[]) {
  const url = useRuntimeConfig().solanaRpcUrl
  let lastErr: any
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res: any = await $fetch(url, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params }, timeout: 20000 })
      if (res.error) throw new Error(res.error.message)
      return res.result
    } catch (e) {
      lastErr = e
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)))
    }
  }
  throw createError({ statusCode: 502, statusMessage: 'Solana RPC request failed', data: { message: String(lastErr?.message || lastErr) } })
}

export type Holding = { mint: string; amount: number; decimals: number; native?: boolean }

// SOL balance + every fungible token the wallet holds (both token programs).
export async function getHoldings(owner: string): Promise<Holding[]> {
  const [lamports, legacy, t22] = await Promise.all([
    rpc('getBalance', [owner]),
    rpc('getTokenAccountsByOwner', [owner, { programId: TOKEN_PROGRAM }, { encoding: 'jsonParsed' }]),
    rpc('getTokenAccountsByOwner', [owner, { programId: TOKEN_2022_PROGRAM }, { encoding: 'jsonParsed' }]).catch(() => ({ value: [] })),
  ])
  const byMint = new Map<string, Holding>()
  for (const acc of [...(legacy?.value || []), ...(t22?.value || [])]) {
    const info = acc?.account?.data?.parsed?.info
    const ta = info?.tokenAmount
    if (!info?.mint || !ta) continue
    const amount = Number(ta.uiAmountString ?? ta.uiAmount ?? 0)
    if (!(amount > 0)) continue
    if (ta.decimals === 0 && amount <= 1) continue // almost certainly an NFT
    const prev = byMint.get(info.mint)
    if (prev) prev.amount += amount
    else byMint.set(info.mint, { mint: info.mint, amount, decimals: ta.decimals })
  }
  const out = [...byMint.values()]
  const sol = (lamports?.value ?? 0) / 1e9
  if (sol > 0) out.unshift({ mint: WSOL_MINT, amount: sol, decimals: 9, native: true })
  return out
}
