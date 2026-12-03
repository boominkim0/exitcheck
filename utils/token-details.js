// Each wallet result owns its own entries. A late reply can only update that result.
export async function loadTokenDetails(entries, mint, fetchDetails) {
  const previous = entries[mint]
  if (previous && (previous.loading || !previous.retryPart)) return
  const part = previous?.retryPart ?? 'both'
  entries[mint] = { ...previous, loading: true }

  let reply
  try {
    const query = part === 'both' ? '' : '?part=' + part
    reply = await fetchDetails('/api/token/' + mint + query, { retry: 0 })
  } catch {
    // Keep any section that this wallet already received.
  }
  const checks = reply?.safety
  const safety = previous?.safety ?? (checks && typeof checks === 'object' && !Array.isArray(checks) ? checks : null)
  // An empty list is a successful pool lookup.
  const pools = previous?.pools ?? (reply?.poolsAvailable === true && Array.isArray(reply.pools) ? reply.pools : null)
  let retryPart = null
  if (!safety && !pools) retryPart = 'both'
  else if (!safety) retryPart = 'checks'
  else if (!pools) retryPart = 'pools'
  entries[mint] = { safety, pools, retryPart, recovered: !!previous && !retryPart }
}
