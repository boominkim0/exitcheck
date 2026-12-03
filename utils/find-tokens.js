import { isValidSolanaAddress } from './exitmath.js'

const foldText = text => typeof text === 'string' ? text.normalize('NFC').toLowerCase() : ''

export function findTokens(rows, query) {
  const text = query.trim()
  if (!text) return rows
  if (isValidSolanaAddress(text)) return rows.filter(row => row.mint === text)
  const needle = foldText(text)
  return rows.filter(row => foldText(row.symbol).includes(needle) || foldText(row.name).includes(needle))
}
