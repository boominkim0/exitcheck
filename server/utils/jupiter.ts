import { canRequestUsdcQuote, isU64Amount, USDC_MINT } from '../../utils/jupiter-quote.js'

export async function jupiterSellQuote(mint: string, rawAmount: string) {
  if (!canRequestUsdcQuote(mint, rawAmount)) return null
  try {
    const q: any = await $fetch('https://lite-api.jup.ag/swap/v1/quote', {
      query: { inputMint: mint, outputMint: USDC_MINT, amount: rawAmount, restrictIntermediateTokens: true },
      timeout: 6000, retry: 0, cache: 'no-store',
    })
    if (q?.inputMint !== mint || q.outputMint !== USDC_MINT || q.inAmount !== rawAmount ||
        !isU64Amount(q.outAmount) ||
        !Array.isArray(q.routePlan) || !q.routePlan.length) return null
    return { outAmount: q.outAmount, receivedUsdc: Number(q.outAmount) / 1e6, hops: q.routePlan.length }
  } catch { return null }
}
