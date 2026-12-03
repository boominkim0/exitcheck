import { marketNumber } from '../../utils/exitmath.js'

// Core market rows use CoinGecko coin IDs. Onchain rows use Solana mint addresses.
export function applyGlobalVolumes(tokens, rows) {
  const volumes = new Map()
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (row?.id) volumes.set(row.id, marketNumber(row.total_volume))
    }
  }
  for (const token of tokens) token.globalVolume24hUsd = volumes.get(token.cgId) ?? null
}

// Convert one balance and its CoinGecko onchain attributes to a wallet row.
export function priceHolding(holding, market, priceRequestFailed) {
  const { mint, native, amount } = holding
  const priceUsd = marketNumber(market?.price_usd)
  const paperUsd = priceUsd && marketNumber(amount * priceUsd)
  return {
    ...holding,
    symbol: native ? 'SOL' : String(market?.symbol || mint.slice(0, 4) + '…'),
    name: native ? 'Solana' : String(market?.name || 'Unknown token'),
    image: typeof market?.image_url === 'string' && market.image_url.startsWith('https://') ? market.image_url : null,
    priceUsd, paperUsd, reserveUsd: marketNumber(market?.total_reserve_in_usd),
    ...(priceUsd !== null && market?.priceReceivedAt ? { priceReceivedAt: market.priceReceivedAt } : {}),
    volume24hUsd: marketNumber(market?.volume_usd?.h24), hasMarket: !!paperUsd,
    priceRequestFailed, cgId: native ? 'solana' : market?.coingecko_coin_id,
  }
}
