// Pure math shared by the server and the browser. No dependencies.
//
// Model: every pool is treated like a constant-product pool. If a token has
// `reserveUsd` of total liquidity across its pools, roughly half of that is the
// "other side" (SOL / USDC) that sellers can take out. Selling `valueUsd` worth
// of the token then returns  valueUsd * depth / (depth + valueUsd).
// It is an estimate: concentrated-liquidity pools and aggregator routing make
// real fills a bit better near the current price and worse far from it.

export const SWAP_FEE = 0.003

export function estimateExit(valueUsd, reserveUsd) {
  const v = Number(valueUsd) || 0
  if (v <= 0) return { received: 0, lossPct: 0 }
  const depth = Math.max(0, Number(reserveUsd) || 0) / 2
  if (depth <= 0) return { received: 0, lossPct: 1 }
  const received = (v * depth) / (depth + v) * (1 - SWAP_FEE)
  return { received, lossPct: 1 - received / v }
}

// grade ids
export const GRADES = ['cash', 'haircut', 'exchange', 'hard', 'paper', 'nomarket']

export function gradeFor(lossPct, hasMarket) {
  if (!hasMarket) return 'nomarket'
  if (lossPct < 0.01) return 'cash'
  if (lossPct < 0.10) return 'haircut'
  if (lossPct < 0.50) return 'hard'
  return 'paper'
}

// A token that is thin on Solana DEXes may still trade heavily on centralized
// exchanges. We treat a quarter of its global 24h volume as sellable depth.
export const EXCHANGE_DEPTH_SHARE = 0.25

export function gradeOf(token, exit) {
  if (!token.hasMarket) return 'nomarket'
  if (exit.via === 'exchange') return 'exchange'
  return gradeFor(exit.lossPct, true)
}

const STABLES = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD
  'USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA', // USDS
  '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH', // USDG
])
export const isStable = (mint) => STABLES.has(mint)

// portion: 0..1 share of each holding the user wants to sell.
// A token with a live quote keeps the quote's loss for the full size and is
// re-estimated with the pool model for other sizes.
function onchainExit(token, p, value) {
  if (token.quote && p === 1) return { received: token.quote.receivedUsd, lossPct: token.quote.lossPct }
  const est = estimateExit(value, token.reserveUsd)
  if (token.quote && token.quote.lossPct < est.lossPct) {
    // the live route beat our simple model at full size; never show a smaller
    // sale as worse than the full sale
    return { received: value * (1 - token.quote.lossPct), lossPct: token.quote.lossPct }
  }
  return est
}

export function exitForPortion(token, portion) {
  const p = Math.min(1, Math.max(0, portion))
  const value = (token.paperUsd || 0) * p
  if (!token.hasMarket || value <= 0) return { value, received: 0, lossPct: token.hasMarket ? 0 : 1, via: 'none' }
  if (token.stable) return { value, received: value, lossPct: 0, via: 'stable' }
  const dex = onchainExit(token, p, value)
  const globalVol = Number(token.globalVolume24hUsd) || 0
  if (dex.lossPct >= 0.10 && globalVol > 0) {
    const cex = estimateExit(value, globalVol * EXCHANGE_DEPTH_SHARE * 2)
    if (cex.received > dex.received * 1.05) {
      return { value, received: cex.received, lossPct: cex.lossPct, via: 'exchange', onchainReceived: dex.received }
    }
  }
  return { value, received: dex.received, lossPct: dex.lossPct, via: 'dex' }
}

export function summarize(tokens, portion = 1) {
  let paper = 0, real = 0
  const byGrade = Object.fromEntries(GRADES.map((g) => [g, { count: 0, paper: 0, real: 0 }]))
  for (const t of tokens) {
    const e = exitForPortion(t, portion)
    const g = gradeOf(t, e)
    paper += e.value
    real += e.received
    byGrade[g].count++
    byGrade[g].paper += e.value
    byGrade[g].real += e.received
  }
  return { paper, real, gap: paper - real, gapPct: paper > 0 ? 1 - real / paper : 0, byGrade }
}

export function daysOfVolume(valueUsd, volume24hUsd) {
  const v = Number(volume24hUsd) || 0
  if (v <= 0) return Infinity
  return valueUsd / v
}

export function isValidSolanaAddress(s) {
  return typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
}
