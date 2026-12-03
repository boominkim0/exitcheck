import { isValidSolanaAddress } from './exitmath.js'

const accountPaths = new Map([
  ['https://explorer.solana.com', '/address/'],
  ['https://solscan.io', '/account/'],
])

export function parseWalletInput(input) {
  const value = typeof input === 'string' ? input.trim() : ''
  if (isValidSolanaAddress(value)) return { address: value }
  if (!/^https?:\/\//i.test(value)) return { error: 'addressError' }

  let url
  try { url = new URL(value) } catch { return { error: 'explorerLinkError' } }
  const path = accountPaths.get(url.origin)
  if (!path || url.username || url.password || /[\s\\]/.test(value) || !url.pathname.startsWith(path)) {
    return { error: 'explorerLinkError' }
  }
  // Validate the entire remaining path. Token pages and nested paths do not identify a wallet here.
  const address = url.pathname.slice(path.length).replace(/\/$/, '')
  if (!isValidSolanaAddress(address)) return { error: 'explorerLinkError' }

  const clusters = url.searchParams.getAll('cluster')
  if (clusters.length && (clusters.length !== 1 || !['mainnet', 'mainnet-beta'].includes(clusters[0]))) {
    return { error: 'explorerNetworkError' }
  }
  // An unfamiliar setting might select another network. Ask for the address instead.
  for (const key of url.searchParams.keys()) {
    if (key !== 'cluster') return { error: 'explorerLinkError' }
  }
  return { address }
}
