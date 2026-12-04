// All values are in USD. Missing market data stays separate from a reported zero.
export function marketNumber(input) {
  if (typeof input !== 'number' && (typeof input !== 'string' || !input.trim())) return null
  const n = Number(input)
  return Number.isFinite(n) && n >= 0 ? n : null
}

const POOL_FEE_BPS = 30
const RETURN_TARGET_BPS = 9000
export const SWAP_FEE = POOL_FEE_BPS / 10000
export const POOL_RETURN_TARGET = RETURN_TARGET_BPS / 10000
export function estimateExit(valueUsd, reserveUsd) {
  const v = marketNumber(valueUsd) ?? 0
  if (!v) return { received: 0, lossPct: 0 }
  const depth = (marketNumber(reserveUsd) ?? 0) / 2
  if (!depth) return { received: 0, lossPct: 1 }
  // Equivalent to v * depth / (v + depth), without an overflowing product or sum.
  const small = Math.min(v, depth)
  const received = (small / (1 + small / Math.max(v, depth))) * (1 - SWAP_FEE)
  return { received, lossPct: 1 - received / v }
}

// Write the model's decimal input as an integer times a power of ten.
function decimalParts(value) {
  const [base, exponent = '0'] = String(value).split('e')
  const [whole, fraction = ''] = base.split('.')
  return { digits: BigInt(whole + fraction), power: Number(exponent) - fraction.length }
}

// Largest lot from this holding that meets the return target in one pool-model sale.
export function poolSaleLimit(token) {
  const priceUsd = marketNumber(token.priceUsd)
  const reserveUsd = marketNumber(token.reserveUsd)
  if (token.nonTransferable || !token.hasMarket || !priceUsd || reserveUsd === null ||
      typeof token.rawAmount !== 'string' || !/^\d+$/.test(token.rawAmount) ||
      !Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > 255) return null
  const holding = BigInt(token.rawAmount)
  if (!holding) return null

  // With depth D and listed sale V, (1 - fee) * D / (D + V) must reach the target.
  // Solve for V, then divide by the price of one base unit. Round down only once.
  const reserve = decimalParts(reserveUsd)
  const price = decimalParts(priceUsd)
  const power = reserve.power - price.power + token.decimals
  const numerator = reserve.digits * BigInt(10000 - POOL_FEE_BPS - RETURN_TARGET_BPS) * 10n ** BigInt(Math.max(0, power))
  const denominator = price.digits * BigInt(2 * RETURN_TARGET_BPS) * 10n ** BigInt(Math.max(0, -power))
  const limit = numerator / denominator
  const fullHolding = holding <= limit
  return { rawAmount: (fullHolding ? holding : limit).toString(), fullHolding }
}

export const GRADES = ['cash', 'haircut', 'exchange', 'hard', 'paper', 'nomarket']
export function gradeFor(lossPct, hasMarket) {
  if (!hasMarket || marketNumber(lossPct) === null || lossPct > 1) return 'nomarket'
  if (lossPct < 0.01) return 'cash'
  if (lossPct < 0.10) return 'haircut'
  if (lossPct < 0.50) return 'hard'
  return 'paper'
}

export const EXCHANGE_DEPTH_SHARE = 0.25

function listedValueOfUnits(token, units) {
  const price = marketNumber(token.priceUsd)
  if (price !== null) return (Number(units) / 10 ** token.decimals) * price
  return (marketNumber(token.paperUsd) ?? 0) * (Number(units) / Number(token.rawAmount))
}

// Apply the share before converting Solana's integer balance to a display number.
// Older wallet responses only have a decimal amount and a listed value.
function saleLot(token, share) {
  const listed = marketNumber(token.paperUsd) ?? 0
  if (typeof token.rawAmount !== 'string' || !/^\d+$/.test(token.rawAmount) ||
      !Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > 255) {
    const amount = marketNumber(token.amount)
    return { units: null, amount: amount === null ? null : amount * share, value: listed * share, rounded: false }
  }
  const full = BigInt(token.rawAmount)
  if (share === 1) return { units: full, amount: token.amount, value: listed, rounded: false }
  // Read the decimal share as a fraction, including shares written as 1e-7.
  const [base, exponent = '0'] = String(share).split('e')
  const [whole, fraction = ''] = base.split('.')
  const denominator = 10n ** BigInt(fraction.length - Number(exponent))
  const numerator = full * BigInt(whole + fraction)
  const units = numerator / denominator
  const rounded = numerator % denominator !== 0n
  const amount = Number(units) / 10 ** token.decimals
  const value = rounded ? listedValueOfUnits(token, units) : listed * share
  return { units, amount, value, rounded }
}

// Compare the same selected amount with and without a pool reset between sales.
// Quotes for a full wallet and exchange volume do not describe smaller trades.
export function splitSaleEstimates(token, portion = 1) {
  const listed = marketNumber(token.paperUsd)
  const reserve = marketNumber(token.reserveUsd)
  const share = marketNumber(portion)
  if (token.nonTransferable || !token.hasMarket || !listed || reserve === null || share === null || share > 1) return null
  const { units, value: total } = saleLot(token, share)
  // With no outside trades or refills, each gross payout is the drop in the
  // pool's cash balance. Those drops add up to the one-sale payout. The model
  // deducts the same percentage from each payout, so the net totals match too.
  const withoutRecovery = !total && share > 0 ? null : estimateExit(total, reserve).received
  return [1, 2, 5, 10].map(count => {
    if (units !== null && share > 0) {
      const parts = BigInt(count)
      if (units < parts) return { count, received: null, withoutRecovery: null, tooFewUnits: true }
      const extra = Number(units % parts)
      if (extra) {
        const smaller = units / parts
        const small = listedValueOfUnits(token, smaller)
        const large = listedValueOfUnits(token, smaller + 1n)
        const received = small > 0 ? estimateExit(small, reserve).received * (count - extra) +
          estimateExit(large, reserve).received * extra : null
        return { count, received, withoutRecovery, uneven: true }
      }
    }
    const piece = total / count
    const received = !piece && share > 0 ? null : estimateExit(piece, reserve).received * count
    return { count, received, withoutRecovery }
  })
}

export function gradeOf(token, exit) {
  if (exit.via === 'none') return 'nomarket'
  return exit.via === 'exchange' ? 'exchange' : gradeFor(exit.lossPct, token.hasMarket)
}

export function saleMethod(exit) {
  if (exit.via === 'none') return null
  if (exit.via === 'exchange') return 'methodExchange'
  return exit.quotedUsd != null ? 'methodJupiter' : 'methodPool'
}

export function exclusionReason(token, exit, portion, practice) {
  if (exit.via !== 'none') return null
  if (token.nonTransferable) return 'reasonNonTransferable'
  if (exit.belowUnit) return 'belowUnit'
  if (token.priceRequestFailed) return 'reasonFailed'
  if (practice && !token.hasMarket) return 'practiceMissingPrice'
  if (!token.hasMarket) return token.priceUsd > 0 ? 'reasonRange' : 'reasonPrice'
  if (portion < 1 && marketNumber(token.quote?.receivedUsd) !== null && token.reserveUsd == null) return 'smallerQuoteNoPool'
  return 'reasonMissing'
}

function onchainLot(token, { units, amount, value, rounded }, { fullBalance, positiveSale }) {
  const listed = marketNumber(token.paperUsd)
  const size = { amount, rawAmount: units?.toString() ?? null, rounded, belowUnit: positiveSale && units === 0n }
  const quotedUsd = fullBalance && value > 0 ? marketNumber(token.quote?.receivedUsd) : null
  const reserve = marketNumber(token.reserveUsd)
  if (token.nonTransferable || !token.hasMarket || !listed || (positiveSale && !marketNumber(value)) ||
      (reserve === null && quotedUsd === null)) {
    const excludedListedUsd = token.hasMarket && listed && value > 0 ? marketNumber(value) : null
    return { ...size, value: 0, received: 0, lossPct: 0, via: 'none', excludedListedUsd }
  }
  let dex = estimateExit(value, reserve)
  if (quotedUsd !== null) {
    const received = Math.min(quotedUsd, value)
    dex = { received, lossPct: 1 - received / value }
  }
  return { ...size, value, ...dex, via: 'dex', quotedUsd }
}

function onchainExit(token, portion) {
  const p = Math.min(1, marketNumber(portion) ?? 0)
  const lot = saleLot(token, p)
  return onchainLot(token, lot, { fullBalance: p === 1, positiveSale: p > 0 })
}

export function canCheckTokenAmount(token) {
  return !token.nonTransferable && typeof token.rawAmount === 'string' && /^[1-9]\d*$/.test(token.rawAmount) &&
    Number.isInteger(token.decimals) && token.decimals >= 0 && token.decimals <= 255
}

// Read a token quantity as base units before deciding whether the full-balance quote fits.
export function estimateTokenAmount(token, input, decimal = '.') {
  if (!canCheckTokenAmount(token)) return { error: 'unavailable' }
  const text = input.trim()
  if (!text) return {}
  const parts = text.split(decimal)
  if (parts.length > 2 || !parts.some(Boolean) || parts.some(part => /[^0-9]/.test(part))) {
    return { error: 'exactInvalid' }
  }
  const [whole, fraction = ''] = parts
  const significant = fraction.replace(/0+$/, '')
  if (significant.length > token.decimals) return { error: 'exactPrecision' }
  const raw = (whole + significant.padEnd(token.decimals, '0')).replace(/^0+/, '')
  if (!raw) return { error: 'exactInvalid' }
  const balance = token.rawAmount
  if (raw.length > balance.length || (raw.length === balance.length && raw > balance)) return { error: 'exactOver' }

  const units = BigInt(raw)
  const fullBalance = raw === balance
  const value = fullBalance ? marketNumber(token.paperUsd) ?? 0 : listedValueOfUnits(token, units)
  const lot = { units, amount: Number(units) / 10 ** token.decimals, value, rounded: false }
  const sale = onchainLot(token, lot, { fullBalance, positiveSale: true })
  if (sale.via !== 'none') return { sale }
  let reason = 'reasonRange'
  if (token.priceRequestFailed) reason = 'reasonFailed'
  else if (!token.hasMarket && !token.priceUsd) reason = 'exactNoPrice'
  else if (sale.excludedListedUsd != null) reason = 'exactNoPool'
  return { sale, reason }
}

function chooseExchange(solana, received) {
  if (received / 1.05 <= solana.received) return solana
  return { ...solana, via: 'exchange', received, lossPct: 1 - received / solana.value, onchainReceived: solana.received }
}

function compareExchange(solana, volume) {
  if (solana.lossPct < 0.10 || !(volume > 0)) return solana
  return chooseExchange(solana, estimateExit(solana.value, volume * (2 * EXCHANGE_DEPTH_SHARE)).received)
}

export function exitForPortion(token, portion = 1) {
  return compareExchange(onchainExit(token, portion), marketNumber(token.globalVolume24hUsd))
}

function walletExits(tokens, portion) {
  const byCoin = new Map()
  const exits = tokens.map((token, index) => {
    const solana = onchainExit(token, portion)
    const volume = marketNumber(token.globalVolume24hUsd)
    const sale = compareExchange(solana, volume)
    if (sale.via === 'exchange' && typeof token.cgId === 'string' && token.cgId) {
      if (!byCoin.has(token.cgId)) byCoin.set(token.cgId, [])
      byCoin.get(token.cgId).push({ index, solana, volume })
    }
    return sale
  })
  for (const group of byCoin.values()) {
    if (group.length < 2) continue
    // Price all candidate sales together, then split the payout by listed value.
    // Work in multiples of the largest sale so their combined value cannot overflow.
    const largest = Math.max(...group.map(row => row.solana.value))
    const combined = group.reduce((sum, row) => sum + row.solana.value / largest, 0)
    const volume = Math.min(...group.map(row => row.volume))
    const reservePerLargestSale = volume * (2 * EXCHANGE_DEPTH_SHARE) / combined
    const largestPayout = estimateExit(largest, reservePerLargestSale).received
    for (const { index, solana } of group) {
      // Both factors are at most 'largest'. Divide the larger factor first to keep tiny payouts.
      const received = Math.min(solana.value, largestPayout) * (Math.max(solana.value, largestPayout) / largest)
      exits[index] = { ...chooseExchange(solana, received), sharedExchangeCount: group.length }
    }
  }
  return exits
}

export function summarize(tokens, portion = 1) {
  let paper = 0, real = 0
  let onchainReceived = 0
  const contributors = []
  let excludedListedUsd = 0
  let excludedPricedCount = 0
  let rounded = false
  const byGrade = Object.fromEntries(GRADES.map(g => [g, { count: 0, paper: 0, real: 0 }]))
  const byMethod = Object.fromEntries(['methodJupiter', 'methodPool', 'methodExchange']
    .map(method => [method, { count: 0, receivedUsd: 0 }]))
  const exits = walletExits(tokens, portion)
  for (const [index, t] of tokens.entries()) {
    const e = exits[index]
    if (e.excludedListedUsd != null) {
      excludedListedUsd += e.excludedListedUsd
      excludedPricedCount++
    }
    rounded ||= e.rounded
    const group = byGrade[gradeOf(t, e)]
    paper += e.value
    real += e.received
    const methodKey = saleMethod(e)
    if (methodKey) {
      const method = byMethod[methodKey]
      method.count++
      method.receivedUsd += e.received
    }
    const gapUsd = e.value - e.received
    if (e.via !== 'none' && gapUsd > 0) contributors.push({ token: t, gapUsd })
    onchainReceived += e.onchainReceived ?? e.received
    group.count++
    group.paper += e.value
    group.real += e.received
  }
  // A total beyond the numeric range is unknown. Never display a plausible zero.
  const finitePaper = marketNumber(paper)
  const finiteReal = marketNumber(real)
  // Add each holding's difference before a much larger holding can round it away.
  // A stable sort keeps equally large contributors in wallet order.
  contributors.sort((a, b) => b.gapUsd - a.gapUsd)
  const largest = contributors.slice(0, 3)
  const others = contributors.slice(3)
  const otherUsd = others.reduceRight((sum, row) => sum + row.gapUsd, 0)
  const gap = finitePaper !== null && finiteReal !== null
    ? marketNumber(largest.reduceRight((sum, row) => sum + row.gapUsd, otherUsd)) : null
  return { exits, paper: finitePaper, real: finiteReal, rounded,
    excludedListedUsd: marketNumber(excludedListedUsd), excludedPricedCount,
    onchainReceived: tokens.length > byGrade.nomarket.count ? marketNumber(onchainReceived) : null,
    gap, gapPct: gap === null ? null : paper > 0 ? Math.min(1, gap / paper) : 0,
    gapBreakdown: gap > 0 ? { largest, otherCount: others.length, otherUsd } : null,
    proceedsByMethod: Object.entries(byMethod).filter(([, row]) => row.count > 0)
      .map(([method, row]) => ({ method, count: row.count, receivedUsd: marketNumber(row.receivedUsd) })),
    byGrade }
}

export const SALE_PORTIONS = [0.25, 0.5, 0.75, 1]

export function compareSaleSizes(tokens) {
  return SALE_PORTIONS.map(portion => {
    const summary = summarize(tokens, portion)
    const included = tokens.length - summary.byGrade.nomarket.count
    const shareOfListed = summary.paper > 0 && summary.real !== null
      ? summary.real / summary.paper : null
    return { portion, summary, included, shareOfListed }
  })
}

// Keep the payout each token contributed to its own wallet estimate. Filtering
// the wallet before pricing it would change how shared exchange volume is split.
function estimatedMints(tokens, portion) {
  const exits = walletExits(tokens, portion)
  const estimates = new Map()
  for (const [index, token] of tokens.entries()) {
    if (exits[index].via !== 'none') estimates.set(token.mint, exits[index].received)
  }
  return estimates
}

export function compareWalletChecks(previousTokens, latestTokens, portion) {
  const previous = estimatedMints(previousTokens, portion)
  const latest = estimatedMints(latestTokens, portion)
  let matched = 0
  let previousUsd = 0, latestUsd = 0
  let net = 0, correction = 0
  // Compensated addition keeps small changes when larger payouts cancel.
  function addToChange(value) {
    const next = net + value
    correction += Math.abs(net) >= Math.abs(value) ? (net - next) + value : (value - next) + net
    net = next
  }
  for (const [mint, before] of previous) {
    if (!latest.has(mint)) continue
    const after = latest.get(mint)
    matched++
    previousUsd += before
    latestUsd += after
    if (before !== after) {
      addToChange(-before)
      addToChange(after)
    }
  }
  const knownTotals = matched > 0 && Number.isFinite(previousUsd) && Number.isFinite(latestUsd)
  return {
    matched, previousOnly: previous.size - matched, latestOnly: latest.size - matched,
    previousUsd: matched ? marketNumber(previousUsd) : null,
    latestUsd: matched ? marketNumber(latestUsd) : null,
    changeUsd: knownTotals ? net + correction : null,
  }
}

export function daysOfVolume(valueUsd, volume24hUsd) {
  const v = marketNumber(valueUsd)
  const volume = marketNumber(volume24hUsd)
  if (v === null || volume === null) return null
  if (!v) return 0
  return volume === 0 ? Infinity : v / volume
}

// An excluded sale can still have a listed price for its selected units.
function listedSaleValue(sale) {
  const value = marketNumber(sale.excludedListedUsd ?? sale.value)
  return value > 0 ? value : null
}

// A pool's reported value counts its own balance of the token at the listed price.
// A pool that holds little else can report millions while almost nothing is there to pay a seller.
// When a pool reports more than this multiple of the token's reserve across all pools, use that reserve.
export const ONE_SIDED_POOL_RATIO = 2

export function comparePoolSales(token, sale, pools) {
  const listedUsd = token.nonTransferable ? null : listedSaleValue(sale)
  const quantity = token.nonTransferable || sale.belowUnit ? null : marketNumber(sale.amount)
  const tokenReserve = marketNumber(token.reserveUsd)
  const rows = pools.map(pool => {
    const reported = marketNumber(pool.reserveUsd)
    const oneSided = reported !== null && tokenReserve !== null && reported > tokenReserve * ONE_SIDED_POOL_RATIO
    const reserve = oneSided ? tokenReserve : reported
    const price = marketNumber(pool.tokenPriceUsd)
    const usesPoolPrice = quantity > 0 && price > 0
    const value = usesPoolPrice ? marketNumber(quantity * price) : listedUsd
    const receivedUsd = value > 0 && reserve !== null ? estimateExit(value, reserve).received : null
    return { ...pool, ...(usesPoolPrice && { usesPoolPrice }), ...(oneSided && { usableReserveUsd: reserve }), receivedUsd }
  })
  return {
    listedUsd, rows, usesPoolPrices: rows.some(row => row.usesPoolPrice),
    oneSided: rows.some(row => row.usableReserveUsd !== undefined),
  }
}

export function compareTradingVolume(token, sale) {
  const listedUsd = listedSaleValue(sale)
  function market(label, reading) {
    const volumeUsd = marketNumber(reading)
    const ratio = daysOfVolume(listedUsd, volumeUsd)
    const share = Number.isFinite(ratio) && ratio > 0 ? ratio : null
    return { label, volumeUsd, share }
  }
  return { listedUsd, markets: [
    market('solanaPools', token.volume24hUsd),
    market('globalMarkets', token.globalVolume24hUsd),
  ] }
}

export function isValidSolanaAddress(s) {
  if (typeof s !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let value = 0n
  for (const char of s) value = value * 58n + BigInt(alphabet.indexOf(char))
  const leadingZeros = s.match(/^1*/)[0].length
  const bytes = value ? Math.ceil(value.toString(16).length / 2) : 0
  return leadingZeros + bytes === 32
}
