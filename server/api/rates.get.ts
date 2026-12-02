// Fiat conversion rates from CoinGecko simple price (USDC priced in each currency).
const CURRENCIES = ['usd', 'eur', 'gbp', 'krw', 'jpy', 'cad', 'aud', 'brl', 'inr', 'ngn', 'php', 'myr', 'try', 'idr', 'vnd']

export default defineEventHandler(async () => {
  const data: any = await cgCore(`/simple/price?ids=usd-coin&vs_currencies=${CURRENCIES.join(',')}`, 5 * 60_000)
  const px = data?.['usd-coin'] || {}
  const usd = px.usd || 1
  const rates: Record<string, number> = {}
  for (const c of CURRENCIES) if (px[c]) rates[c] = px[c] / usd
  rates.usd = 1
  return { rates, source: cgSource(), fetchedAt: new Date().toISOString() }
})
