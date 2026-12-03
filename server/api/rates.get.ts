import { CURRENCIES, usdRates } from '../../utils/display.js'

const ratesFrom = (body: any) => usdRates(body?.['usd-coin'] ?? {})
function hasAllRates(body: any) {
  return Object.keys(ratesFrom(body)).length === CURRENCIES.length
}

export default defineEventHandler(async event => {
  const retry = getQuery(event).retry === '1'
  const data = await cgCore(`/simple/price?ids=usd-coin&vs_currencies=${CURRENCIES.join(',')}`,
    5 * 60_000, undefined, retry ? hasAllRates : undefined)
  return { rates: ratesFrom(data), source: cgSource() }
})
