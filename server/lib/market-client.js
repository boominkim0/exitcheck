// One instance serves every CoinGecko route in this server process.
export function createMarketClient({ fetchJson, perMinute, includeReceivedAt = false, now = Date.now,
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const configured = Number(perMinute)
  const limit = Number.isSafeInteger(configured) && configured > 0 ? configured : 10
  const cache = new Map()
  const notFound = Symbol('HTTP 404')
  const pending = new Map()
  const queue = []
  const starts = []
  let active = 0
  let blockedUntil = 0

  function drain() {
    while (active < 2 && queue.length) {
      const { run, resolve, reject } = queue.shift()
      const time = now()
      while (starts.length && starts[0] <= time - 60000) starts.shift()
      const retryAt = Math.max(blockedUntil, starts.length >= limit ? starts[0] + 60000 : 0)
      if (time < retryAt) {
        reject(Object.assign(new Error('Market data is busy.'), { status: 429, retryAt }))
        continue
      }
      starts.push(time)
      active++
      run().then(resolve, reject).finally(() => { active--; drain() })
    }
  }

  function attempt(url, headers) {
    return new Promise((resolve, reject) => {
      queue.push({ resolve, reject, run: async () => {
        try { return await fetchJson(url, headers) }
        catch (error) {
          const status = error.response?.status
          if (status === 404) return notFound
          if (status === 429) {
            const raw = error.response.headers?.get('retry-after')?.trim()
            const time = now()
            const until = raw && /^\d+$/.test(raw) ? time + Number(raw) * 1000 : Date.parse(raw)
            blockedUntil = Math.max(blockedUntil, time + 60000, Number.isFinite(until) ? until : 0)
            throw Object.assign(new Error('Market data is busy (429).'), { status, retryAt: blockedUntil })
          }
          throw error
        }
      } })
      drain()
    })
  }

  /**
   * @param {(data: any) => boolean} [accept]
   * @param {(data: any) => boolean} [reuseCached] A manual retry can ask for a more complete reply.
   */
  return async function get(url, headers, ttl, accept, reuseCached) {
    const hit = cache.get(url)
    if (hit?.expires > now() && (!reuseCached || reuseCached(hit.data))) return hit.result
    if (pending.has(url)) return pending.get(url)
    if (pending.size >= 24) throw Object.assign(new Error('Market requests are busy.'), { status: 429 })
    const request = (async () => {
      let data
      try { data = await attempt(url, headers) }
      catch (error) {
        const status = error.response?.status ?? error.status
        if (status && status < 500) throw error
        await pause(500)
        data = await attempt(url, headers)
      }
      if (data === notFound) data = null
      else if (accept && !accept(data)) throw new Error('Unexpected market response')
      // Stamp the accepted response once. Cache hits and concurrent readers reuse it.
      const receivedAt = now()
      const result = includeReceivedAt ? { data, receivedAt } : data
      cache.delete(url)
      cache.set(url, { data, result, expires: receivedAt + (data === null ? Math.min(ttl, 30000) : ttl) })
      if (cache.size > 2000) cache.delete(cache.keys().next().value)
      return result
    })().finally(() => pending.delete(url))
    pending.set(url, request)
    return request
  }
}
