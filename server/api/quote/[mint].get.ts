import { canRequestUsdcQuote } from '../../../utils/jupiter-quote.js'

export default defineEventHandler(async event => {
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const mint = getRouterParam(event, 'mint') || ''
  const amount = getQuery(event).amount
  if (typeof amount !== 'string' || !canRequestUsdcQuote(mint, amount)) {
    throw createError({ statusCode: 400, statusMessage: 'Choose a token and a valid amount to quote in USDC.' })
  }
  const quote = await jupiterSellQuote(mint, amount)
  if (!quote) throw createError({ statusCode: 502, statusMessage: 'A USDC quote is unavailable for this amount.' })
  return { outAmount: quote.outAmount, receivedAt: new Date().toISOString() }
})
