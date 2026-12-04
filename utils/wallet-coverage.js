import { balanceWarnings, translate } from './messages.js'
import { formatMarketRetry, formatSaleAmount } from './display.js'

function priceWarning(tokens, language, withCount) {
  if (!withCount) return translate(language, 'partialPrices')
  // Older replies may mark the whole scan partial without marking individual rows.
  if (tokens.every(token => typeof token.priceRequestFailed === 'boolean')) {
    const failed = tokens.filter(token => token.priceRequestFailed).length
    if (failed) return translate(language, 'cardPriceFailures', { failed, checked: tokens.length })
  }
  return translate(language, 'cardPartialPrices')
}

export function walletCoverage(wallet, language, { forCard = false } = {}) {
  const notes = balanceWarnings(wallet, language, forCard)
  const omitted = wallet?.singleUnitOmissions
  const t = (key, values) => translate(language, key, values)
  if (wallet?.stakeAccountLamports != null) {
    const amount = formatSaleAmount({ rawAmount: wallet.stakeAccountLamports }, 9, language)
    notes.push(t('stakeAccountBalance', { amount }))
  }
  const account = wallet?.tokenProgramAccount
  if (account) {
    const note = { account: 'tokenAccountNote', mint: 'tokenMintNote', other: 'tokenProgramNote' }[account.type]
    notes.push(t(note ?? 'tokenProgramNote'))
    if (!account.ownerAddress) notes.push(t('enterWalletAddress'))
  }
  const supplyNotes = [
    ['supplyOne', omitted?.supplyOne], ['supplyUnavailable', omitted?.unavailable], ['supplyOverLimit', omitted?.overLimit],
  ].filter(([, count]) => count > 0).map(([key, count]) => t(key, { count }))
  notes.push(...supplyNotes)

  const tokens = wallet?.tokens ?? []
  const retryMs = typeof wallet?.marketRetryAt === 'string' ? Date.parse(wallet.marketRetryAt) : NaN
  const retryNote = !forCard && (wallet?.partial || wallet?.volumePartial) && formatMarketRetry(retryMs, language, 'refresh')
  if (wallet?.partial) notes.push(priceWarning(tokens, language, forCard || Boolean(retryNote)))
  if (wallet?.volumePartial) {
    const volume = wallet.volumeCoverage
    const counted = Number.isSafeInteger(volume?.found) && volume.found >= 0 &&
      Number.isSafeInteger(volume.eligible) && volume.found < volume.eligible
    notes.push(counted ? t('volumeCoverage', volume) : t('partialVolume'))
  }
  if (retryNote) notes.push(retryNote)
  let noticeKey = wallet?.partial ? 'missingPrices' : null
  if (wallet?.balancesPartial) noticeKey = noticeKey ? 'limited' : 'incompleteBalances'
  if (wallet?.volumePartial) noticeKey = noticeKey ? 'limited' : 'missingVolume'
  if (omitted?.unavailable > 0 || omitted?.overLimit > 0) noticeKey = noticeKey ? 'limited' : 'unverifiedSupply'
  if (wallet?.truncated) {
    const total = wallet.holdingsCount
    const counted = Array.isArray(wallet.tokens) && Number.isSafeInteger(total) && total > tokens.length
    const countInTitle = counted && !noticeKey && !forCard
    noticeKey = countInTitle ? 'scanCount' : 'limited'
    notes.push(counted && !countInTitle ? t('truncated', { checked: tokens.length, total }) : t('scanStopped'))
  }
  return { limited: noticeKey !== null, noticeKey, notes, hasSupplyOmissions: supplyNotes.length > 0 }
}
