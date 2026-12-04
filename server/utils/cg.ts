import { createMarketClient } from '../lib/market-client.js'

function hosts(): { core: string; onchain: string; headers: Record<string, string>; source: string } {
  const cfg = useRuntimeConfig()
  const key = cfg.coingeckoApiKey || process.env.COINGECKO_API_KEY
  const plan = cfg.coingeckoApiPlan || process.env.COINGECKO_API_PLAN || 'pro'
  const headers: Record<string, string> = {}
  if (key && plan === 'demo') {
    return { core: 'https://api.coingecko.com/api/v3', onchain: 'https://api.coingecko.com/api/v3/onchain', headers: { ...headers, 'x-cg-demo-api-key': key }, source: 'CoinGecko API (Demo key)' }
  }
  if (key) {
    return { core: 'https://pro-api.coingecko.com/api/v3', onchain: 'https://pro-api.coingecko.com/api/v3/onchain', headers: { ...headers, 'x-cg-pro-api-key': key }, source: 'CoinGecko API' }
  }
  return { core: 'https://api.coingecko.com/api/v3', onchain: 'https://api.geckoterminal.com/api/v2', headers, source: 'CoinGecko public endpoints (no key set)' }
}

export const cgSource = () => hosts().source

// Paid and hackathon keys allow 500 calls a minute and Demo keys 30. Keyless public endpoints allow far fewer.
// Each default leaves room for other server instances that share the same key.
function requestsPerMinute() {
  const cfg = useRuntimeConfig()
  const configured = cfg.coingeckoRequestsPerMinute || process.env.COINGECKO_REQUESTS_PER_MINUTE
  if (configured) return configured
  const key = cfg.coingeckoApiKey || process.env.COINGECKO_API_KEY
  const plan = cfg.coingeckoApiPlan || process.env.COINGECKO_API_PLAN || 'pro'
  return !key ? 10 : plan === 'demo' ? 25 : 300
}

let client: ReturnType<typeof createMarketClient> | undefined
type ResponseCheck = (data: any) => boolean
async function readMarket(url: string, headers: HeadersInit, ttlMs: number, accept?: ResponseCheck, reuseCached?: ResponseCheck) {
  client ??= createMarketClient({
    includeReceivedAt: true,
    perMinute: requestsPerMinute(),
    fetchJson: (path: string, auth: HeadersInit) => $fetch(path, {
      headers: auth, timeout: 10000, retry: 0, redirect: 'manual', // Cloudflare Workers do not support redirect: 'error'
    }),
  })
  try { return await client(url, headers, ttlMs, accept, reuseCached) }
  catch (error: any) {
    const busy = (error?.response?.status ?? error?.status) === 429
    throw createError({
      statusCode: busy ? 429 : 502,
      statusMessage: busy ? 'Market data is busy. Try again later.' : 'Market data is unavailable.',
      data: busy && error.retryAt ? { retryAt: error.retryAt } : undefined,
    })
  }
}

function readOnchain(path: string, ttlMs: number, accept?: ResponseCheck) {
  const h = hosts()
  return readMarket(h.onchain + path, h.headers, ttlMs, accept)
}

export async function cgOnchain(path: string, ttlMs = 60_000, accept?: ResponseCheck) {
  return (await readOnchain(path, ttlMs, accept)).data
}

export async function cgCore(path: string, ttlMs = 60_000, accept?: ResponseCheck, reuseCached?: ResponseCheck) {
  const h = hosts()
  return (await readMarket(h.core + path, h.headers, ttlMs, accept, reuseCached)).data
}

const PRICE_TTL_MS = 5 * 60000
const MINTS_PER_REQUEST = 30
const MAX_CACHED_MINTS = 4096
type PriceRow = Record<string, any>
type BatchResult = Map<string, PriceRow> | null
const prices = new Map<string, { row?: PriceRow; expires: number }>()
const pendingPrices = new Map<string, Promise<BatchResult>>()

async function fetchPriceBatch(endpoint: string, headers: HeadersInit, mints: string[]): Promise<BatchResult> {
  try {
    const { data, receivedAt } = await readMarket(endpoint + mints.join(','), headers, PRICE_TTL_MS,
      body => Array.isArray(body?.data))
    if (!data) return null
    const rows = new Map<string, PriceRow>()
    const priceReceivedAt = new Date(receivedAt).toISOString()
    for (const row of data.data) {
      if (mints.includes(row?.attributes?.address)) {
        rows.set(row.attributes.address, { ...row.attributes, priceReceivedAt })
      }
    }
    for (const mint of mints) {
      const key = endpoint + mint
      // A successful reply may omit a mint. Remember that answer until it expires.
      prices.delete(key)
      prices.set(key, { row: rows.get(mint), expires: receivedAt + PRICE_TTL_MS })
      if (prices.size > MAX_CACHED_MINTS) prices.delete(prices.keys().next().value!)
    }
    return rows
  } finally { for (const mint of mints) pendingPrices.delete(endpoint + mint) }
}

export async function cgTokensMulti(network: string, addresses: string[], priority?: (mint: string) => number) {
  const market = new Map<string, PriceRow>()
  const failed = new Set<string>()
  const retryAtByMint = new Map<string, number>()
  const unique = [...new Set(addresses)].sort()
  if (priority) unique.sort((a, b) => priority(a) - priority(b))
  const { onchain, headers } = hosts()
  const endpoint = `${onchain}/networks/${network}/tokens/multi/`
  let index = 0
  while (index < unique.length) {
    const waiting = new Map<string, Promise<BatchResult>>()
    const missing: string[] = []
    // Fill up to two new requests with misses, even when there are hits between them.
    while (index < unique.length && missing.length < 2 * MINTS_PER_REQUEST) {
      const mint = unique[index++]
      const key = endpoint + mint
      const hit = prices.get(key)
      if (hit && hit.expires > Date.now()) {
        if (hit.row) market.set(mint, { ...hit.row })
        continue
      }
      const pending = pendingPrices.get(key)
      if (pending) waiting.set(mint, pending)
      else missing.push(mint)
    }
    for (let i = 0; i < missing.length; i += MINTS_PER_REQUEST) {
      // Priority chooses the members. A stable URL lets other wallets reuse this batch.
      const chunk = missing.slice(i, i + MINTS_PER_REQUEST).sort()
      const request = fetchPriceBatch(endpoint, headers, chunk)
      for (const mint of chunk) {
        pendingPrices.set(endpoint + mint, request)
        waiting.set(mint, request)
      }
    }
    await Promise.all(Array.from(waiting, async ([mint, request]) => {
      const rows = await request.catch(error => {
        if (error?.data?.retryAt) retryAtByMint.set(mint, error.data.retryAt)
        return null
      })
      if (!rows) failed.add(mint)
      else if (rows.has(mint)) market.set(mint, { ...rows.get(mint) })
    }))
  }
  return { market, failed, retryAtByMint }
}
