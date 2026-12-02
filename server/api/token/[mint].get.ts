import { isValidSolanaAddress } from '~/utils/exitmath.js'

// Safety details and the pools a token can actually be sold into.
export default defineEventHandler(async (event) => {
  const mint = getRouterParam(event, 'mint') || ''
  if (!isValidSolanaAddress(mint)) throw createError({ statusCode: 400, statusMessage: 'Invalid token address.' })

  const [info, pools] = await Promise.all([
    cgOnchain(`/networks/solana/tokens/${mint}/info`, 10 * 60_000).catch(() => null),
    cgOnchain(`/networks/solana/tokens/${mint}/pools?page=1`, 60_000).catch(() => null),
  ])
  const a = info?.data?.attributes
  return {
    mint,
    safety: a
      ? {
          gtScore: a.gt_score != null ? Math.round(a.gt_score) : null,
          mintAuthority: a.mint_authority ?? null,
          freezeAuthority: a.freeze_authority ?? null,
          honeypot: a.is_honeypot ?? null,
          holders: a.holders?.count ?? null,
          top10Pct: a.holders?.distribution_percentage?.top_10 != null ? Number(a.holders.distribution_percentage.top_10) : null,
          verified: !!a.gt_verified,
          coingeckoId: a.coingecko_coin_id || null,
        }
      : null,
    pools: (pools?.data || []).slice(0, 5).map((p: any) => ({
      address: p.attributes.address,
      name: p.attributes.name,
      dex: p.relationships?.dex?.data?.id || '',
      reserveUsd: Number(p.attributes.reserve_in_usd) || 0,
      volume24hUsd: Number(p.attributes.volume_usd?.h24) || 0,
      sells24h: p.attributes.transactions?.h24?.sells ?? null,
      buys24h: p.attributes.transactions?.h24?.buys ?? null,
      createdAt: p.attributes.pool_created_at || null,
    })),
  }
})
