import { isValidSolanaAddress } from './exitmath.js'

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const MAX_U64 = 18446744073709551615n

export function isU64Amount(rawAmount) {
  return typeof rawAmount === 'string' && /^\d{1,20}$/.test(rawAmount) && BigInt(rawAmount) <= MAX_U64
}

export function canRequestUsdcQuote(mint, rawAmount) {
  return mint !== USDC_MINT && isValidSolanaAddress(mint) && isU64Amount(rawAmount) && rawAmount[0] !== '0'
}
