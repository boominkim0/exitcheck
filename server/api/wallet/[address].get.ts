import { marketNumber, isValidSolanaAddress } from '../../../utils/exitmath.js'
import { USDC_MINT } from '../../lib/balances.js'
import { applyGlobalVolumes, priceHolding } from '../../lib/price-holding.js'

const MAX_TOKENS = 600
const MARKET_IDS_PER_REQUEST = 250
const QUOTE_TOP_N = 8
const QUOTE_MIN_USD = 25

export default defineEventHandler(async event => {
  const address = getRouterParam(event, 'address') || ''
  if (!isValidSolanaAddress(address)) {
    throw createError({ statusCode: 400, statusMessage: 'Enter a valid public Solana wallet address.' })
  }

  const { holdings, nativeLamports, stakeAccountLamports, tokenProgramAccount, partial: balancesPartial,
    missingBalanceSources, skippedAccounts, singleUnitOmissions } = await getHoldings(address)
  const list = holdings.slice(0, MAX_TOKENS)
  const holdingsByMint = new Map(list.map(h => [h.mint, h]))
  const priceMints = [...holdingsByMint.keys()]
  if (!holdingsByMint.has(USDC_MINT) && list.some(h => !h.nonTransferable)) priceMints.push(USDC_MINT)
  // Spend limited price slots on the sale first, then other balances, then quote conversion.
  const pricePriority = (mint: string) => {
    const holding = holdingsByMint.get(mint)
    if (!holding) return 2
    return holding.nonTransferable ? 1 : 0
  }
  const { market, failed, retryAtByMint } = await cgTokensMulti('solana', priceMints, pricePriority)
  // All batches share a limit. A pause for conversion-only USDC matters if a holding was also blocked.
  const heldPriceLimited = list.some(h => retryAtByMint?.has(h.mint))
  let marketRetryAt = heldPriceLimited ? Math.max(...retryAtByMint.values()) : 0
  const usdcPrice = marketNumber(market.get(USDC_MINT)?.price_usd)
  const tokens = list.map(h => ({
    ...priceHolding(h, market.get(h.mint), failed.has(h.mint)),
    globalVolume24hUsd: null as number | null,
    quote: null as null | { receivedUsd: number; outAmount: string; hops: number },
  }))
  tokens.sort((a, b) => (b.paperUsd ?? 0) - (a.paperUsd ?? 0))

  const saleCandidates = tokens.filter(t => !t.nonTransferable)
  const listed = saleCandidates.filter(t => typeof t.cgId === 'string' && t.cgId && (t.paperUsd ?? 0) >= 1)
  const ids = [...new Set<string>(listed.map(t => t.cgId))]
  // Spend the shared request budget on the largest holdings first. Sort only
  // inside each group so the same set of IDs can reuse its cached response.
  for (let i = 0; i < ids.length; i += MARKET_IDS_PER_REQUEST) {
    const group = ids.slice(i, i + MARKET_IDS_PER_REQUEST).sort()
    const path = `/coins/markets?vs_currency=usd&per_page=${MARKET_IDS_PER_REQUEST}&ids=${encodeURIComponent(group.join(','))}`
    const rows = await cgCore(path, 300000, Array.isArray).catch(error => {
      marketRetryAt = Math.max(marketRetryAt, error?.data?.retryAt ?? 0)
      return null
    })
    const requested = new Set(group)
    applyGlobalVolumes(listed.filter(t => requested.has(t.cgId)), rows)
  }
  const volumeCoverage = { found: listed.filter(t => t.globalVolume24hUsd !== null).length, eligible: listed.length }

  if (usdcPrice) {
    const candidates = saleCandidates.filter(t => t.mint !== USDC_MINT && (t.paperUsd ?? 0) >= QUOTE_MIN_USD).slice(0, QUOTE_TOP_N)
    for (let i = 0; i < candidates.length; i += 3) {
      await Promise.all(candidates.slice(i, i + 3).map(async t => {
        const q = await jupiterSellQuote(t.mint, holdingsByMint.get(t.mint)!.rawAmount)
        const usd = q && marketNumber(q.receivedUsdc * usdcPrice)
        if (q && usd !== null) t.quote = { receivedUsd: usd, outAmount: q.outAmount, hops: q.hops }
      }))
    }
  }
  const retryTime = marketRetryAt > 0 ? new Date(marketRetryAt).toJSON() : null
  return { address, fetchedAt: new Date().toISOString(), source: cgSource(),
    nativeLamports, balancesPartial, missingBalanceSources, skippedAccounts, singleUnitOmissions,
    ...(stakeAccountLamports !== undefined && { stakeAccountLamports }),
    ...(tokenProgramAccount && { tokenProgramAccount }),
    ...(retryTime && { marketRetryAt: retryTime }),
    volumeCoverage, volumePartial: volumeCoverage.found < volumeCoverage.eligible,
    truncated: holdings.length > MAX_TOKENS, holdingsCount: holdings.length,
    partial: tokens.some(t => t.priceRequestFailed), tokens }
})
