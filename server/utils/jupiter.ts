// Live sell quote from the Jupiter aggregator (keyless). Used only to verify
// the biggest holdings; everything still works if this call fails.
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

export async function jupiterSellQuote(mint: string, uiAmount: number, decimals: number) {
  if (mint === USDC) return null
  try {
    const raw = BigInt(Math.floor(uiAmount * 10 ** Math.min(decimals, 6))) * BigInt(10 ** Math.max(0, decimals - 6))
    if (raw <= 0n) return null
    const q: any = await $fetch('https://lite-api.jup.ag/swap/v1/quote', {
      query: { inputMint: mint, outputMint: USDC, amount: raw.toString(), slippageBps: 5000, restrictIntermediateTokens: true },
      timeout: 8000,
    })
    const out = Number(q?.outAmount) / 1e6
    if (!(out >= 0)) return null
    return { receivedUsdc: out, hops: (q.routePlan || []).length }
  } catch {
    return null
  }
}
