import { marketNumber, poolSaleLimit } from './exitmath.js'
import { languages, translate } from './messages.js'
import { shortAddress } from './recent-wallets.js'

export const CURRENCIES = ['usd', 'eur', 'gbp', 'krw', 'jpy', 'cad', 'aud', 'brl', 'inr', 'ngn', 'php', 'myr', 'try', 'idr', 'vnd']

export function resultHeading(wallet, language) {
  if (wallet.practice) return { title: translate(language, 'practiceWallet'), label: translate(language, 'practiceData') }
  const address = shortAddress(wallet.address)
  if (wallet.tokenProgramAccount) return { title: translate(language, 'accountCheck'), label: address }
  return { title: translate(language, 'result'), label: translate(language, 'wallet', { address }) }
}

export function usdRates(prices = {}) {
  const usd = marketNumber(prices.usd)
  const rates = { usd: 1 }
  if (!usd) return rates
  for (const code of CURRENCIES) {
    const ratio = marketNumber(prices[code]) / usd
    if (Number.isFinite(ratio) && ratio > 0) rates[code] = ratio
  }
  return rates
}

const formatters = new Map()
function numberFormatter(value, currency, compact, language) {
  const abs = Math.abs(value)
  const mode = (abs > 0 && abs < 0.0001) || abs >= 1e15 ? 'scientific'
    : compact && abs >= 1e5 ? 'compact' : 'standard'
  const key = [language, currency, mode, abs < 1].join('/')
  if (!formatters.has(key)) {
    const options = currency ? { style: 'currency', currency } : {}
    options.notation = mode
    if (mode !== 'standard' || abs < 1) options.maximumSignificantDigits = 3
    else if (!currency) options.maximumFractionDigits = 2
    formatters.set(key, new Intl.NumberFormat(languages[language].locale, options))
  }
  return formatters.get(key)
}

function convertedValue(usd, code, rates) {
  if (marketNumber(usd) === null || !(marketNumber(rates[code]) > 0)) return null
  const v = usd * rates[code]
  return !Number.isFinite(v) || (usd > 0 && !v) ? null : v
}

export function formatMoney(usd, code, rates, compact = false, language = 'en') {
  const value = convertedValue(usd, code, rates)
  if (value === null) return translate(language, 'unavailable')
  return numberFormatter(value, code, compact, language).format(value)
}

// Each group can stay together on screen, even when a long amount needs two lines.
export function moneyGroups(usd, code, rates, language = 'en') {
  const value = convertedValue(usd, code, rates)
  if (value === null) return [translate(language, 'unavailable')]
  const parts = numberFormatter(value, code, false, language).formatToParts(value)
  const groups = ['']
  for (const part of parts) {
    groups[groups.length - 1] += part.value
    if (part.type === 'group') groups.push('')
  }
  return groups
}

export function formatAmount(n, language = 'en') {
  if (marketNumber(n) === null) return translate(language, 'unavailable')
  return numberFormatter(Number(n), null, true, language).format(Number(n))
}

// Keep every selected base unit, even when a decimal display number would round it away.
export function formatSaleAmount(sale, decimals, language = 'en') {
  if (sale.rawAmount == null) return formatAmount(sale.amount, language)
  const digits = sale.rawAmount.padStart(decimals + 1, '0')
  const point = digits.length - decimals
  const formatter = numberFormatter(1, null, false, language)
  const whole = formatter.format(BigInt(digits.slice(0, point)))
  const fraction = digits.slice(point).replace(/0+$/, '')
  if (!fraction) return whole
  return whole + decimalSeparator(language) + fraction
}

export function decimalSeparator(language) {
  const parts = numberFormatter(1, null, false, language).formatToParts(1.5)
  return parts.find(part => part.type === 'decimal').value
}

export function formatNativeFeeNote(lamports, language = 'en') {
  if (typeof lamports !== 'string' || !/^\d{1,20}$/.test(lamports)) return translate(language, 'nativeFeesUnknown')
  if (BigInt(lamports) === 0n) return translate(language, 'nativeFeesZero')
  const amount = formatSaleAmount({ rawAmount: lamports }, 9, language)
  return translate(language, 'nativeFeesPositive', { amount })
}

export function formatMarketRetry(retryMs, language, action) {
  if (!Number.isFinite(retryMs)) return ''
  // Show the first whole second at which the request can run.
  const date = new Date(Math.ceil(retryMs / 1000) * 1000)
  if (!Number.isFinite(date.getTime())) return ''
  const time = date.toLocaleString(languages[language].locale, { timeZoneName: 'shortOffset' })
  return translate(language, 'marketRetry', { refresh: translate(language, action), time })
}

export function formatPoolSaleLimit(token, language = 'en') {
  const limit = poolSaleLimit(token)
  const symbol = token.symbol
  if (!limit) return translate(language, 'poolLimitMissing', { symbol })
  if (limit.rawAmount === '0') return translate(language, 'poolLimitNone', { symbol })
  const amount = formatSaleAmount(limit, token.decimals, language)
  return translate(language, limit.fullHolding ? 'poolLimitFull' : 'poolLimitPart', { amount, symbol })
}

export function formatPercent(n, language = 'en') {
  if (marketNumber(n) === null) return translate(language, 'unavailable')
  const percent = new Intl.NumberFormat(languages[language].locale, { style: 'percent', maximumFractionDigits: 1 })
  if (n > 0 && n < 0.001) return '<' + percent.format(0.001)
  if (n < 1 && n > 0.999) return '>' + percent.format(0.999)
  return percent.format(n)
}
