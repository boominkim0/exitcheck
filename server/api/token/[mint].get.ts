import { isValidSolanaAddress, marketNumber } from '../../../utils/exitmath.js'

const hasPoolAddress = (row: any) =>
  typeof row?.attributes?.address === 'string' && row.attributes.address.trim().length > 0

function tokenSide(pool: any, tokenId: string) {
  const base = pool?.relationships?.base_token?.data?.id
  const quote = pool?.relationships?.quote_token?.data?.id
  if (base === tokenId && quote !== tokenId) return 'base_token'
  if (quote === tokenId && base !== tokenId) return 'quote_token'
  // Keep legacy rows with missing IDs. Reject complete pairs with no unique match.
  return base && quote ? 'invalid' : 'unknown'
}

export default defineEventHandler(async event => {
  const mint = getRouterParam(event, 'mint') || ''
  if (!isValidSolanaAddress(mint)) throw createError({ statusCode: 400, statusMessage: 'Invalid token address.' })
  const part = getQuery(event).part
  if (part !== undefined && part !== 'checks' && part !== 'pools') {
    throw createError({ statusCode: 400, statusMessage: 'Choose token checks or pools.' })
  }
  const tokenId = 'solana_' + mint
  const usablePool = (row: any) => hasPoolAddress(row) && tokenSide(row, tokenId) !== 'invalid'
  const [info, markets] = await Promise.all([
    part === 'pools' ? null : cgOnchain(`/networks/solana/tokens/${mint}/info`, 600000, body => {
      const attrs = body?.data?.attributes
      return attrs !== null && typeof attrs === 'object' && !Array.isArray(attrs)
    }).catch(() => null),
    part === 'checks' ? null : cgOnchain(`/networks/solana/tokens/${mint}/pools?page=1`, 60000, body => {
      const rows = body?.data
      return Array.isArray(rows) && (rows.length === 0 || rows.some(usablePool))
    }).catch(() => null),
  ])
  const a = info?.data?.attributes
  const poolRows = Array.isArray(markets?.data) ? markets.data : null
  return {
    safety: a ? {
      mintAuthority: a.mint_authority, freezeAuthority: a.freeze_authority, honeypot: a.is_honeypot,
      gtScore: marketNumber(a.gt_score), holders: marketNumber(a.holders?.count), top10Pct: marketNumber(a.holders?.distribution_percentage?.top_10),
    } : null,
    poolsAvailable: poolRows !== null,
    pools: (poolRows ?? []).filter(usablePool).slice(0, 5).map((p: any) => {
      const side = tokenSide(p, tokenId)
      const price = side === 'base_token' || side === 'quote_token'
        ? marketNumber(p.attributes[side + '_price_usd']) : null
      return {
        address: p.attributes.address, name: p.attributes.name || 'Unnamed pool',
        dex: p.relationships?.dex?.data?.id || '',
        reserveUsd: marketNumber(p.attributes.reserve_in_usd), volume24hUsd: marketNumber(p.attributes.volume_usd?.h24),
        tokenPriceUsd: price || null,
      }
    }),
  }
})
