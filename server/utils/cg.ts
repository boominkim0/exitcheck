// Thin CoinGecko API client with a small in-memory cache.
// With a key it talks to the CoinGecko API (pro or demo host).
// Without a key it falls back to CoinGecko's keyless public endpoints
// (GeckoTerminal public API for onchain data) so the app can still be tried
// locally. The response schema is the same.

type CacheEntry = { at: number; data: any }
const cache = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<any>>()

function hosts() {
  const cfg = useRuntimeConfig()
  const key = cfg.coingeckoApiKey
  if (key && cfg.coingeckoApiPlan === 'demo') {
    return { core: 'https://api.coingecko.com/api/v3', onchain: 'https://api.coingecko.com/api/v3/onchain', headers: { 'x-cg-demo-api-key': key }, source: 'CoinGecko API (Demo key)' }
  }
  if (key) {
    return { core: 'https://pro-api.coingecko.com/api/v3', onchain: 'https://pro-api.coingecko.com/api/v3/onchain', headers: { 'x-cg-pro-api-key': key }, source: 'CoinGecko API' }
  }
  return { core: 'https://api.coingecko.com/api/v3', onchain: 'https://api.geckoterminal.com/api/v2', headers: {}, source: 'CoinGecko public endpoints (no key set)' }
}

export const cgSource = () => hosts().source

async function get(url: string, headers: Record<string, string>, ttlMs: number) {
  const hit = cache.get(url)
  if (hit && Date.now() - hit.at < ttlMs) return hit.data
  const running = inflight.get(url)
  if (running) return running
  const p = (async () => {
    let lastErr: any
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const data = await $fetch(url, { headers: { accept: 'application/json', ...headers }, timeout: 15000 })
        cache.set(url, { at: Date.now(), data })
        if (cache.size > 2000) cache.delete(cache.keys().next().value as string)
        return data
      } catch (e: any) {
        lastErr = e
        const status = e?.response?.status
        if (status === 404) return null
        if (status === 429 || status >= 500 || !status) {
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
          continue
        }
        break
      }
    }
    throw createError({ statusCode: 502, statusMessage: 'CoinGecko API request failed', data: { status: lastErr?.response?.status } })
  })().finally(() => inflight.delete(url))
  inflight.set(url, p)
  return p
}

export function cgOnchain(path: string, ttlMs = 60_000) {
  const h = hosts()
  return get(h.onchain + path, h.headers, ttlMs)
}

export function cgCore(path: string, ttlMs = 60_000) {
  const h = hosts()
  return get(h.core + path, h.headers, ttlMs)
}

// Token data for up to 30 addresses per call (price, liquidity, 24h volume).
export async function cgTokensMulti(network: string, addresses: string[]) {
  const out = new Map<string, any>() as Map<string, any> & { failed?: number }
  out.failed = 0
  const chunks: string[][] = []
  for (let i = 0; i < addresses.length; i += 30) chunks.push(addresses.slice(i, i + 30))
  const limit = 3
  for (let i = 0; i < chunks.length; i += limit) {
    const res = await Promise.all(
      chunks.slice(i, i + limit).map((c) => cgOnchain(`/networks/${network}/tokens/multi/${c.join(',')}`).catch(() => null)),
    )
    for (const r of res) {
      if (!r) out.failed!++
      for (const d of r?.data || []) out.set(d.attributes.address, d.attributes)
    }
  }
  return out
}
