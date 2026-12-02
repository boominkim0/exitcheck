<script setup>
import { exitForPortion, gradeOf, summarize, daysOfVolume, isValidSolanaAddress } from '~/utils/exitmath.js'

const SAMPLES = [
  { label: 'Memecoin whale', address: '6QJzieMYfp7yr3EdrePaQoG3Ghxs2wM98xSLRu8Xh56U' },
  { label: 'Tokenized-stock trader', address: '4gtnFprfzM2CRtRZeh8BuscNFTKvkvF4Cfzb1uneuAJs' },
  { label: 'Stocks and stablecoins', address: 'E9LBfA9FkqXnNF86WqN4fQJmDNUEevJruvGUJ1tPDA8E' },
]

const GRADE_COPY = {
  cash: { title: 'Sells like cash', blurb: 'Plenty of buyers. You would get almost exactly what your wallet shows.' },
  haircut: { title: 'Sells at a small discount', blurb: 'There are buyers, but a sale this size would push the price down a little.' },
  exchange: { title: 'Needs an exchange to sell well', blurb: 'On Solana alone there are not enough buyers, but these tokens also trade on big exchanges. To get this price you would first have to move them to an exchange account.' },
  hard: { title: 'Hard to sell at this size', blurb: 'Not enough buyers for the amount you hold. Selling it all at once would cost you a big chunk.' },
  paper: { title: 'Mostly paper value', blurb: 'A price shows on screen, but almost no money is waiting to buy. You would get a small fraction, or nothing.' },
  nomarket: { title: 'No market found', blurb: 'No price and no trading pool. These are often spam airdrops. They count as zero. Do not click links inside them.' },
}

const CURRENCY_LABELS = { usd: 'USD $', eur: 'EUR €', gbp: 'GBP £', krw: 'KRW ₩', jpy: 'JPY ¥', cad: 'CAD $', aud: 'AUD $', brl: 'BRL R$', inr: 'INR ₹', ngn: 'NGN ₦', php: 'PHP ₱', myr: 'MYR RM', try: 'TRY ₺', idr: 'IDR Rp', vnd: 'VND ₫' }

const input = ref('')
const loading = ref(false)
const loadStep = ref(0)
const error = ref('')
const wallet = ref(null)
const rates = ref({ usd: 1 })
const currency = ref('usd')
const portion = ref(1)
const open = ref({})
const details = ref({})
const showAll = ref({})
const copied = ref(false)
let stepTimer = null

const LOAD_STEPS = ['Reading the wallet on Solana…', 'Pricing every token with CoinGecko…', 'Asking the market for live sell quotes…']

onMounted(async () => {
  try {
    const saved = localStorage.getItem('exitcheck:currency')
    if (saved && CURRENCY_LABELS[saved]) currency.value = saved
  } catch {}
  $fetch('/api/rates').then((r) => { rates.value = r.rates }).catch(() => {})
  const w = new URLSearchParams(location.search).get('w')
  if (w) { input.value = w; check() }
})

watch(currency, (c) => { try { localStorage.setItem('exitcheck:currency', c) } catch {} })

async function check(addr) {
  const address = (addr || input.value || '').trim()
  input.value = address
  error.value = ''
  if (!isValidSolanaAddress(address)) {
    error.value = 'That does not look like a Solana wallet address. It should be 32 to 44 letters and numbers.'
    return
  }
  loading.value = true
  wallet.value = null
  open.value = {}
  showAll.value = {}
  portion.value = 1
  loadStep.value = 0
  clearInterval(stepTimer)
  stepTimer = setInterval(() => { if (loadStep.value < LOAD_STEPS.length - 1) loadStep.value++ }, 2500)
  try {
    wallet.value = await $fetch(`/api/wallet/${address}`)
    history.replaceState(null, '', `?w=${address}`)
  } catch (e) {
    error.value = e?.data?.statusMessage || e?.statusMessage || 'Something went wrong while reading this wallet. Please try again in a moment.'
  } finally {
    clearInterval(stepTimer)
    loading.value = false
  }
}

async function connectPhantom() {
  error.value = ''
  const provider = window?.phantom?.solana || window?.solana
  if (!provider?.isPhantom) {
    error.value = 'Phantom wallet was not found in this browser. You can paste any wallet address instead — nothing needs to be signed.'
    return
  }
  try {
    const res = await provider.connect()
    check(res.publicKey.toString())
  } catch {
    error.value = 'The wallet connection was cancelled.'
  }
}

function reset() {
  wallet.value = null
  input.value = ''
  error.value = ''
  history.replaceState(null, '', location.pathname)
}

const rate = computed(() => rates.value[currency.value] || 1)

function money(usd, opts = {}) {
  const v = (usd || 0) * rate.value
  const abs = Math.abs(v)
  const cur = currency.value.toUpperCase()
  const noDecimals = ['KRW', 'JPY', 'VND', 'IDR'].includes(cur)
  const o = { style: 'currency', currency: cur }
  if (opts.compact && abs >= 100000) { o.notation = 'compact'; o.maximumFractionDigits = 2 }
  else if (noDecimals || abs >= 1000) o.maximumFractionDigits = 0
  else if (abs > 0 && abs < 0.01) o.maximumSignificantDigits = 2
  else o.maximumFractionDigits = 2
  try { return new Intl.NumberFormat('en-US', o).format(v) } catch { return `${v.toFixed(2)} ${cur}` }
}
function num(n) {
  if (n == null) return '—'
  const abs = Math.abs(n)
  if (abs >= 1e9) return (n / 1e9).toFixed(2) + 'B'
  if (abs >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  if (abs >= 1e3) return (n / 1e3).toFixed(1) + 'K'
  if (abs >= 1) return n.toFixed(2)
  return n.toPrecision(3)
}
function pct(x) {
  const v = x * 100
  if (v >= 99.95) return '100%'
  if (v < 0.1) return '0%'
  return (v < 10 ? v.toFixed(1) : v.toFixed(0)) + '%'
}
const short = (a) => a.slice(0, 4) + '…' + a.slice(-4)

const rows = computed(() => {
  if (!wallet.value) return []
  return wallet.value.tokens.map((t) => {
    const e = exitForPortion(t, portion.value)
    return { ...t, exit: e, grade: gradeOf(t, e), live: !!t.quote && portion.value === 1 && e.via === 'dex' }
  })
})
const summary = computed(() => summarize(wallet.value?.tokens || [], portion.value))
const groups = computed(() =>
  // problems first: what is not really there, then what is
  ['paper', 'hard', 'exchange', 'haircut', 'cash', 'nomarket'].map((g) => ({ id: g, ...GRADE_COPY[g], items: rows.value.filter((r) => r.grade === g), ...summary.value.byGrade[g] })).filter((g) => g.items.length),
)

const verdict = computed(() => {
  const s = summary.value
  if (!wallet.value) return ''
  if (s.paper <= 0) return 'We could not find anything in this wallet that can be sold today.'
  if (s.gapPct < 0.01) return 'Good news: what you see is what you would get. Everything here sells close to its shown price.'
  if (s.gapPct < 0.1) return 'Mostly real. A small part of the shown value would be lost on the way out.'
  if (s.gapPct < 0.5) return 'A noticeable part of this wallet only exists on screen. Check the red rows before you count on that money.'
  return 'Most of the number your wallet shows cannot be turned into cash today.'
})

function reason(r) {
  if (!r.hasMarket) return 'No price and no trading pool were found for this token.'
  if (r.stable) return 'A stablecoin. It sells one-to-one.'
  const sold = r.exit.value
  if (r.exit.via === 'exchange') {
    return `Sold straight from your wallet on Solana it would fetch only about ${money(r.exit.onchainReceived, { compact: true })}, because its Solana pools hold just ${money(r.reserveUsd, { compact: true })}. But it trades ${money(r.globalVolume24hUsd, { compact: true })} a day across exchanges, so a sale this size is realistic there.`
  }
  const parts = []
  if (r.reserveUsd <= 0) parts.push('No money is sitting in its trading pools right now.')
  else if (sold > r.reserveUsd / 2) parts.push(`Only ${money(r.reserveUsd, { compact: true })} sits in its trading pools — your holding is ${num(sold / (r.reserveUsd / 2))}× more than buyers could pay for.`)
  else if (r.exit.lossPct >= 0.01) parts.push(`Its trading pools hold ${money(r.reserveUsd, { compact: true })}. Your sale would use up ${pct(sold / (r.reserveUsd / 2))} of the buying power.`)
  else parts.push(`Its trading pools hold ${money(r.reserveUsd, { compact: true })} — far more than you are selling.`)
  const d = daysOfVolume(sold, r.volume24hUsd)
  if (d === Infinity && r.exit.lossPct >= 0.01) parts.push('Nobody traded it in the last 24 hours.')
  else if (d >= 1) parts.push(`That is ${d >= 100 ? 'over 100' : num(d)} days of its normal trading volume.`)
  return parts.join(' ')
}

async function toggle(r) {
  const k = r.mint + (r.native ? ':native' : '')
  open.value = { ...open.value, [k]: !open.value[k] }
  if (open.value[k] && r.hasMarket && !details.value[r.mint]) {
    details.value = { ...details.value, [r.mint]: { loading: true } }
    try {
      const d = await $fetch(`/api/token/${r.mint}`)
      details.value = { ...details.value, [r.mint]: d }
    } catch {
      details.value = { ...details.value, [r.mint]: { failed: true } }
    }
  }
}
const isOpen = (r) => !!open.value[r.mint + (r.native ? ':native' : '')]

function safetyChips(s) {
  if (!s) return []
  const chips = []
  if (s.mintAuthority != null) chips.push(s.mintAuthority === 'no' ? { ok: true, text: 'Supply is fixed — nobody can print more' } : { ok: false, text: 'The creator can still print more tokens' })
  if (s.freezeAuthority != null) chips.push(s.freezeAuthority === 'no' ? { ok: true, text: 'Nobody can freeze your tokens' } : { ok: false, text: 'The creator can freeze tokens in your wallet' })
  if (s.honeypot === 'yes') chips.push({ ok: false, text: 'Flagged as a honeypot: buying works, selling may not' })
  if (s.top10Pct != null) chips.push({ ok: s.top10Pct < 50, text: `Top 10 wallets hold ${s.top10Pct.toFixed(0)}% of the supply` })
  if (s.holders != null) chips.push({ ok: s.holders >= 1000, text: `${num(s.holders)} holders` })
  if (s.gtScore != null) chips.push({ ok: s.gtScore >= 50, text: `GeckoTerminal score ${s.gtScore}/100` })
  return chips
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(location.href)
    copied.value = true
    setTimeout(() => (copied.value = false), 1600)
  } catch {}
}
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const DUST = 1
</script>

<template>
  <div class="page">
    <header class="top">
      <a class="brand" href="/" @click.prevent="reset"><span class="logo">EX</span> ExitCheck</a>
      <label class="cur">
        <span class="sr">Currency</span>
        <select v-model="currency">
          <option v-for="(label, code) in CURRENCY_LABELS" :key="code" :value="code" :disabled="!rates[code]">{{ label }}</option>
        </select>
      </label>
    </header>

    <main>
      <section v-if="!wallet && !loading" class="hero">
        <h1>Your wallet shows a number.<br /><em>Could you actually cash it out?</em></h1>
        <p class="lede">
          Wallet apps multiply your tokens by the last price. But a price is only real if someone is there to buy.
          ExitCheck looks at how much money is actually waiting in each token's market and tells you, in plain words, what you would get if you sold today.
        </p>
        <form class="ask" @submit.prevent="check()">
          <input v-model="input" type="text" inputmode="text" autocomplete="off" spellcheck="false" placeholder="Paste a Solana wallet address" aria-label="Solana wallet address" />
          <button type="submit" class="primary">Check it</button>
        </form>
        <div class="or">
          <button type="button" class="ghost" @click="connectPhantom">Connect Phantom instead</button>
          <span class="hint">Read-only. Nothing is signed and nothing can be moved.</span>
        </div>
        <p v-if="error" class="err" role="alert">{{ error }}</p>
        <div class="samples">
          <span>No wallet handy? Try a real one:</span>
          <button v-for="s in SAMPLES" :key="s.address" type="button" @click="check(s.address)">{{ s.label }} <code>{{ short(s.address) }}</code></button>
        </div>
        <ol class="how">
          <li><b>1. We read the wallet on Solana.</b> Every token it holds, straight from the chain.</li>
          <li><b>2. CoinGecko data prices each one</b> and shows how much money sits in its trading pools.</li>
          <li><b>3. You get one honest number</b> — plus which tokens are real money and which are only on paper.</li>
        </ol>
      </section>

      <section v-if="loading" class="loading" aria-live="polite">
        <div class="spinner" aria-hidden="true"></div>
        <p>{{ LOAD_STEPS[loadStep] }}</p>
        <small>Big wallets can take up to 20 seconds.</small>
      </section>

      <section v-if="wallet && !loading" class="result">
        <div class="who">
          <span>Wallet <code>{{ short(wallet.address) }}</code> · {{ wallet.holdingsCount }} tokens</span>
          <span class="actions">
            <button type="button" class="link" @click="copyLink">{{ copied ? 'Link copied' : 'Copy link' }}</button>
            <button type="button" class="link" @click="reset">Check another wallet</button>
          </span>
        </div>

        <div class="headline">
          <div class="fig">
            <span class="k">Your wallet app shows</span>
            <span class="v paper">{{ money(summary.paper, { compact: true }) }}</span>
          </div>
          <div class="arrow" aria-hidden="true">→</div>
          <div class="fig">
            <span class="k">If you sold {{ portion === 1 ? 'everything' : pct(portion) + ' of each token' }} today</span>
            <span class="v real">{{ money(summary.real, { compact: true }) }}</span>
          </div>
        </div>
        <div class="bar" role="img" :aria-label="`${pct(1 - summary.gapPct)} of the shown value can be cashed out`">
          <i class="ok" :style="{ width: (1 - summary.gapPct) * 100 + '%' }"></i>
        </div>
        <p class="gap">
          <b v-if="summary.gap > 0.005">{{ money(summary.gap, { compact: true }) }} ({{ pct(summary.gapPct) }}) of that number is not really there.</b>
          {{ verdict }}
          <span v-if="summary.byGrade.exchange.real > 0" class="viaex">Includes {{ money(summary.byGrade.exchange.real, { compact: true }) }} that you could only get by selling on an exchange, not from the wallet.</span>
        </p>

        <div class="slider">
          <span>How much would you sell?</span>
          <div class="seg" role="group" aria-label="Share of each token to sell">
            <button v-for="p in [0.25, 0.5, 0.75, 1]" :key="p" type="button" :class="{ on: portion === p }" @click="portion = p">{{ p === 1 ? 'All of it' : p * 100 + '%' }}</button>
          </div>
          <small>Selling less moves the price less, so you keep more of each dollar.</small>
        </div>

        <div v-for="g in groups" :key="g.id" class="group" :class="g.id">
          <div class="ghead">
            <h2><span class="dot"></span>{{ g.title }} <span class="count">{{ g.items.length }}</span></h2>
            <div v-if="g.id !== 'nomarket'" class="gsum">
              <span>shows {{ money(g.paper, { compact: true }) }}</span>
              <b>you'd get {{ money(g.real, { compact: true }) }}</b>
            </div>
            <div v-else class="gsum"><b>counted as {{ money(0) }}</b></div>
          </div>
          <p class="gblurb">{{ g.blurb }}</p>

          <ul class="rows">
            <li v-for="r in g.items.filter((x, i) => showAll[g.id] || (g.id === 'nomarket' ? i < 3 : x.paperUsd * portion >= DUST || i < 3))" :key="r.mint + r.native" :class="{ open: isOpen(r) }">
              <button type="button" class="row" :aria-expanded="isOpen(r)" @click="toggle(r)">
                <span class="tok">
                  <img v-if="r.image" :src="r.image" alt="" loading="lazy" width="32" height="32" @error="(e) => (e.target.style.visibility = 'hidden')" />
                  <span v-else class="ph" aria-hidden="true">{{ r.symbol.slice(0, 1) }}</span>
                  <span class="nm"><b>{{ r.symbol }}</b><small>{{ num(r.amount * portion) }} · {{ r.name }}</small></span>
                </span>
                <span v-if="r.hasMarket" class="nums">
                  <span class="shown">{{ money(r.exit.value, { compact: true }) }}</span>
                  <span class="get">{{ money(r.exit.received, { compact: true }) }}</span>
                  <span class="loss" :class="{ zero: r.exit.lossPct < 0.01 }">{{ r.exit.lossPct < 0.001 ? 'no loss' : '−' + pct(r.exit.lossPct) }}</span>
                </span>
                <span v-else class="nums"><span class="loss">no price</span></span>
                <span class="chev" aria-hidden="true">›</span>
              </button>

              <div v-if="isOpen(r)" class="detail">
                <p class="why">
                  <template v-if="r.hasMarket && !r.stable">Your {{ r.symbol }} shows as <b>{{ money(r.exit.value) }}</b>. Selling it today would get you about <b>{{ money(r.exit.received) }}</b>. </template>
                  {{ reason(r) }}
                </p>
                <p v-if="r.hasMarket" class="basis">
                  <span v-if="r.live" class="tag live">Live quote</span><span v-else class="tag">Estimate</span>
                  {{ r.live ? 'Checked just now against a real sell route on Jupiter, the main Solana swap aggregator.' : r.stable ? 'Stablecoins are counted at face value.' : r.exit.via === 'exchange' ? 'Estimated from the 24h trading volume across all exchanges reported by CoinGecko. Exchange fees and withdrawal steps are not included.' : 'Estimated from the pool liquidity reported by CoinGecko.' }}
                </p>

                <template v-if="r.hasMarket">
                  <div v-if="details[r.mint]?.loading" class="dl">Loading safety checks and pools…</div>
                  <template v-else-if="details[r.mint] && !details[r.mint].failed">
                    <ul v-if="safetyChips(details[r.mint].safety).length" class="chips">
                      <li v-for="c in safetyChips(details[r.mint].safety)" :key="c.text" :class="c.ok ? 'good' : 'bad'">{{ c.ok ? '✓' : '!' }} {{ c.text }}</li>
                    </ul>
                    <table v-if="details[r.mint].pools.length" class="pools">
                      <caption>Where it can be sold (largest pools)</caption>
                      <thead><tr><th>Pool</th><th>Money in pool</th><th>Traded in 24h</th></tr></thead>
                      <tbody>
                        <tr v-for="p in details[r.mint].pools" :key="p.address">
                          <td>{{ p.name }} <small>{{ p.dex }}</small></td>
                          <td>{{ money(p.reserveUsd, { compact: true }) }}</td>
                          <td>{{ money(p.volume24hUsd, { compact: true }) }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </template>
                  <div class="facts">
                    <span>Price {{ money(r.priceUsd) }}</span>
                    <span>Total in pools {{ money(r.reserveUsd, { compact: true }) }}</span>
                    <span>24h volume {{ money(r.volume24hUsd, { compact: true }) }}</span>
                  </div>
                </template>
                <div class="links">
                  <a :href="`https://www.geckoterminal.com/solana/tokens/${r.mint}`" target="_blank" rel="noopener">See it on GeckoTerminal ↗</a>
                  <a v-if="r.hasMarket && !r.stable" :href="`https://jup.ag/swap?sell=${r.mint}&buy=${USDC}`" target="_blank" rel="noopener">Get a sell quote on Jupiter ↗</a>
                  <code>{{ short(r.mint) }}</code>
                </div>
              </div>
            </li>
          </ul>
          <button v-if="!showAll[g.id] && g.items.length > g.items.filter((x, i) => (g.id === 'nomarket' ? i < 3 : x.paperUsd * portion >= DUST || i < 3)).length" type="button" class="more" @click="showAll = { ...showAll, [g.id]: true }">
            Show all {{ g.items.length }}
          </button>
        </div>

        <p v-if="wallet.partial" class="note warn">Some tokens could not be priced right now because the data source was busy. Totals may be a little low — try again in a minute.</p>
        <p v-if="wallet.truncated" class="note">This wallet holds more than 600 tokens. Only the first 600 were checked.</p>
        <p class="note">
          Numbers are estimates, not offers. Real results depend on the moment you sell and how you split the sale. Tokens held on exchanges, staked, or lent out are not included. This is not financial advice.
        </p>
      </section>
    </main>

    <footer>
      <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Price, liquidity and token safety data provided by <b>CoinGecko</b></a>
      <span>Wallet contents read from Solana · live sell quotes from Jupiter</span>
      <span v-if="wallet" class="src">Source: {{ wallet.source }} · {{ new Date(wallet.fetchedAt).toLocaleTimeString() }}</span>
    </footer>
  </div>
</template>
