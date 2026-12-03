import { collectBalances } from '../server/lib/balances.js'
import { applyGlobalVolumes, priceHolding } from '../server/lib/price-holding.js'

// Both demos use the real balance and price mapping with the same local inputs.
export function makePracticeWallet(sample) {
  const { holdings } = collectBalances(sample.lamports, sample.tokenAccounts)
  const markets = new Map(sample.marketAttributes.map(row => [row.address, row]))
  const tokens = holdings.map(holding => priceHolding(holding, markets.get(holding.mint), false))
  applyGlobalVolumes(tokens, sample.globalMarkets)
  return { practice: true, nativeLamports: sample.lamports, holdingsCount: tokens.length, tokens }
}
