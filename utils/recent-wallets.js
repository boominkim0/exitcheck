import { isValidSolanaAddress } from './exitmath.js'

export const RECENT_KEY = 'exitcheck:recent-wallets'
const LIMIT = 5

export function parseRecent(stored) {
  try {
    const list = JSON.parse(stored)
    if (Array.isArray(list)) return [...new Set(list.filter(isValidSolanaAddress))].slice(0, LIMIT)
  } catch {}
  return []
}

export function withRecent(list, address) {
  if (!isValidSolanaAddress(address)) return list
  return [address, ...list.filter(item => item !== address)].slice(0, LIMIT)
}

export function shortAddress(address) {
  return address.slice(0, 4) + '…' + address.slice(-4)
}
