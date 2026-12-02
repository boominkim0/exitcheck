import { estimateExit, isStable, isValidSolanaAddress } from '~/utils/exitmath.js'

const MAX_TOKENS = 600
const QUOTE_TOP_N = 8
const QUOTE_MIN_USD = 25

export default defineEventHandler(async (event) => {
  const address = getRouterParam(event, 'address') || ''
  if (!isValidSolanaAddress(address)) {
    throw createError({ statusCode: 400, statusMessage: 'That does not look like a Solana wallet address.' })
  }

  // 1) Solana: what does this wallet hold?
  const holdings = await getHoldings(address)
  const truncated = holdings.length > MAX_TOKENS
  const list = holdings.slice(0, MAX_TOKENS)

  // 2) CoinGecko: price, pool liquidity and 24h volume for every token
  const market = await cgTokensMulti('solana', list.map((h) => h.mint))

  const tokens = list.map((h) => {
    const m = market.get(h.mint)
    const priceUsd = m?.price_usd != null ? Number(m.price_usd) : null
    const reserveUsd = m?.total_reserve_in_usd != null ? Number(m.total_reserve_in_usd) : 0
    const hasMarket = priceUsd != null && priceUsd > 0
    const paperUsd = hasMarket ? h.amount * (priceUsd as number) : 0
    const stable = isStable(h.mint)
    const est = stable ? { received: paperUsd, lossPct: 0 } : estimateExit(paperUsd, reserveUsd)
    return {
      mint: h.mint,
      native: !!h.native,
      symbol: h.native ? 'SOL' : (m?.symbol || h.mint.slice(0, 4) + '…'),
      name: h.native ? 'Solana' : (m?.name || 'Unknown token'),
      image: m?.image_url && m.image_url !== 'missing.png' ? m.image_url : null,
      decimals: h.decimals,
      amount: h.amount,
      priceUsd,
      paperUsd,
      reserveUsd,
      volume24hUsd: m?.volume_usd?.h24 != null ? Number(m.volume_usd.h24) : 0,
      fdvUsd: m?.fdv_usd != null ? Number(m.fdv_usd) : null,
      hasMarket,
      stable,
      cgId: h.native ? 'solana' : (m?.coingecko_coin_id || null),
      globalVolume24hUsd: 0,
      estimate: est,
      quote: null as null | { receivedUsd: number; lossPct: number; hops: number },
    }
  })

  tokens.sort((a, b) => b.paperUsd - a.paperUsd)

  // 2b) CoinGecko: global 24h volume (all exchanges) for listed coins, so a
  // token that is thin on Solana but busy on exchanges is not called worthless
  const listed = tokens.filter((t) => t.cgId && t.paperUsd >= 1)
  const ids = [...new Set(listed.map((t) => t.cgId as string))].slice(0, 250)
  if (ids.length) {
    const rows: any[] = await cgCore(`/coins/markets?vs_currency=usd&per_page=250&ids=${ids.join(',')}`, 5 * 60_000).catch(() => [])
    const vol = new Map((rows || []).map((r) => [r.id, Number(r.total_volume) || 0]))
    for (const t of listed) t.globalVolume24hUsd = vol.get(t.cgId as string) || 0
  }

  // 3) Verify the biggest positions with a live sell quote (best effort)
  const toQuote = tokens.filter((t) => t.hasMarket && !t.stable && t.paperUsd >= QUOTE_MIN_USD).slice(0, QUOTE_TOP_N)
  await Promise.all(
    toQuote.map(async (t) => {
      const q = await jupiterSellQuote(t.mint, t.amount, t.decimals)
      if (!q) return
      const receivedUsd = Math.min(q.receivedUsdc, t.paperUsd)
      t.quote = { receivedUsd, lossPct: t.paperUsd > 0 ? Math.max(0, 1 - receivedUsd / t.paperUsd) : 0, hops: q.hops }
    }),
  )

  return {
    address,
    fetchedAt: new Date().toISOString(),
    source: cgSource(),
    truncated,
    partial: (market.failed || 0) > 0,
    holdingsCount: holdings.length,
    tokens,
  }
})
