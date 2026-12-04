<script setup>
import { compareSaleSizes, gradeOf, daysOfVolume, exclusionReason, isValidSolanaAddress, marketNumber, POOL_RETURN_TARGET, splitSaleEstimates, SWAP_FEE } from '~/utils/exitmath.js'
import { formatMoney, formatAmount, formatMarketRetry, formatNativeFeeNote, formatPercent, formatPoolSaleLimit, formatSaleAmount, moneyGroups, resultHeading } from '~/utils/display.js'
import { findTokens } from '~/utils/find-tokens.js'
import { currencyLabels, languages, messages, translate } from '~/utils/messages.js'
import { walletCoverage } from '~/utils/wallet-coverage.js'
import { parseRecent, withRecent, RECENT_KEY, shortAddress } from '~/utils/recent-wallets.js'
import { linkedSalePortion, practiceSearch, stopWalletHistory, updateWalletHistory, walletPageFromSearch, walletSearch } from '~/utils/wallet-link.js'
import { parseWalletInput } from '~/utils/wallet-input.js'
import { USDC_MINT } from '~/utils/jupiter-quote.js'
import { WalletLookup } from '~/utils/wallet-lookup.js'
import { loadTokenDetails } from '~/utils/token-details.js'
import { saveResultCard } from '~/utils/result-card.js'
import { downloadWalletCsv } from '~/utils/wallet-csv.js'
import TradingVolume from '~/components/TradingVolume.vue'
import PoolComparison from '~/components/PoolComparison.vue'
import TokenSaleAmount from '~/components/TokenSaleAmount.vue'
import WalletCheckComparison from '~/components/WalletCheckComparison.vue'
import { makePracticeWallet } from '~/demo/practice-wallet.js'
import sample from '~/demo/wallet.json'

const SAMPLES = [
  { letter: 'A', address: '6QJzieMYfp7yr3EdrePaQoG3Ghxs2wM98xSLRu8Xh56U' },
  { letter: 'B', address: '4gtnFprfzM2CRtRZeh8BuscNFTKvkvF4Cfzb1uneuAJs' },
  { letter: 'C', address: 'E9LBfA9FkqXnNF86WqN4fQJmDNUEevJruvGUJ1tPDA8E' },
]
const GRADES = [
  ['paper', 'gradePaper'], ['hard', 'gradeHard', 'hardBody'],
  ['exchange', 'gradeExchange', 'exchangeBody'], ['haircut', 'gradeHaircut', 'haircutBody'],
  ['cash', 'gradeCash', 'cashBody'], ['nomarket', 'gradeMissing', 'missingBody'],
]
const DUST = 1

const language = ref('en')
const t = (key, values) => translate(language.value, key, values)
useHead(() => ({
  title: t('pageTitle'),
  htmlAttrs: { lang: languages[language.value].locale },
  meta: [{ name: 'description', content: t('intro') }],
}))

const input = ref('')
const lookup = reactive(new WalletLookup((address, signal) => $fetch(`/api/wallet/${address}`, { retry: 0, signal })))
const { wallet, loading, error } = toRefs(lookup)
const practice = computed(() => wallet.value?.practice === true)
const addressInput = ref(null)
const stopButton = ref(null)
const stoppedWallet = ref(null)
const resultTitle = ref(null)
const invalidAddress = ref(false)
const connecting = ref(false)
const rateNote = ref('')
const ratesLoading = ref(false)
const rateRetryAt = ref(null)
const rateStatus = computed(() => {
  if (ratesLoading.value) return t('ratesLoading')
  const retry = formatMarketRetry(rateRetryAt.value, language.value, 'retryRates')
  return [t(rateNote.value), retry].filter(Boolean).join(' ')
})
const currencySelect = ref(null)
const rates = ref({ usd: 1 })
const currency = ref('usd')
const display = computed(() => practice.value
  ? { currency: 'usd', rates: { usd: 1 } }
  : { currency: currency.value, rates: rates.value })
const portion = ref(1)
const open = ref({})
const details = ref({})
const showAll = ref({})
const tokenQuery = ref('')
const tokenSearchInput = ref(null)
const actionMessage = ref('')
const recent = ref([])
const recentMessage = ref('')

let savedCurrency
let ratesRequested = false
async function loadRates(retryButton) {
  if (ratesLoading.value || (ratesRequested && !retryButton)) return
  ratesRequested = true
  ratesLoading.value = true
  rateRetryAt.value = null
  try {
    const reply = await $fetch(retryButton ? '/api/rates?retry=1' : '/api/rates', { retry: 0 })
    if (reply?.rates?.usd !== 1) throw new Error('Missing USD reference')
    const available = { ...rates.value }
    for (const code of Object.keys(currencyLabels)) {
      const rate = reply.rates[code]
      if (Number.isFinite(rate) && rate > 0) available[code] = rate
    }
    rates.value = available
    if (savedCurrency && Object.hasOwn(available, savedCurrency)) currency.value = savedCurrency
    if (Object.keys(available).length < Object.keys(currencyLabels).length) {
      rateNote.value = 'ratesPartial'
    } else {
      rateNote.value = retryButton ? 'ratesReady' : ''
      if (retryButton?.closest('details')?.contains(document.activeElement)) currencySelect.value?.focus()
    }
  } catch (error) {
    if ((error?.response?.status ?? error?.statusCode) === 429) {
      rateRetryAt.value = error.data?.data?.retryAt ?? error.data?.retryAt
    }
    rateNote.value = Object.keys(rates.value).length > 1 ? 'ratesRetryFailed' : 'ratesFailed'
  } finally {
    ratesLoading.value = false
  }
}

onMounted(() => {
  try {
    const lang = localStorage.getItem('exitcheck:language')
    if (Object.hasOwn(languages, lang)) language.value = lang
    savedCurrency = localStorage.getItem('exitcheck:currency')
    recent.value = parseRecent(localStorage.getItem(RECENT_KEY))
  } catch {}
  window.addEventListener('popstate', restorePage)
  restorePage()
})
onBeforeUnmount(() => {
  window.removeEventListener('popstate', restorePage)
  lookup.reset()
})

function restorePage(event) {
  const page = walletPageFromSearch(location.search)
  if (page.view === 'practice') return startPractice(page.portion)
  if (page.view === 'wallet') {
    loadRates()
    lookup.reset()
    input.value = page.address
    return check(page.address, page.portion)
  }
  return showHome(event?.type === 'popstate')
}

watch(language, lang => { try { localStorage.setItem('exitcheck:language', lang) } catch {} })
watch(currency, c => { try { localStorage.setItem('exitcheck:currency', c) } catch {} })
watch([portion, currency], () => { actionMessage.value = '' })
watch(wallet, (result, previous) => {
  open.value = {}
  showAll.value = {}
  details.value = {}
  if (!result || result.practice || result.address !== previous?.address) tokenQuery.value = ''
}, { flush: 'sync' })

function selectPortion(size) {
  portion.value = size
  updateWalletHistory(window, practice.value ? practiceSearch(size) : walletSearch(wallet.value.address, size))
}

function remember(address) {
  recent.value = withRecent(recent.value, address)
  try {
    const updated = withRecent(parseRecent(localStorage.getItem(RECENT_KEY)), address)
    localStorage.setItem(RECENT_KEY, JSON.stringify(updated))
    recent.value = updated
  } catch {}
}

function clearRecent() {
  recent.value = []
  try {
    localStorage.removeItem(RECENT_KEY)
    recentMessage.value = 'cleared'
  } catch { recentMessage.value = 'clearFailed' }
  addressInput.value?.focus()
}

async function check(addr, linkedSize) {
  // Only the home form takes explorer links. Saved links and wallet providers supply plain addresses.
  const parsed = addr === undefined ? parseWalletInput(input.value) : { address: addr.trim() }
  const address = parsed.address
  input.value = address ?? input.value.trim()
  connecting.value = false
  invalidAddress.value = !isValidSolanaAddress(address)
  if (invalidAddress.value) {
    lookup.reset()
    error.value = parsed.error ?? 'addressError'
    const id = lookup.requestId
    await nextTick()
    if (id === lookup.requestId) addressInput.value?.focus()
    return
  }
  const refreshing = wallet.value?.address === address
  const retrySize = stoppedWallet.value?.address === address ? stoppedWallet.value.portion : undefined
  if (!refreshing) portion.value = linkedSize ?? retrySize ?? linkedSalePortion(location.search, address)
  stoppedWallet.value = null
  updateWalletHistory(window, walletSearch(address, portion.value))
  const pending = lookup.check(address)
  if (!refreshing) nextTick(() => stopButton.value?.focus())
  actionMessage.value = ''
  recentMessage.value = ''
  const id = await pending
  if (id !== lookup.requestId) return
  if (!error.value) {
    if (!wallet.value.tokenProgramAccount) remember(address)
    if (refreshing) actionMessage.value = 'checkedAt'
  }
  if (!refreshing) {
    await nextTick()
    const target = wallet.value ? resultTitle.value : addressInput.value
    if (id === lookup.requestId) target?.focus()
  }
}

async function stopCheck() {
  if (!loading.value) return
  lookup.reset(wallet.value)
  if (wallet.value) {
    actionMessage.value = 'refreshStoppedAt'
    return
  }
  stoppedWallet.value = { address: input.value, portion: portion.value }
  // Reloading or revisiting this entry should not restart the stopped check.
  stopWalletHistory(window)
  await nextTick()
  addressInput.value?.focus()
}

async function connectPhantom() {
  error.value = ''
  const provider = window?.phantom?.solana || window?.solana
  if (!provider?.isPhantom) {
    error.value = 'phantomMissing'
    return
  }
  const id = ++lookup.requestId
  connecting.value = true
  try {
    const res = await provider.connect()
    if (id !== lookup.requestId) return
    check(res.publicKey.toString())
  } catch {
    if (id === lookup.requestId) error.value = 'phantomError'
  } finally { if (id === lookup.requestId) connecting.value = false }
}

async function startPractice(size = 1) {
  stoppedWallet.value = null
  updateWalletHistory(window, practiceSearch(size))
  lookup.reset(makePracticeWallet(sample))
  details.value = sample.poolDetails
  portion.value = size
  connecting.value = false
  invalidAddress.value = false
  actionMessage.value = ''
  recentMessage.value = ''
  await nextTick()
  resultTitle.value?.focus()
}

function reset() {
  updateWalletHistory(window, '')
  return showHome(true)
}

async function showHome(focusAddress) {
  stoppedWallet.value = null
  lookup.reset()
  connecting.value = false
  invalidAddress.value = false
  input.value = ''
  actionMessage.value = ''
  recentMessage.value = ''
  loadRates()
  if (focusAddress) {
    await nextTick()
    addressInput.value?.focus()
  }
}

function money(usd, opts = {}) {
  return formatMoney(usd, display.value.currency, display.value.rates, opts.compact, language.value)
}
const num = n => formatAmount(n, language.value)
const pct = n => formatPercent(n, language.value)

const saleSizes = computed(() => compareSaleSizes(wallet.value?.tokens || []))
const hasWalletSaleSizes = computed(() => saleSizes.value.some(sale => sale.included || sale.summary.excludedPricedCount))
const selectedSale = computed(() => saleSizes.value.find(sale => sale.portion === portion.value))
const summary = computed(() => selectedSale.value.summary)
const rows = computed(() => (wallet.value?.tokens || []).map((token, index) => {
  const exit = summary.value.exits[index]
  const name = token.name === messages.en.unknownToken ? t('unknownToken') : token.name
  return { ...token, name, exit, saleAmount: formatSaleAmount(exit, token.decimals, language.value),
    splits: splitSaleEstimates(token, portion.value), grade: gradeOf(token, exit),
    directQuote: exit.via === 'dex' && exit.quotedUsd === exit.received }
}))
const methodRows = computed(() => summary.value.proceedsByMethod.map(row => ({
  method: row.method, label: t(row.method), count: num(row.count), amount: money(row.receivedUsd),
})))
const sizeCoverageNote = computed(() => saleSizes.value.some(sale => sale.included !== selectedSale.value.included)
  ? t('sizeCoverage', { checked: rows.value.length }) : undefined)
const searching = computed(() => !!tokenQuery.value.trim())
const matches = computed(() => findTokens(rows.value, tokenQuery.value))
function clearTokenSearch() {
  tokenQuery.value = ''
  tokenSearchInput.value?.focus()
}
const groups = computed(() =>
  GRADES.map(([id, title, blurb]) => {
    const items = matches.value.filter(r => r.grade === id)
    const visible = searching.value || showAll.value[id] ? items : items.filter((r, i) => i < 3 || r.exit.value >= DUST)
    return { id, title: t(title), blurb, items, visible, ...summary.value.byGrade[id] }
  }).filter(g => g.items.length),
)
const included = computed(() => selectedSale.value.included)
const scan = computed(() => walletCoverage(wallet.value, language.value))
const heading = computed(() => resultHeading(wallet.value, language.value))
const accountSolExcluded = computed(() => wallet.value?.stakeAccountLamports != null || !!wallet.value?.tokenProgramAccount)
const nativeFeeNote = computed(() => wallet.value?.tokens.length && !accountSolExcluded.value
  ? formatNativeFeeNote(wallet.value.nativeLamports, language.value) : '')
const emptyReason = computed(() => {
  if (included.value) return ''
  if (saleSizes.value.some(sale => sale.portion > portion.value && sale.included)) return 'noneAtSize'
  if (rows.value.length) return rows.value.every(r => r.nonTransferable) ? 'noneTransferable' : 'noData'
  if (scan.value.hasSupplyOmissions || (accountSolExcluded.value && !wallet.value.balancesPartial)) return 'emptyAfterSupply'
  return wallet.value?.balancesPartial ? 'emptyPartial' : 'empty'
})
const coverage = computed(() => t('coverage', { included: included.value, checked: rows.value.length }))
const excludedListedNote = computed(() => summary.value.excludedPricedCount
  ? t('excludedListed', { count: summary.value.excludedPricedCount, amount: money(summary.value.excludedListedUsd) })
  : '')
const includesExchange = computed(() => summary.value.byGrade.exchange.count > 0)
const headlineFigures = computed(() => {
  const groups = value => moneyGroups(value, display.value.currency, display.value.rates, language.value)
  return [
    {
      kind: 'listed',
      label: portion.value === 1 ? t('listedFull')
        : t(summary.value.rounded ? 'listedRounded' : 'listedPart', { share: pct(portion.value) }),
      amount: groups(summary.value.paper),
    },
    {
      kind: includesExchange.value ? 'exchange' : 'sale',
      label: t(includesExchange.value ? 'saleNowWithExchanges' : 'saleNow'),
      amount: groups(summary.value.real),
    },
  ]
})
function gapValues(options) {
  return { amount: money(summary.value.gap, options), percent: pct(summary.value.gapPct) }
}
const exchangeNote = computed(() => includesExchange.value
  ? t('exchangeIncluded', { amount: money(summary.value.byGrade.exchange.real, { compact: true }) }) : '')
const localTime = stamp => new Date(stamp).toLocaleString(languages[language.value].locale, { timeZoneName: 'shortOffset' })
const checkedTime = computed(() => wallet.value?.fetchedAt ? localTime(wallet.value.fetchedAt) : '')
const oldestPriceNote = computed(() => {
  let oldest = null
  for (const row of rows.value) {
    if (row.exit.via === 'none') continue
    // Older responses lack the receipt time. Only label a complete set of included prices.
    if (!row.priceReceivedAt) return ''
    if (!oldest || row.priceReceivedAt < oldest) oldest = row.priceReceivedAt
  }
  return oldest ? t('oldestPriceReceived', { time: localTime(oldest) }) : ''
})
const source = computed(() => {
  const name = wallet.value?.source
  if (name === 'CoinGecko public endpoints (no key set)') return t('publicSource')
  return name === 'CoinGecko API (Demo key)' ? 'CoinGecko API (Demo)' : name
})

function quoteReason(r) {
  const amount = money(r.exit.quotedUsd)
  const rawAmount = r.quote.outAmount
  const quote = typeof rawAmount === 'string' && /^\d{1,20}$/.test(rawAmount)
    ? t('quoteOutput', { usdc: formatSaleAmount({ rawAmount }, 6, language.value), amount })
    : t('reasonQuote', { amount })
  if (r.directQuote) return quote
  const note = r.exit.via === 'exchange'
    ? t('quoteExchange', { amount: money(r.exit.received) })
    : t('quoteCap', { amount: money(r.exit.value) })
  return quote + ' ' + note
}

function reason(r) {
  const excluded = exclusionReason(r, r.exit, portion.value, practice.value)
  if (excluded) return t(excluded)
  const smallerThanQuote = portion.value < 1 && marketNumber(r.quote?.receivedUsd) !== null
  if (r.exit.quotedUsd != null) return quoteReason(r)
  if (r.exit.via === 'exchange') return t('reasonExchange', { amount: money(r.exit.onchainReceived) })
  if (smallerThanQuote) return t('reasonSmaller')
  if (r.reserveUsd === 0) return t('reasonZero')
  const days = daysOfVolume(r.exit.value, r.volume24hUsd)
  if (days === Infinity) return t('reasonNoTrades')
  if (days >= 1) return t('reasonLarge')
  return t('reasonPool', { amount: money(r.reserveUsd, { compact: true }) })
}

const tokenKey = r => r.mint + (r.native ? ':native' : '')
const isOpen = r => !!open.value[tokenKey(r)]
function toggle(r) {
  const key = tokenKey(r)
  open.value[key] = isOpen(r) ? null : { splitSales: false }
  if (open.value[key] && !practice.value) loadTokenDetails(details.value, r.mint, $fetch)
}

// A sale-size change can move this token into another group and replace its DOM.
function rememberSplitPanel(r, panel) {
  const state = open.value[tokenKey(r)]
  if (state && panel.isConnected) state.splitSales = panel.open
}

const retryLabels = { both: 'retryTokenDetails', pools: 'retryPools', checks: 'retryChecks' }
const detailErrors = { both: 'detailFailed', pools: 'poolsFailed', checks: 'checksFailed' }
function detailStatus(detail) {
  if (detail.loading) return 'detailLoading'
  return detailErrors[detail.retryPart] ?? (detail.recovered ? 'detailsUpdated' : null)
}
function retryDetails(mint, button) {
  if (details.value[mint]?.loading) return
  // Keep keyboard focus in the detail panel when a successful retry removes the button.
  if (button === document.activeElement) document.getElementById('detail-status-' + mint)?.focus()
  loadTokenDetails(details.value, mint, $fetch)
}

async function openGapToken(token) {
  tokenQuery.value = token.mint
  if (!isOpen(token)) toggle(token)
  await nextTick()
  document.getElementById('token-' + token.mint)?.focus()
}

function safetyChips(s) {
  if (!s) return []
  const chips = []
  if (s.mintAuthority === 'no' || s.mintAuthority === false) chips.push({ ok: true, text: t('noMint') })
  if (s.mintAuthority === 'yes' || s.mintAuthority === true || isValidSolanaAddress(s.mintAuthority)) chips.push({ ok: false, text: t('canMint') })
  if (s.freezeAuthority === 'no' || s.freezeAuthority === false) chips.push({ ok: true, text: t('noFreeze') })
  if (s.freezeAuthority === 'yes' || s.freezeAuthority === true || isValidSolanaAddress(s.freezeAuthority)) chips.push({ ok: false, text: t('canFreeze') })
  if (s.honeypot === 'yes' || s.honeypot === true) chips.push({ ok: false, text: t('flagged') })
  if (s.top10Pct != null && s.top10Pct <= 100) chips.push({ text: t('topHolders', { share: pct(s.top10Pct / 100) }) })
  if (s.holders != null) chips.push({ text: t('holders', { count: num(s.holders) }) })
  if (s.gtScore != null && s.gtScore <= 100) chips.push({ text: t('score', { score: num(s.gtScore) }) })
  return chips
}

async function copyLink() {
  const id = lookup.requestId
  const size = portion.value
  try {
    await navigator.clipboard.writeText(location.href)
    if (id === lookup.requestId && size === portion.value) actionMessage.value = 'copied'
  } catch { if (id === lookup.requestId && size === portion.value) actionMessage.value = 'copyFailed' }
}

function saveCsv() {
  try {
    downloadWalletCsv(wallet.value, selectedSale.value)
    actionMessage.value = 'csvReady'
  } catch { actionMessage.value = 'csvFailed' }
}

function saveCard() {
  try {
    const { limited, notes } = walletCoverage(wallet.value, language.value, { forCard: true })
    saveResultCard({
      practice: practice.value, tokenProgramAccount: !!wallet.value.tokenProgramAccount, address: wallet.value.address,
      language: language.value, currency: display.value.currency,
      share: pct(portion.value), rounded: summary.value.rounded, listed: money(summary.value.paper), estimated: money(summary.value.real),
      onchain: includesExchange.value ? money(summary.value.onchainReceived) : null,
      methodRows: methodRows.value,
      empty: emptyReason.value && t(emptyReason.value === 'noData' ? 'cardNoData' : emptyReason.value),
      limited, coverage: coverage.value, coverageNotes: notes,
      excludedListedNote: excludedListedNote.value, nativeFeeNote: nativeFeeNote.value,
      refreshFailed: !!error.value,
      difference: summary.value.gap > 0 ? t(includesExchange.value ? 'exchangeDifference' : 'difference', gapValues({ compact: true })) : '',
      exchange: exchangeNote.value, time: checkedTime.value, oldestPriceNote: oldestPriceNote.value,
    })
    actionMessage.value = 'cardReady'
  } catch { actionMessage.value = 'cardFailed' }
}
</script>

<template>
  <div class="page">
    <header class="top">
      <a class="brand" href="/" @click.prevent="reset"><span class="logo" aria-hidden="true">EX</span> ExitCheck</a>
      <div class="settings">
        <label class="cur">{{ t('language') }}
          <select v-model="language">
            <option v-for="(item, code) in languages" :key="code" :value="code" :lang="item.locale">{{ item.name }}</option>
          </select>
        </label>
        <label v-if="!practice" class="cur">{{ t('currency') }}
          <select ref="currencySelect" v-model="currency" @change="savedCurrency = null">
            <option v-for="(label, code) in currencyLabels" :key="code" :value="code" :disabled="!rates[code]">{{ label }}</option>
          </select>
        </label>
      </div>
    </header>
    <main :class="{ result: wallet }">
      <template v-if="wallet">
        <h1 ref="resultTitle" tabindex="-1">{{ heading.title }}</h1>
        <div v-if="included" class="sale-summary">
          <WalletTotals :figures="headlineFigures" />
          <p v-if="summary.gap !== null" class="sale-gap">{{ t('difference', gapValues()) }}</p>
          <div v-if="summary.paper > 0 && summary.gapPct !== null" class="gap-bar" aria-hidden="true">
            <span :style="{ width: summary.gapPct * 100 + '%' }"></span>
          </div>
        </div>
        <p v-else class="empty">{{ t(emptyReason) }}</p>
        <fieldset v-if="hasWalletSaleSizes" class="sale-sizes" :aria-description="sizeCoverageNote">
          <legend>{{ t('portion') }}</legend>
          <div class="size-options">
            <label v-for="sale in saleSizes" :key="sale.portion" :class="{ selected: portion === sale.portion }">
              <input :id="'size-choice-' + sale.portion" type="radio" name="sale-size" :value="sale.portion"
                :checked="portion === sale.portion" :aria-label="pct(sale.portion)" @change="selectPortion(sale.portion)"
                :aria-describedby="'size-estimate-' + sale.portion + (sale.included ? ' size-share-' + sale.portion : '')" />
              {{ pct(sale.portion) }}
            </label>
          </div>
        </fieldset>
        <details v-if="hasWalletSaleSizes" class="size-comparison">
          <summary>{{ t('compareSizes') }}</summary>
          <div id="size-help">
            <p>{{ t('sizeHelp') }}</p>
            <p v-if="saleSizes.some(s => s.summary.rounded)">{{ t('sizeUnits') }}</p>
            <p v-if="sizeCoverageNote" id="size-coverage">{{ sizeCoverageNote }}</p>
            <p v-else-if="included < rows.length">{{ coverage }}</p>
          </div>
          <table aria-describedby="size-help">
            <caption class="sr">{{ t('compareSizes') }}</caption>
            <thead><tr>
              <th scope="col">{{ t('saleSize') }}</th>
              <th scope="col">{{ t('saleValue') }}</th>
              <th scope="col">{{ t('shareOfListed') }}</th>
            </tr></thead>
            <tbody>
              <tr v-for="sale in saleSizes" :key="sale.portion" :class="{ selected: portion === sale.portion }">
                <th scope="row">
                  <label :for="'size-choice-' + sale.portion">{{ pct(sale.portion) }}</label>
                </th>
                <td :id="'size-estimate-' + sale.portion" :colspan="sale.included ? 1 : 2">
                  {{ sale.included ? money(sale.summary.real, { compact: true }) : t('noEstimate') }}
                  <small v-if="sale.summary.byGrade.exchange.count">{{ t('withExchanges') }}</small>
                  <small v-if="sizeCoverageNote">{{ t('sizeIncluded', { included: sale.included }) }}</small>
                </td>
                <td v-if="sale.included" :id="'size-share-' + sale.portion">
                  {{ pct(sale.shareOfListed) }}<span class="sr"> {{ t('shareOfListed') }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </details>
        <div class="who">
          <span>{{ heading.label }}<template v-if="!included || wallet.holdingsCount !== rows.length"> · {{ t('holdings', { count: wallet.holdingsCount }) }}</template></span>
          <div class="actions" role="group" :aria-label="t('walletActions')">
            <button type="button" class="link download" :aria-label="t('saveCard')" :title="t('saveCard')" @click="saveCard">PNG</button>
            <button v-if="wallet.tokens.length" type="button" class="link download" :aria-label="t('saveCsv')" :title="t('saveCsv')" @click="saveCsv">CSV</button>
            <button v-if="!practice" type="button" class="link" :aria-label="t('copy')" :title="t('copy')" @click="copyLink">{{ t('copyShort') }}</button>
            <button v-if="!practice" type="button" class="link" :aria-label="loading ? t('stopCheck') : undefined"
              @click="loading ? stopCheck() : check(wallet.address)">{{ t(loading ? 'stopShort' : 'refresh') }}</button>
            <button type="button" class="link" @click="reset">{{ t('another') }}</button>
          </div>
        </div>
        <div role="status" aria-atomic="true">
          <p v-if="loading || error" :class="error ? 'coverage' : 'hint'">
            <template v-if="error === 'busyError'">{{ t('busyError') }} </template>
            {{ t(loading ? 'refreshingAt' : 'refreshFailedAt', { time: checkedTime }) }}
          </p>
          <p v-if="actionMessage">{{ t(actionMessage, { share: pct(portion), time: checkedTime }) }}</p>
        </div>
      </template>
      <template v-if="rateNote && !practice">
        <p v-if="rateNote === 'ratesReady'" id="currency-rate-status" class="hint" role="status">{{ rateStatus }}</p>
        <details v-else class="notice rate-notice">
          <summary>{{ t(Object.keys(rates).length === 1 ? 'ratesUsdOnly' : 'ratesLimited') }} <span class="notice-more">{{ t('noticeDetails') }}</span></summary>
          <p id="currency-rate-status" role="status">{{ rateStatus }}</p>
          <button type="button" class="link" aria-describedby="currency-rate-status"
            :aria-disabled="ratesLoading" @click="loadRates($event.currentTarget)">{{ t('retryRates') }}</button>
        </details>
      </template>
      <section v-if="!wallet && !loading" class="hero">
        <h1>{{ t('hero') }}</h1>
        <p class="lede">{{ t('intro') }}</p>
        <form @submit.prevent="check()">
          <label for="wallet-address">{{ t('addressLabel') }}</label>
          <div class="ask">
            <input id="wallet-address" ref="addressInput" v-model="input" autocomplete="off" autocapitalize="none" spellcheck="false"
              :placeholder="t('placeholder')" :aria-invalid="invalidAddress" :aria-describedby="invalidAddress ? 'check-error' : stoppedWallet && !error ? 'check-stopped' : undefined"
              @input="invalidAddress = false; error = ''; stoppedWallet = null" />
            <button type="submit" class="primary">{{ t('check') }}</button>
          </div>
        </form>
        <p v-if="error" id="check-error" class="err" role="alert">{{ t(error) }}</p>
        <p v-else-if="stoppedWallet" id="check-stopped" class="hint" role="status">{{ t('checkStopped') }}</p>
        <div class="or">
          <button type="button" class="link" :disabled="connecting" aria-describedby="phantom-access" @click="connectPhantom">{{ t(connecting ? 'connecting' : 'phantom') }}</button>
          <span id="phantom-access" class="hint">{{ t('readOnly') }}</span>
        </div>
        <div class="or">
          <button type="button" class="link" aria-describedby="practice-data" @click="startPractice()">{{ t('openPractice') }}</button>
          <span id="practice-data" class="hint">{{ t('practiceData') }}</span>
        </div>
        <div class="samples" role="group" aria-labelledby="public-wallets">
          <span id="public-wallets">{{ t('samples') }}</span>
          <button v-for="s in SAMPLES" :key="s.address" type="button" class="link"
            :aria-label="t('sample', { letter: s.letter }) + ' ' + shortAddress(s.address)" @click="check(s.address)">
            {{ s.letter }} <code>{{ shortAddress(s.address) }}</code>
          </button>
        </div>
        <div v-if="recent.length" class="samples recent">
          <span>{{ t('recent') }}</span>
          <button v-for="address in recent" :key="address" type="button" class="link" :title="address" @click="check(address)">{{ shortAddress(address) }}</button>
          <button type="button" class="link" @click="clearRecent">{{ t('clearRecent') }}</button>
        </div>
        <p v-if="recentMessage" class="hint" role="status">{{ t(recentMessage) }}</p>
        <SaleHelp :language="language" />
      </section>
      <section v-if="loading && !wallet" class="loading">
        <div id="lookup-progress" role="status">
          <div class="spinner" aria-hidden="true"></div>
          <p>{{ t('loading') }}</p>
          <small>{{ t('loadingHint') }}</small>
        </div>
        <button ref="stopButton" type="button" class="ghost" aria-describedby="lookup-progress" @click="stopCheck">{{ t('stopCheck') }}</button>
      </section>
      <template v-if="wallet">
        <component :is="scan.limited ? 'details' : 'div'" v-if="scan.notes.length" :key="wallet.address" :class="scan.limited ? 'coverage notice' : 'hint'">
          <summary v-if="scan.limited">
            <strong>{{ t(scan.noticeKey, { checked: wallet.tokens.length, total: wallet.holdingsCount }) }}</strong> <span class="notice-more">{{ t('noticeDetails') }}</span>
          </summary>
          <p v-for="note in scan.notes" :key="note">{{ note }}</p>
          <button v-if="wallet.tokenProgramAccount?.ownerAddress" type="button" class="ghost owner-check"
            :disabled="loading" @click="check(wallet.tokenProgramAccount.ownerAddress, portion)">
            {{ t('checkTokenOwner') }} <code>{{ wallet.tokenProgramAccount.ownerAddress }}</code>
          </button>
        </component>
        <template v-if="included">
          <div class="gap">
            {{ coverage }}
            <dl v-if="includesExchange" class="market-scope">
              <div class="fig solana"><dt>{{ t('solanaOnly') }}</dt><dd>{{ money(summary.onchainReceived) }}</dd></div>
            </dl>
            <span v-if="exchangeNote" class="viaex">{{ exchangeNote }}</span>
            <details class="estimate-methods">
              <summary>{{ t('methodsTitle') }}</summary>
              <table class="pools">
                <caption>{{ t(includesExchange ? 'withExchanges' : 'saleValue') }} · {{ money(summary.real) }}</caption>
                <thead><tr>
                  <th scope="col">{{ t('method') }}</th>
                  <th scope="col">{{ t('methodTokens') }}</th>
                  <th scope="col">{{ t('methodAmount') }}</th>
                </tr></thead>
                <tbody>
                  <tr v-for="row in methodRows" :key="row.method">
                    <th scope="row">{{ row.label }}</th>
                    <td>{{ row.count }}</td>
                    <td>{{ row.amount }}</td>
                  </tr>
                </tbody>
              </table>
            </details>
            <details v-if="summary.gapBreakdown" class="gap-breakdown">
              <summary>{{ t('gapTitle') }}</summary>
              <table class="pools">
                <caption>{{ t('gapBasis') }}</caption>
                <thead><tr>
                  <th scope="col">{{ t('gapToken') }}</th>
                  <th scope="col">{{ t('gapAmount') }}</th>
                  <th scope="col">{{ t('gapShare') }}</th>
                </tr></thead>
                <tbody>
                  <tr v-for="item in summary.gapBreakdown.largest" :key="item.token.mint">
                    <th scope="row">
                      <button class="link" type="button" @click="openGapToken(item.token)"
                        :aria-label="t('openGapToken', { symbol: item.token.symbol, mint: item.token.mint })">{{ item.token.symbol }}</button>
                      <code v-if="rows.some(r => r.mint !== item.token.mint && r.symbol === item.token.symbol)">{{ item.token.mint }}</code>
                    </th>
                    <td>{{ money(item.gapUsd) }}</td>
                    <td>{{ pct(item.gapUsd / summary.gap) }}</td>
                  </tr>
                  <tr v-if="summary.gapBreakdown.otherCount">
                    <th scope="row">{{ t('gapOthers', { count: summary.gapBreakdown.otherCount }) }}</th>
                    <td>{{ money(summary.gapBreakdown.otherUsd) }}</td>
                    <td>{{ pct(summary.gapBreakdown.otherUsd / summary.gap) }}</td>
                  </tr>
                </tbody>
              </table>
            </details>
          </div>
        </template>
        <p v-if="excludedListedNote" class="coverage" aria-live="polite">{{ excludedListedNote }}</p>
        <p v-if="nativeFeeNote" class="hint native-fee-note">{{ nativeFeeNote }}</p>
        <WalletCheckComparison v-if="lookup.previousWallet" :previous="lookup.previousWallet" :latest="wallet"
          :portion="portion" :display="display" :language="language" />
        <SaleHelp :language="language" />
        <div v-if="rows.length" class="token-search" role="search" :aria-label="t('findToken')">
          <label for="token-search">{{ t('findToken') }}</label>
          <p id="token-search-help" class="hint">{{ t('tokenSearchHelp') }}</p>
          <div class="ask">
            <input id="token-search" ref="tokenSearchInput" v-model="tokenQuery" type="search"
              aria-describedby="token-search-help" autocomplete="off" autocapitalize="none" spellcheck="false" />
            <button v-if="tokenQuery" type="button" class="ghost" @click="clearTokenSearch">{{ t('clearTokenSearch') }}</button>
          </div>
          <div role="status">
            <p v-if="searching">{{ t(matches.length ? 'tokenMatches' : 'noTokenMatches', { count: matches.length, total: rows.length }) }}</p>
          </div>
        </div>
        <div v-for="g in groups" :key="g.id" class="group" :class="g.id">
          <div class="ghead">
            <h2><span class="dot" aria-hidden="true"></span>{{ g.title }} <span class="count">{{ g.items.length }}</span></h2>
            <div v-if="!searching && g.id !== 'nomarket' && g.items.length > 1" class="gsum">
              <span>{{ t('listed') }} · {{ money(g.paper, { compact: true }) }}</span>
              <b>{{ t('estimated') }} · {{ money(g.real, { compact: true }) }}</b>
            </div>
          </div>
          <p v-if="g.blurb" class="gblurb">{{ t(g.blurb) }}</p>
          <ul class="rows">
            <li v-for="r in g.visible" :key="r.mint" :class="{ open: isOpen(r) }">
              <button type="button" class="row" :id="'token-' + r.mint" :aria-expanded="isOpen(r)" :aria-controls="isOpen(r) ? 'detail-' + r.mint : undefined" @click="toggle(r)">
                <span class="tok">
                  <img v-if="r.image" :src="r.image" alt="" loading="lazy" width="32" height="32" @error="(e) => (e.target.style.visibility = 'hidden')" />
                  <span v-else class="ph" aria-hidden="true">{{ r.symbol.slice(0, 1) }}</span>
                  <span class="nm">
                    <b>{{ r.symbol }}</b><small>{{ r.saleAmount }} · {{ r.name }}</small>
                    <code v-if="searching">{{ r.mint }}</code>
                  </span>
                </span>
                <span v-if="r.exit.via !== 'none'" class="nums">
                  <span class="shown">{{ t('listed') }} · {{ money(r.exit.value, { compact: true }) }}</span>
                  <span class="get">{{ t('estimated') }} · {{ money(r.exit.received, { compact: true }) }}</span>
                </span>
                <span v-else class="nums">
                  <span v-if="r.exit.excludedListedUsd != null" class="shown">{{ t('listed') }} · {{ money(r.exit.excludedListedUsd, { compact: true }) }}</span>
                  <span>{{ t(r.nonTransferable ? 'nonTransferable' : 'noEstimate') }}</span>
                </span>
                <span class="chev" aria-hidden="true">›</span>
              </button>
              <div v-if="isOpen(r)" :id="'detail-' + r.mint" class="detail">
                <p class="why">{{ reason(r) }}</p>
                <p v-if="r.exit.sharedExchangeCount">{{ t('sharedExchangeVolume', { count: r.exit.sharedExchangeCount }) }}</p>
                <p v-if="r.mintSupply">{{ t('mintSupply', { supply: formatSaleAmount({ rawAmount: r.mintSupply }, 0, language) }) }}</p>
                <p v-if="r.exit.via !== 'none'" class="basis">
                  <span class="tag" :class="{ live: r.directQuote }">{{ t(r.directQuote ? 'quote' : 'estimated') }}</span>
                  {{ t('basis', { money: money(r.exit.received), amount: r.saleAmount, symbol: r.symbol }) }}
                </p>
                <TokenSaleAmount :token="r" :display="display" :language="language" :live="!practice" />
                <section v-if="!r.nonTransferable" class="pool-sale-limit">
                  <h3>{{ t('poolLimitTitle', { target: pct(POOL_RETURN_TARGET) }) }}</h3>
                  <p><strong>{{ formatPoolSaleLimit(r, language) }}</strong></p>
                  <p class="hint">{{ t('poolLimitBasis', { fee: pct(SWAP_FEE) }) }}</p>
                </section>
                <TradingVolume v-if="!r.nonTransferable" :token="r" :sale="r.exit" :display="display" :language="language" />
                <details v-if="!r.nonTransferable && !r.exit.belowUnit" class="split-sales"
                  :open="open[tokenKey(r)].splitSales" @toggle="rememberSplitPanel(r, $event.currentTarget)">
                  <summary><h3>{{ t('splitTitle') }}</h3></summary>
                  <template v-if="r.splits">
                    <table class="pools">
                      <caption>{{ t('splitTotal', { amount: r.saleAmount, symbol: r.symbol }) }}</caption>
                      <thead><tr>
                        <th scope="col">{{ t('splitCount') }}</th>
                        <th scope="col">{{ t('splitNoRecovery') }}</th>
                        <th scope="col">{{ t('splitFullRecovery') }}</th>
                      </tr></thead>
                      <tbody>
                        <tr v-for="sale in r.splits" :key="sale.count">
                          <th scope="row">{{ sale.count === 1 ? t('once') : t('parts', { count: sale.count }) }}</th>
                          <td v-if="sale.tooFewUnits" colspan="2">{{ t('splitTooSmall') }}</td>
                          <template v-else>
                            <td>{{ money(sale.withoutRecovery) }}</td>
                            <td>{{ money(sale.received) }}</td>
                          </template>
                        </tr>
                      </tbody>
                    </table>
                    <p v-if="r.splits.some(sale => sale.uneven)" class="hint">{{ t('splitUnits') }}</p>
                    <p class="hint">{{ t('splitLimit') }}</p>
                    <p class="hint">{{ t('splitModel') }}</p>
                  </template>
                  <p v-else>{{ t('splitMissing') }}</p>
                </details>
                <template v-if="details[r.mint]">
                  <ul v-if="safetyChips(details[r.mint].safety).length" class="chips" :aria-label="t('tokenChecks')">
                    <li v-for="c in safetyChips(details[r.mint].safety)" :key="c.text" :class="{ good: c.ok === true, bad: c.ok === false }">{{ c.text }}</li>
                  </ul>
                  <p v-else-if="!practice && details[r.mint].safety" class="dl">{{ t('noChecks') }}</p>
                  <PoolComparison v-if="details[r.mint].pools?.length" :pools="details[r.mint].pools" :token="r"
                    :sale="r.exit" :display="display" :language="language" :portion="portion"
                    :show-size-control="!hasWalletSaleSizes" @select-portion="selectPortion" />
                  <p v-else-if="details[r.mint].pools" class="dl">{{ t('noPools') }}</p>
                  <div v-if="!practice && detailStatus(details[r.mint])" class="dl detail-retry">
                    <span :id="'detail-status-' + r.mint" role="status" tabindex="-1">{{ t(detailStatus(details[r.mint])) }}</span>
                    <button v-if="details[r.mint].retryPart" type="button" class="link"
                      :aria-disabled="!!details[r.mint].loading" @click="retryDetails(r.mint, $event.currentTarget)">
                      {{ t(retryLabels[details[r.mint].retryPart]) }}
                    </button>
                  </div>
                </template>
                <div class="facts">
                  <span>{{ t('price') }} · {{ money(r.priceUsd) }}
                    <time v-if="!practice && r.priceReceivedAt" :datetime="r.priceReceivedAt">{{ t('priceReceived', { time: localTime(r.priceReceivedAt) }) }}</time>
                  </span>
                  <span>{{ t('allPools') }} · {{ money(r.reserveUsd, { compact: true }) }}</span>
                </div>
                <div v-if="!practice" class="links">
                  <a :href="`https://www.geckoterminal.com/solana/tokens/${r.mint}`" target="_blank" rel="noopener">{{ t('marketLink') }}</a>
                  <a v-if="r.hasMarket && !r.nonTransferable && r.mint !== USDC_MINT" :href="`https://jup.ag/swap?sell=${r.mint}&buy=${USDC_MINT}`" target="_blank" rel="noopener">{{ t('quoteLink') }}</a>
                  <code>{{ r.mint }}</code>
                </div>
              </div>
            </li>
          </ul>
          <button v-if="g.items.length > g.visible.length" type="button" class="more" @click="showAll = { ...showAll, [g.id]: true }">{{ t('showAll', { count: g.items.length }) }}</button>
        </div>
        <p v-if="!practice" class="note">{{ t('limits') }}</p>
      </template>
    </main>
    <footer v-if="!practice">
      <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">{{ t('credit') }}</a>
      <span v-if="wallet">{{ t('checkedAt', { time: checkedTime }) }} · {{ source }}</span>
      <span v-if="oldestPriceNote">{{ oldestPriceNote }}</span>
    </footer>
  </div>
</template>
